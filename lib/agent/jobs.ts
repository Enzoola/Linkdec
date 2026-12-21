import type { AgentJob } from "./types";

export const WORKER_ONLINE_WINDOW_MS = 5 * 60 * 1000;
export const STUCK_APPLYING_MS = 15 * 60 * 1000;

export function isWorkerOnline(lastSeen: string | null, now = Date.now()): boolean {
  if (!lastSeen) return false;
  const t = Date.parse(lastSeen);
  return Number.isFinite(t) && now - t < WORKER_ONLINE_WINDOW_MS;
}

// A job in "applying" can be released when the worker is offline, when the
// attempt has run far longer than any normal form, or when a legacy row has no
// start time. A live worker keeps its heartbeat fresh while it works.
export function isStuckApplying(
  job: Pick<AgentJob, "status" | "applyingAt">,
  workerOnline: boolean,
  now = Date.now(),
): boolean {
  if (job.status !== "applying") return false;
  if (!workerOnline) return true;
  if (!job.applyingAt) return true;
  const started = Date.parse(job.applyingAt);
  return !Number.isFinite(started) || now - started >= STUCK_APPLYING_MS;
}
