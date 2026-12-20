import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { decryptSecret, encryptSecret } from "./crypto";
import {
  emptyProfile,
  type AgentJob,
  type AgentProfile,
  type AgentRun,
  type CredentialInfo,
  type JobStatus,
  type StorageMode,
} from "./types";

type StoredCredential = { site: string; email: string; passwordEnc: string; updatedAt: string };

type LocalData = {
  profiles: Record<string, AgentProfile>;
  credentials: Record<string, StoredCredential[]>;
  jobs: Record<string, AgentJob[]>;
  runs: Record<string, AgentRun[]>;
  feeds: Record<string, string>;
  worker: Record<string, string>;
};

const EMPTY: LocalData = { profiles: {}, credentials: {}, jobs: {}, runs: {}, feeds: {}, worker: {} };
const BUCKET = "agent-resumes";

function dataDir() {
  return process.env.AGENT_DATA_DIR || path.join(process.cwd(), ".data");
}

function storeFile() {
  return path.join(dataDir(), "agent.json");
}

let cachedAdmin: any = null;
let triedAdmin = false;

function admin(): any | null {
  if (triedAdmin) return cachedAdmin;
  triedAdmin = true;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  // Cloud storage is only allowed when sign-in is also configured. Otherwise a
  // missing anon key would turn on cloud data without the login check.
  if (!url || !key || !anon) return null;
  cachedAdmin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return cachedAdmin;
}

export function storageMode(): StorageMode {
  return admin() ? "cloud" : "local";
}

async function readLocal(): Promise<LocalData> {
  let raw: string;
  try {
    raw = await fs.readFile(storeFile(), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { profiles: {}, credentials: {}, jobs: {}, runs: {}, feeds: {}, worker: {} };
    }
    throw error;
  }
  let parsed: Partial<LocalData>;
  try {
    parsed = JSON.parse(raw) as Partial<LocalData>;
  } catch {
    // Never treat a broken data file as empty: the next write would erase it.
    throw new Error("The local agent data file is not valid JSON. Repair or restore .data/agent.json before saving.");
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error("The local agent data file has an unexpected shape.");
  }
  return {
    profiles: parsed.profiles ?? {},
    credentials: parsed.credentials ?? {},
    jobs: parsed.jobs ?? {},
    runs: parsed.runs ?? {},
    feeds: parsed.feeds ?? {},
    worker: parsed.worker ?? {},
  };
}

async function writeLocal(data: LocalData) {
  const dir = dataDir();
  await fs.mkdir(dir, { recursive: true });
  const file = storeFile();
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  await fs.rename(tmp, file);
}

// The website and the worker are separate processes. A lock file stops them
// from overwriting each other's changes in the local JSON store.
async function acquireLocalLock(): Promise<() => Promise<void>> {
  const dir = dataDir();
  await fs.mkdir(dir, { recursive: true });
  const lockFile = path.join(dir, "agent.lock");
  const deadline = Date.now() + 10_000;
  for (;;) {
    try {
      const handle = await fs.open(lockFile, "wx", 0o600);
      try {
        await handle.writeFile(`${process.pid} ${Date.now()}`);
      } finally {
        await handle.close();
      }
      return async () => {
        await fs.rm(lockFile, { force: true }).catch(() => undefined);
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      try {
        const stat = await fs.stat(lockFile);
        if (Date.now() - stat.mtimeMs > 30_000) {
          await fs.rm(lockFile, { force: true });
          continue;
        }
      } catch {
        // The other process released the lock between the open and stat calls.
      }
      if (Date.now() > deadline) throw new Error("Local agent data is busy. Try again in a moment.");
      await new Promise((resolve) => setTimeout(resolve, 35 + Math.floor(Math.random() * 50)));
    }
  }
}

let localChain: Promise<unknown> = Promise.resolve();

function withLocal<T>(fn: (data: LocalData) => T | Promise<T>): Promise<T> {
  const run = localChain.then(async () => {
    const release = await acquireLocalLock();
    try {
      const data = await readLocal();
      const result = await fn(data);
      await writeLocal(data);
      return result;
    } finally {
      await release();
    }
  });
  localChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function rowToProfile(row: any): AgentProfile {
  const base = emptyProfile();
  return {
    ...base,
    fullName: row.full_name ?? "",
    email: row.email ?? "",
    phone: row.phone ?? "",
    location: row.location ?? "",
    country: row.country ?? "",
    headline: row.headline ?? "",
    summary: row.summary ?? "",
    skills: Array.isArray(row.skills) ? row.skills : [],
    education: row.education ?? "",
    yearsExperience: Number(row.years_experience ?? 0),
    desiredTitles: Array.isArray(row.desired_titles) ? row.desired_titles : [],
    jobTypes: Array.isArray(row.job_types) && row.job_types.length ? row.job_types : base.jobTypes,
    workModes: Array.isArray(row.work_modes) && row.work_modes.length ? row.work_modes : base.workModes,
    minScore: Number(row.min_score ?? 60),
    autoApply: Boolean(row.auto_apply),
    autoCreateAccounts: Boolean(row.auto_create_accounts),
    autoSubmit: row.auto_submit !== false,
    workAuthorization: row.work_authorization ?? "",
    needsSponsorship: row.needs_sponsorship ?? "",
    willingToRelocate: row.willing_to_relocate ?? "",
    salaryExpectation: row.salary_expectation ?? "",
    availability: row.availability ?? "",
    coverLetter: row.cover_letter ?? "",
    resumeFileName: row.resume_file_name ?? "",
    resumeStoragePath: row.resume_storage_path ?? "",
    completed: Boolean(row.completed),
  };
}

function profileRow(userId: string, p: AgentProfile) {
  return {
    user_id: userId,
    full_name: p.fullName,
    email: p.email,
    phone: p.phone,
    location: p.location,
    country: p.country,
    headline: p.headline,
    summary: p.summary,
    skills: p.skills,
    education: p.education,
    years_experience: p.yearsExperience,
    desired_titles: p.desiredTitles,
    job_types: p.jobTypes,
    work_modes: p.workModes,
    min_score: p.minScore,
    auto_apply: p.autoApply,
    auto_create_accounts: p.autoCreateAccounts,
    auto_submit: p.autoSubmit,
    work_authorization: p.workAuthorization,
    needs_sponsorship: p.needsSponsorship,
    willing_to_relocate: p.willingToRelocate,
    salary_expectation: p.salaryExpectation,
    availability: p.availability,
    cover_letter: p.coverLetter,
    resume_file_name: p.resumeFileName,
    resume_storage_path: p.resumeStoragePath,
    completed: p.completed,
    updated_at: new Date().toISOString(),
  };
}

function rowToJob(row: any): AgentJob {
  return {
    id: row.id,
    source: row.source,
    externalId: row.external_id,
    title: row.title ?? "",
    company: row.company ?? "",
    location: row.location ?? "",
    remote: Boolean(row.remote),
    jobType: row.job_type ?? "",
    url: row.url ?? "",
    applyUrl: row.apply_url ?? row.url ?? "",
    description: row.description ?? "",
    tags: Array.isArray(row.tags) ? row.tags : [],
    salary: row.salary ?? "",
    publishedAt: row.published_at ?? "",
    score: Number(row.score ?? 0),
    reasons: Array.isArray(row.reasons) ? row.reasons : [],
    status: (row.status ?? "matched") as JobStatus,
    note: row.note ?? "",
    appliedAt: row.applied_at ?? null,
    applyingAt: row.applying_at ?? null,
    createdAt: row.created_at ?? "",
  };
}

// Feed dates are third-party text. Only a valid date is sent to a timestamptz
// column; one bad value would make the whole batch upsert fail.
function validTimestamp(value: string): string | null {
  if (!value) return null;
  const t = Date.parse(value);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

// status, note, applied_at and applying_at are left out on purpose: on conflict
// they must keep the values owned by the worker and the user, while score and
// reasons are refreshed by the rescore pass.
function jobRow(userId: string, job: AgentJob) {
  return {
    user_id: userId,
    id: job.id,
    source: job.source,
    external_id: job.externalId,
    title: job.title,
    company: job.company,
    location: job.location,
    remote: job.remote,
    job_type: job.jobType,
    url: job.url,
    apply_url: job.applyUrl,
    description: job.description,
    tags: job.tags,
    salary: job.salary,
    published_at: validTimestamp(job.publishedAt),
    score: job.score,
    reasons: job.reasons,
  };
}

function rowToRun(row: any): AgentRun {
  return {
    id: String(row.id),
    kind: row.kind ?? "",
    jobId: row.job_id ?? null,
    status: row.status ?? "info",
    message: row.message ?? "",
    createdAt: row.created_at ?? "",
  };
}

function hostCandidates(host: string): string[] {
  const clean = host.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  // IP addresses have no parent domains. "127.0.0.1" must not match "0.1".
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(clean) || clean.includes(":")) return [clean];
  const parts = clean.split(".");
  const out = [clean];
  for (let i = 1; i < parts.length - 1; i++) out.push(parts.slice(i).join("."));
  return out;
}

// ------------------------------------------------------------------ profile

export async function getProfile(userId: string): Promise<AgentProfile | null> {
  const db = admin();
  if (!db) {
    const data = await readLocal();
    return data.profiles[userId] ?? null;
  }
  const { data, error } = await db.from("agent_profiles").select("*").eq("user_id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? rowToProfile(data) : null;
}

export async function saveProfile(userId: string, profile: AgentProfile): Promise<void> {
  const db = admin();
  if (!db) {
    await withLocal((data) => {
      data.profiles[userId] = profile;
    });
    return;
  }
  const { error } = await db.from("agent_profiles").upsert(profileRow(userId, profile), { onConflict: "user_id" });
  if (error) throw new Error(error.message);
}

export async function listProfiles(): Promise<{ userId: string; profile: AgentProfile }[]> {
  const db = admin();
  if (!db) {
    const data = await readLocal();
    return Object.entries(data.profiles).map(([userId, profile]) => ({ userId, profile }));
  }
  const { data, error } = await db.from("agent_profiles").select("*");
  if (error) throw new Error(error.message);
  return (data ?? []).map((row: any) => ({ userId: row.user_id, profile: rowToProfile(row) }));
}

// --------------------------------------------------------------------- jobs

const ACTIVE_JOB_STATUSES: JobStatus[] = ["queued", "applying", "applied", "needs_action", "failed"];

function sortJobs(jobs: AgentJob[]): AgentJob[] {
  return [...jobs].sort((a, b) => b.score - a.score || (b.publishedAt || "").localeCompare(a.publishedAt || ""));
}

// Queued jobs and application history must never be pushed out by low-score
// matches when the list is capped.
function capJobs(jobs: AgentJob[], limit: number): AgentJob[] {
  const keep = jobs.filter((j) => ACTIVE_JOB_STATUSES.includes(j.status));
  const rest = sortJobs(jobs.filter((j) => !ACTIVE_JOB_STATUSES.includes(j.status)));
  return sortJobs([...keep, ...rest].slice(0, limit));
}

export async function listJobs(userId: string, limit = 500): Promise<AgentJob[]> {
  const db = admin();
  if (!db) {
    const data = await readLocal();
    return capJobs(data.jobs[userId] ?? [], limit);
  }

  const [activeResult, restResult] = await Promise.all([
    db
      .from("agent_jobs")
      .select("*")
      .eq("user_id", userId)
      .in("status", ACTIVE_JOB_STATUSES)
      .order("score", { ascending: false })
      .limit(limit),
    db
      .from("agent_jobs")
      .select("*")
      .eq("user_id", userId)
      .in("status", ["matched", "skipped"])
      .order("score", { ascending: false })
      .limit(limit),
  ]);
  if (activeResult.error) throw new Error(activeResult.error.message);
  if (restResult.error) throw new Error(restResult.error.message);

  const active = (activeResult.data ?? []).map(rowToJob);
  const room = Math.max(0, limit - active.length);
  const rest = (restResult.data ?? []).slice(0, room).map(rowToJob);
  const byId = new Map<string, AgentJob>();
  for (const job of [...active, ...rest]) byId.set(job.id, job);
  return sortJobs([...byId.values()]);
}

export async function getJob(userId: string, id: string): Promise<AgentJob | null> {
  const db = admin();
  if (!db) {
    const data = await readLocal();
    return (data.jobs[userId] ?? []).find((j) => j.id === id) ?? null;
  }
  const { data, error } = await db.from("agent_jobs").select("*").eq("user_id", userId).eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? rowToJob(data) : null;
}

export async function upsertJobs(userId: string, jobs: AgentJob[]): Promise<void> {
  if (!jobs.length) return;
  const db = admin();
  if (!db) {
    await withLocal((data) => {
      const existing = data.jobs[userId] ?? [];
      const byKey = new Map(existing.map((j) => [`${j.source}:${j.externalId}`, j]));
      for (const job of jobs) {
        const key = `${job.source}:${job.externalId}`;
        const old = byKey.get(key);
        if (old) {
          byKey.set(key, {
            ...old,
            ...job,
            status: old.status,
            note: old.note,
            appliedAt: old.appliedAt,
            applyingAt: old.applyingAt,
            createdAt: old.createdAt,
          });
        } else {
          byKey.set(key, job);
        }
      }
      data.jobs[userId] = capJobs([...byKey.values()], 800);
    });
    return;
  }
  const rows = jobs.map((job) => jobRow(userId, job));
  const { error } = await db.from("agent_jobs").upsert(rows, { onConflict: "user_id,source,external_id" });
  if (error) throw new Error(error.message);
}

export type JobPatch = Partial<
  Pick<AgentJob, "status" | "note" | "appliedAt" | "applyingAt" | "score" | "reasons" | "applyUrl">
>;

export async function patchJob(userId: string, id: string, patch: JobPatch): Promise<AgentJob | null> {
  const db = admin();
  if (!db) {
    return withLocal((data) => {
      const jobs = data.jobs[userId] ?? [];
      const index = jobs.findIndex((j) => j.id === id);
      if (index < 0) return null;
      jobs[index] = { ...jobs[index], ...patch };
      return jobs[index];
    });
  }
  const row: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.status !== undefined) row.status = patch.status;
  if (patch.note !== undefined) row.note = patch.note;
  if (patch.appliedAt !== undefined) row.applied_at = patch.appliedAt;
  if (patch.applyingAt !== undefined) row.applying_at = patch.applyingAt;
  if (patch.score !== undefined) row.score = patch.score;
  if (patch.reasons !== undefined) row.reasons = patch.reasons;
  if (patch.applyUrl !== undefined) row.apply_url = patch.applyUrl;
  const { data, error } = await db.from("agent_jobs").update(row).eq("user_id", userId).eq("id", id).select("*").maybeSingle();
  if (error) throw new Error(error.message);
  return data ? rowToJob(data) : null;
}

// --------------------------------------------------------------------- runs

export async function addRun(
  userId: string,
  run: { kind: string; status: string; message: string; jobId?: string | null },
): Promise<void> {
  const db = admin();
  if (!db) {
    await withLocal((data) => {
      const entry: AgentRun = {
        id: crypto.randomUUID(),
        kind: run.kind,
        jobId: run.jobId ?? null,
        status: run.status,
        message: run.message.slice(0, 1000),
        createdAt: new Date().toISOString(),
      };
      data.runs[userId] = [entry, ...(data.runs[userId] ?? [])].slice(0, 120);
    });
    return;
  }
  const { error } = await db.from("agent_runs").insert({
    user_id: userId,
    kind: run.kind,
    job_id: run.jobId ?? null,
    status: run.status,
    message: run.message.slice(0, 1000),
  });
  if (error) throw new Error(error.message);
}

export async function listRuns(userId: string, limit = 40): Promise<AgentRun[]> {
  const db = admin();
  if (!db) {
    const data = await readLocal();
    return (data.runs[userId] ?? []).slice(0, limit);
  }
  const { data, error } = await db
    .from("agent_runs")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []).map(rowToRun);
}

export async function pruneRuns(userId: string): Promise<void> {
  const db = admin();
  if (db) {
    await db
      .from("agent_runs")
      .delete()
      .eq("user_id", userId)
      .lt("created_at", new Date(Date.now() - 14 * 86400_000).toISOString());
  }
}

// -------------------------------------------------------------- credentials

export async function listCredentials(userId: string): Promise<CredentialInfo[]> {
  const db = admin();
  if (!db) {
    const data = await readLocal();
    return (data.credentials[userId] ?? [])
      .map((c) => ({ site: c.site, email: c.email, updatedAt: c.updatedAt }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  const { data, error } = await db
    .from("agent_credentials")
    .select("site, email, updated_at")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []).map((row: any) => ({ site: row.site, email: row.email, updatedAt: row.updated_at }));
}

export async function getCredential(
  userId: string,
  host: string,
): Promise<{ site: string; email: string; password: string } | null> {
  const candidates = hostCandidates(host);
  const db = admin();
  if (!db) {
    const data = await readLocal();
    const saved = data.credentials[userId] ?? [];
    for (const site of candidates) {
      const found = saved.find((c) => c.site === site);
      if (found) return { site: found.site, email: found.email, password: decryptSecret(found.passwordEnc) };
    }
    return null;
  }
  for (const site of candidates) {
    const { data, error } = await db.from("agent_credentials").select("*").eq("user_id", userId).eq("site", site).maybeSingle();
    if (error) throw new Error(error.message);
    if (data) return { site: data.site, email: data.email, password: decryptSecret(data.password_enc) };
  }
  return null;
}

export async function saveCredential(
  userId: string,
  input: { site: string; email: string; password: string },
): Promise<void> {
  const passwordEnc = encryptSecret(input.password);
  const now = new Date().toISOString();
  const db = admin();
  if (!db) {
    await withLocal((data) => {
      const list = data.credentials[userId] ?? [];
      const index = list.findIndex((c) => c.site === input.site);
      const item = { site: input.site, email: input.email, passwordEnc, updatedAt: now };
      if (index >= 0) list[index] = item;
      else list.push(item);
      data.credentials[userId] = list;
    });
    return;
  }
  const { error } = await db.from("agent_credentials").upsert(
    {
      user_id: userId,
      site: input.site,
      email: input.email,
      password_enc: passwordEnc,
      updated_at: now,
    },
    { onConflict: "user_id,site" },
  );
  if (error) throw new Error(error.message);
}

export async function deleteCredential(userId: string, site: string): Promise<void> {
  const db = admin();
  if (!db) {
    await withLocal((data) => {
      data.credentials[userId] = (data.credentials[userId] ?? []).filter((c) => c.site !== site);
    });
    return;
  }
  const { error } = await db.from("agent_credentials").delete().eq("user_id", userId).eq("site", site);
  if (error) throw new Error(error.message);
}

// ------------------------------------------------------------------- resume

export async function saveResume(
  userId: string,
  file: { name: string; ext: string; data: Buffer },
): Promise<{ name: string; storagePath: string }> {
  const ext = file.ext.toLowerCase();
  const db = admin();
  if (!db) {
    const dir = path.join(dataDir(), "uploads");
    await fs.mkdir(dir, { recursive: true });
    const target = path.join(dir, `${userId}-resume${ext}`);
    await fs.writeFile(target, file.data, { mode: 0o600 });
    return { name: file.name, storagePath: target };
  }
  const storagePath = `${userId}/resume${ext}`;
  const { error } = await db.storage.from(BUCKET).upload(storagePath, file.data, {
    contentType: ext === ".pdf" ? "application/pdf" : "application/octet-stream",
    upsert: true,
  });
  if (error) throw new Error(error.message);
  return { name: file.name, storagePath };
}

export async function materializeResume(
  userId: string,
  profile: AgentProfile,
): Promise<{ path: string; name: string } | null> {
  if (!profile.resumeStoragePath) return null;
  const db = admin();
  if (!db) {
    try {
      await fs.access(profile.resumeStoragePath);
      return { path: profile.resumeStoragePath, name: profile.resumeFileName || "resume.pdf" };
    } catch {
      return null;
    }
  }
  const { data, error } = await db.storage.from(BUCKET).download(profile.resumeStoragePath);
  if (error || !data) return null;
  const dir = path.join(dataDir(), "tmp");
  await fs.mkdir(dir, { recursive: true });
  const ext = path.extname(profile.resumeStoragePath) || ".pdf";
  const target = path.join(dir, `resume-${userId}${ext}`);
  await fs.writeFile(target, Buffer.from(await data.arrayBuffer()), { mode: 0o600 });
  return { path: target, name: profile.resumeFileName || `resume${ext}` };
}

export async function deleteResume(userId: string, profile: AgentProfile): Promise<void> {
  void userId;
  if (!profile.resumeStoragePath) return;
  const db = admin();
  if (!db) {
    await fs.rm(profile.resumeStoragePath, { force: true }).catch(() => undefined);
    return;
  }
  const { error } = await db.storage.from(BUCKET).remove([profile.resumeStoragePath]);
  if (error) throw new Error(error.message);
}

export async function readResumeForDownload(
  userId: string,
  profile: AgentProfile,
): Promise<{ name: string; data: Buffer; type: string } | null> {
  const file = await materializeResume(userId, profile);
  if (!file) return null;
  const data = await fs.readFile(file.path);
  const ext = path.extname(file.name).toLowerCase();
  const type =
    ext === ".pdf"
      ? "application/pdf"
      : ext === ".docx"
        ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        : ext === ".doc"
          ? "application/msword"
          : "text/plain";
  return { name: file.name, data, type };
}

// ------------------------------------------------------------- feed + worker

export async function claimFeedFetch(
  source: string,
  minIntervalMs: number,
): Promise<{ allowed: boolean; token: string | null }> {
  const now = Date.now();
  const token = new Date(now).toISOString();
  const db = admin();
  if (!db) {
    return withLocal((data) => {
      const last = Date.parse(data.feeds[source] ?? "");
      if (Number.isFinite(last) && now - last < minIntervalMs) return { allowed: false, token: null };
      data.feeds[source] = token;
      return { allowed: true, token };
    });
  }
  const { data, error } = await db.from("agent_feed_fetches").select("fetched_at").eq("source", source).maybeSingle();
  if (error) throw new Error(error.message);
  const last = data?.fetched_at ? Date.parse(data.fetched_at) : NaN;
  if (Number.isFinite(last) && now - last < minIntervalMs) return { allowed: false, token: null };
  const { error: upsertError } = await db.from("agent_feed_fetches").upsert({ source, fetched_at: token }, { onConflict: "source" });
  if (upsertError) throw new Error(upsertError.message);
  return { allowed: true, token };
}

// A failed feed request must not block that feed for its whole cache window.
export async function releaseFeedFetch(source: string, token: string | null): Promise<void> {
  if (!token) return;
  const db = admin();
  if (!db) {
    await withLocal((data) => {
      if (data.feeds[source] === token) delete data.feeds[source];
    });
    return;
  }
  const { error } = await db.from("agent_feed_fetches").delete().eq("source", source).eq("fetched_at", token);
  if (error) throw new Error(error.message);
}

export async function touchWorker(userId: string): Promise<void> {
  const now = new Date().toISOString();
  const db = admin();
  if (!db) {
    await withLocal((data) => {
      data.worker[userId] = now;
    });
    return;
  }
  const { error } = await db.from("agent_worker_status").upsert({ user_id: userId, last_seen: now }, { onConflict: "user_id" });
  if (error) throw new Error(error.message);
}

export async function getWorkerLastSeen(userId: string): Promise<string | null> {
  const db = admin();
  if (!db) {
    const data = await readLocal();
    return data.worker[userId] ?? null;
  }
  const { data, error } = await db.from("agent_worker_status").select("last_seen").eq("user_id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  return data?.last_seen ?? null;
}
