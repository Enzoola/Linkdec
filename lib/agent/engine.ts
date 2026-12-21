import crypto from "node:crypto";
import { FEEDS, SOURCE_LABELS, fetchFeed, type FeedJob } from "./job-feeds";
import { scoreJob } from "./match";
import { addRun, claimFeedFetch, listJobs, releaseFeedFetch, storageMode, upsertJobs } from "./store";
import type { AgentJob, AgentProfile } from "./types";

export function jobId(source: string, externalId: string): string {
  return crypto.createHash("sha1").update(`${source}:${externalId}`).digest("hex").slice(0, 24);
}

const SOURCE_PRIORITY: Record<string, number> = { arbeitnow: 4, jobicy: 3, remotive: 2, remoteok: 1 };

function dedupeKey(job: { company: string; title: string }): string {
  return `${job.company} ${job.title}`.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export type SearchResult = {
  fetched: number;
  total: number;
  sources: { source: string; label: string; status: "ok" | "cached" | "error"; count?: number; error?: string }[];
  jobs: AgentJob[];
};

export async function searchJobsForUser(userId: string, profile: AgentProfile): Promise<SearchResult> {
  const sourceResults = await Promise.all(
    FEEDS.map(async (feed) => {
      try {
        const claim = await claimFeedFetch(feed.source, feed.minIntervalMs);
        if (!claim.allowed) return { source: feed.source, label: feed.label, status: "cached" as const, jobs: [] as FeedJob[] };
        try {
          const jobs = await fetchFeed(feed.source);
          return { source: feed.source, label: feed.label, status: "ok" as const, jobs };
        } catch (error) {
          await releaseFeedFetch(feed.source, claim.token).catch(() => undefined);
          throw error;
        }
      } catch (error) {
        return {
          source: feed.source,
          label: feed.label,
          status: "error" as const,
          jobs: [] as FeedJob[],
          error: error instanceof Error ? error.message : "Fetch failed",
        };
      }
    }),
  );

  // Remove duplicate postings across feeds. Prefer direct ATS sources.
  const byKey = new Map<string, FeedJob>();
  for (const result of sourceResults) {
    for (const job of result.jobs) {
      const key = dedupeKey(job);
      const old = byKey.get(key);
      if (!old || (SOURCE_PRIORITY[job.source] ?? 0) > (SOURCE_PRIORITY[old.source] ?? 0)) byKey.set(key, job);
    }
  }

  const now = new Date().toISOString();
  const seeds = [...byKey.values()].map((job) => {
    const scored = scoreJob(job, profile);
    return {
      ...job,
      id: jobId(job.source, job.externalId),
      score: scored.score,
      reasons: scored.reasons,
      status: "matched" as const,
      note: "",
      appliedAt: null,
      applyingAt: null,
      createdAt: now,
    };
  });

  await upsertJobs(userId, seeds);

  // Re-score existing jobs too, so profile changes apply to old results.
  const existing = await listJobs(userId, 800);
  const rescored = existing.map((job) => {
    const scored = scoreJob(job, profile);
    return { ...job, score: scored.score, reasons: scored.reasons };
  });
  await upsertJobs(userId, rescored);

  const jobs = [...rescored].sort((a, b) => b.score - a.score || (b.publishedAt || "").localeCompare(a.publishedAt || ""));
  const fetched = [...byKey.values()].length;
  const okSources = sourceResults.filter((s) => s.status === "ok");
  const fetchedNames = okSources.map((s) => s.label).join(", ");
  const cachedNames = sourceResults.filter((s) => s.status === "cached").map((s) => s.label);
  const errors = sourceResults.filter((s) => s.status === "error");

  let message = fetched
    ? `Found ${fetched} jobs. Fresh feeds: ${fetchedNames || "none"}.`
    : "No new listings were fetched.";
  if (cachedNames.length) message += ` Recent results reused from: ${cachedNames.join(", ")}.`;
  if (errors.length) message += ` Failed: ${errors.map((s) => `${s.label} (${s.error})`).join("; ")}.`;

  await addRun(userId, { kind: "search", status: errors.length && !fetched ? "error" : "ok", message });

  return {
    fetched,
    total: jobs.length,
    sources: sourceResults.map((s) => ({
      source: s.source,
      label: s.label,
      status: s.status,
      count: s.status === "ok" ? s.jobs.length : undefined,
      error: s.error,
    })),
    jobs,
  };
}

export function sourceSummary(jobs: AgentJob[]): string {
  const counts = new Map<string, number>();
  for (const j of jobs) counts.set(j.source, (counts.get(j.source) ?? 0) + 1);
  return [...counts.entries()].map(([source, count]) => `${SOURCE_LABELS[source] ?? source}: ${count}`).join(" · ");
}

export function storageLabel(): string {
  return storageMode() === "cloud" ? "Supabase cloud" : "Local data folder";
}
