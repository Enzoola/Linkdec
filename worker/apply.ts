import fs from "node:fs";
import path from "node:path";
import type { BrowserContext } from "playwright";
import { searchJobsForUser } from "../lib/agent/engine";
import {
  addRun,
  getJob,
  listJobs,
  listProfiles,
  listRuns,
  patchJob,
  pruneRuns,
  storageMode,
  touchWorker,
} from "../lib/agent/store";
import type { AgentProfile } from "../lib/agent/types";
import { applyToJob, openBrowser, type ApplyOutcome } from "./browser";

const HEARTBEAT_MS = 60_000;
const INTERRUPTED_NOTE =
  "The worker stopped before it saved a result. Check the employer site, then press Retry application.";

function loadEnv() {
  for (const name of [".env.local", ".env"]) {
    const file = path.join(process.cwd(), name);
    if (!fs.existsSync(file)) continue;
    const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq < 1) continue;
      const key = trimmed.slice(0, eq).trim();
      let value = trimmed.slice(eq + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      if (process.env[key] === undefined) process.env[key] = value;
    }
  }
}

function numberEnv(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function log(message: string) {
  console.log(`[worker ${new Date().toISOString()}] ${message}`);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 300) : "unknown error";
}

// A hard crash leaves the job in "applying". Never retry it automatically:
// the previous attempt may already have submitted. Move it to Needs you so
// the user can check the employer site before pressing Retry application.
async function recoverInterruptedApplies(userId: string): Promise<void> {
  const jobs = await listJobs(userId, 800);
  const interrupted = jobs.filter((j) => j.status === "applying");
  for (const job of interrupted) {
    await patchJob(userId, job.id, { status: "needs_action", note: INTERRUPTED_NOTE, applyingAt: null });
    await addRun(userId, {
      kind: "apply",
      jobId: job.id,
      status: "needs_action",
      message: `${job.title} at ${job.company || "unknown company"}: ${INTERRUPTED_NOTE}`,
    }).catch(() => undefined);
    log(`[${userId}] interrupted application moved to Needs you: ${job.title} at ${job.company || "unknown company"}.`);
  }
}

async function runForProfile(userId: string, profile: AgentProfile, opts: { searchOnly: boolean }): Promise<void> {
  try {
    await recoverInterruptedApplies(userId);
  } catch (error) {
    log(`[${userId}] could not recover interrupted applications: ${errorText(error)}`);
  }

  const searchEveryMs = numberEnv("AGENT_SEARCH_INTERVAL_MS", 6 * 60 * 60 * 1000);
  const maxPerRun = Math.floor(numberEnv("AGENT_MAX_APPLICATIONS_PER_RUN", 3));
  const dailyLimit = Math.floor(numberEnv("AGENT_DAILY_APPLICATION_LIMIT", 20));

  try {
    const runs = await listRuns(userId, 30);
    const lastSearch = runs.find((r) => r.kind === "search" && r.status === "ok");
    const due = !lastSearch || Date.now() - Date.parse(lastSearch.createdAt) >= searchEveryMs;
    if (due) {
      const result = await searchJobsForUser(userId, profile);
      log(`[${userId}] search: ${result.fetched} new listings, ${result.total} total.`);
    }
  } catch (error) {
    const message = `Search failed: ${errorText(error)}`;
    log(`[${userId}] ${message}`);
    await addRun(userId, { kind: "search", status: "error", message }).catch(() => undefined);
  }

  if (opts.searchOnly) return;

  try {
    await pruneRuns(userId);
  } catch {
    // Cleanup is optional.
  }

  const jobs = await listJobs(userId, 800);
  const dayStart = new Date();
  dayStart.setUTCHours(0, 0, 0, 0);
  const appliedToday = jobs.filter(
    (j) => j.status === "applied" && j.appliedAt && Date.parse(j.appliedAt) >= dayStart.getTime(),
  ).length;
  const remainingToday = Math.max(0, dailyLimit - appliedToday);
  if (remainingToday === 0) {
    log(`[${userId}] daily application limit reached (${dailyLimit}).`);
    return;
  }

  const queue = jobs
    .filter((j) => j.status === "queued" || (profile.autoApply && j.status === "matched" && j.score >= profile.minScore))
    .sort((a, b) => (a.status === "queued" ? 0 : 1) - (b.status === "queued" ? 0 : 1) || b.score - a.score)
    .slice(0, Math.min(maxPerRun, remainingToday));

  if (!queue.length) {
    log(`[${userId}] no jobs ready to apply.`);
    return;
  }

  let context: BrowserContext | null = null;
  try {
    for (const queued of queue) {
      const fresh = await getJob(userId, queued.id);
      if (!fresh) continue;
      if (
        fresh.status !== "queued" &&
        !(profile.autoApply && fresh.status === "matched" && fresh.score >= profile.minScore)
      ) {
        continue;
      }

      if (!context) {
        try {
          context = await openBrowser(userId);
        } catch (error) {
          const message = errorText(error);
          log(`[${userId}] browser failed to start: ${message}. No jobs were changed.`);
          await addRun(userId, {
            kind: "apply",
            status: "error",
            message: `Worker could not start Chromium: ${message}`,
          }).catch(() => undefined);
          return;
        }
      }

      log(`[${userId}] applying: ${fresh.title} at ${fresh.company || "unknown company"} (score ${fresh.score}).`);

      let claimed = false;
      let outcome: ApplyOutcome | null = null;
      try {
        await patchJob(userId, fresh.id, {
          status: "applying",
          note: "Browser worker is applying…",
          applyingAt: new Date().toISOString(),
        });
        claimed = true;
        outcome = await applyToJob(context, fresh, profile, userId);
      } catch (error) {
        const message = errorText(error);
        const note = claimed
          ? `Worker error while applying: ${message}. Check the employer site before you press Retry application.`
          : `The worker could not start this application: ${message}`;
        log(`[${userId}] apply error: ${message}`);
        if (claimed) {
          await patchJob(userId, fresh.id, { status: "failed", note, applyingAt: null }).catch(() => undefined);
        }
        await addRun(userId, {
          kind: "apply",
          jobId: fresh.id,
          status: "failed",
          message: `${fresh.title} at ${fresh.company || "unknown company"}: ${note}`,
        }).catch(() => undefined);
        // A write or browser failure can affect every job in the queue. Leave
        // the rest for the next pass.
        return;
      }
      if (!outcome) return;

      try {
        await patchJob(userId, fresh.id, {
          status: outcome.status,
          note: outcome.note.slice(0, 900),
          appliedAt: outcome.status === "applied" ? outcome.appliedAt ?? new Date().toISOString() : fresh.appliedAt,
          applyingAt: null,
        });
        await addRun(userId, {
          kind: "apply",
          jobId: fresh.id,
          status: outcome.status,
          message: `${fresh.title} at ${fresh.company || "unknown company"}: ${outcome.note}`,
        });
        log(`[${userId}] ${outcome.status}: ${outcome.note.slice(0, 240)}`);
      } catch (error) {
        // The job stays in "applying". The next pass (or a Retry) releases it.
        log(`[${userId}] could not save the result for ${fresh.title}: ${errorText(error)}`);
        return;
      }
    }
  } finally {
    if (context) await context.close().catch(() => undefined);
  }
}

async function tick(opts: { searchOnly: boolean; onlyUser: string | null }): Promise<number> {
  const profiles = (await listProfiles()).filter(
    ({ profile, userId }) => profile.completed && (!opts.onlyUser || userId === opts.onlyUser),
  );
  if (!profiles.length) {
    log("No complete profile yet. Add your details in the web app.");
    return 0;
  }

  for (const { userId, profile } of profiles) {
    try {
      await touchWorker(userId);
    } catch (error) {
      log(`[${userId}] heartbeat failed: ${errorText(error)}`);
    }
    // A slow application must not make the worker look offline while it works.
    const heartbeat = setInterval(() => {
      void touchWorker(userId).catch(() => undefined);
    }, HEARTBEAT_MS);
    try {
      await runForProfile(userId, profile, opts);
    } catch (error) {
      log(`[${userId}] pass failed: ${error instanceof Error ? error.stack || error.message : "unknown error"}`);
    } finally {
      clearInterval(heartbeat);
    }
  }
  return profiles.length;
}

async function main() {
  loadEnv();
  const once = process.argv.includes("--once");
  const searchOnly = process.argv.includes("--search-only");
  const onlyUser = process.argv.find((a) => a.startsWith("--user="))?.slice("--user=".length) ?? null;
  const interval = numberEnv("AGENT_WORKER_INTERVAL_MS", 2 * 60 * 1000);

  log(`ApplyPilot worker started. Storage: ${storageMode()}. Search only: ${searchOnly}.`);
  log(`Browser: local Chromium (${process.env.AGENT_HEADLESS === "false" ? "visible" : "headless"}).`);

  if (once) {
    await tick({ searchOnly, onlyUser });
    log("One run finished.");
    return;
  }

  let stopping = false;
  process.on("SIGINT", () => {
    stopping = true;
    log("Stopping after the current step…");
  });
  process.on("SIGTERM", () => {
    stopping = true;
    log("Stopping after the current step…");
  });

  while (!stopping) {
    try {
      await tick({ searchOnly, onlyUser });
    } catch (error) {
      log(`Tick failed: ${error instanceof Error ? error.stack || error.message : "unknown error"}`);
    }
    if (stopping) break;
    await sleep(interval);
  }
}

main().catch((error) => {
  console.error("[worker] Fatal:", error);
  process.exitCode = 1;
});
