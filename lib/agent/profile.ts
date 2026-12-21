import { emptyProfile, type AgentProfile, type JobTypePref, type WorkMode } from "./types";

const JOB_TYPES: JobTypePref[] = ["full-time", "part-time", "contract", "internship", "graduate"];
const WORK_MODES: WorkMode[] = ["remote", "hybrid", "onsite"];
const YES_NO_UNSURE = new Set(["yes", "no", "unsure", ""]);

function text(value: unknown, max: number, fallback: string): string {
  if (typeof value !== "string") return fallback;
  return value.trim().slice(0, max);
}

function list(value: unknown, fallback: string[], maxItems = 30, maxLen = 80): string[] {
  let raw: unknown[];
  if (typeof value === "string") raw = value.split(/[,\n]/);
  else if (Array.isArray(value)) raw = value;
  else return fallback;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const v = item.trim().slice(0, maxLen);
    const key = v.toLowerCase();
    if (!v || seen.has(key)) continue;
    seen.add(key);
    out.push(v);
    if (out.length >= maxItems) break;
  }
  return out;
}

function clampedNumber(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function pickList<T extends string>(value: unknown, allowed: T[], fallback: T[]): T[] {
  if (!Array.isArray(value)) return fallback;
  const picked = allowed.filter((v) => value.includes(v));
  return picked.length ? picked : fallback;
}

export function sanitizeProfile(input: unknown, existing: AgentProfile | null): AgentProfile {
  const base = existing ? { ...existing } : emptyProfile();
  const src = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const next: AgentProfile = { ...base };

  next.fullName = text(src.fullName, 100, base.fullName);
  next.email = text(src.email, 160, base.email).toLowerCase();
  next.phone = text(src.phone, 40, base.phone);
  next.location = text(src.location, 100, base.location);
  next.country = text(src.country, 80, base.country);
  next.headline = text(src.headline, 140, base.headline);
  next.summary = text(src.summary, 1600, base.summary);
  next.education = text(src.education, 300, base.education);
  next.skills = list(src.skills, base.skills);
  next.desiredTitles = list(src.desiredTitles, base.desiredTitles, 12, 60);
  next.jobTypes = pickList<JobTypePref>(src.jobTypes, JOB_TYPES, base.jobTypes);
  next.workModes = pickList<WorkMode>(src.workModes, WORK_MODES, base.workModes);
  next.yearsExperience = clampedNumber(src.yearsExperience, base.yearsExperience, 0, 50);
  next.minScore = Math.round(clampedNumber(src.minScore, base.minScore, 30, 90));
  next.autoApply = bool(src.autoApply, base.autoApply);
  next.autoCreateAccounts = bool(src.autoCreateAccounts, base.autoCreateAccounts);
  next.autoSubmit = bool(src.autoSubmit, base.autoSubmit);

  const wa = text(src.workAuthorization, 10, base.workAuthorization);
  next.workAuthorization = YES_NO_UNSURE.has(wa) ? (wa as AgentProfile["workAuthorization"]) : base.workAuthorization;
  const sp = text(src.needsSponsorship, 10, base.needsSponsorship);
  next.needsSponsorship = YES_NO_UNSURE.has(sp) ? (sp as AgentProfile["needsSponsorship"]) : base.needsSponsorship;
  const rel = text(src.willingToRelocate, 10, base.willingToRelocate);
  next.willingToRelocate = YES_NO_UNSURE.has(rel) ? (rel as AgentProfile["willingToRelocate"]) : base.willingToRelocate;

  next.salaryExpectation = text(src.salaryExpectation, 80, base.salaryExpectation);
  next.availability = text(src.availability, 80, base.availability);
  next.coverLetter = text(src.coverLetter, 5000, base.coverLetter);
  next.resumeFileName = base.resumeFileName;
  next.resumeStoragePath = base.resumeStoragePath;

  next.completed = profileProblems(next).length === 0;
  return next;
}

export function profileProblems(p: AgentProfile): string[] {
  const problems: string[] = [];
  if (!p.fullName) problems.push("Add your full name.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email)) problems.push("Add a valid email address.");
  if (p.phone.replace(/\D/g, "").length < 7) problems.push("Add a phone number with country code.");
  if (!p.location) problems.push("Add your city.");
  if (!p.country) problems.push("Add your country.");
  if (!p.desiredTitles.length) problems.push("Add at least one job title you want.");
  if (!p.skills.length) problems.push("Add at least one skill.");
  return problems;
}
