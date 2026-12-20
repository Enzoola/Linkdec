"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { isStuckApplying } from "@/lib/agent/jobs";
import { profileProblems } from "@/lib/agent/profile";
import {
  emptyProfile,
  type AgentJob,
  type AgentProfile,
  type AgentState,
  type JobStatus,
  type JobTypePref,
  type WorkMode,
} from "@/lib/agent/types";

type Tab = "matches" | "profile" | "applications" | "logins";
type JobFilter = "all" | "matched" | "queued" | "applied" | "needs" | "skipped";

const TABS: [Tab, string][] = [
  ["matches", "Matches"],
  ["profile", "Profile"],
  ["applications", "Applications"],
  ["logins", "Logins"],
];

const SOURCE_LABELS: Record<string, string> = {
  jobicy: "Jobicy",
  arbeitnow: "Arbeitnow",
  remotive: "Remotive",
  remoteok: "Remote OK",
};

const JOB_TYPE_OPTIONS: [JobTypePref, string][] = [
  ["full-time", "Full-time"],
  ["part-time", "Part-time"],
  ["contract", "Contract"],
  ["internship", "Internship"],
  ["graduate", "Graduate programme / trainee"],
];

const WORK_MODE_OPTIONS: [WorkMode, string][] = [
  ["remote", "Remote"],
  ["hybrid", "Hybrid"],
  ["onsite", "On-site"],
];

const STATUS_LABEL: Record<JobStatus, string> = {
  matched: "Matched",
  queued: "Queued",
  applying: "Applying",
  applied: "Applied",
  needs_action: "Needs you",
  failed: "Failed",
  skipped: "Skipped",
};

function toneFor(status: JobStatus): string {
  if (status === "matched") return "matched";
  if (status === "queued" || status === "applying") return "queued";
  if (status === "applied") return "applied";
  if (status === "needs_action" || status === "failed") return "needs";
  return "skipped";
}

function splitList(value: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value.split(/[,\n]/)) {
    const v = item.trim();
    const key = v.toLowerCase();
    if (!v || seen.has(key)) continue;
    seen.add(key);
    out.push(v);
  }
  return out;
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function timeAgo(iso: string | null | undefined): string {
  if (!iso) return "never";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "never";
  const diff = Math.max(0, Date.now() - t);
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function sampleProfile(): AgentProfile {
  return {
    ...emptyProfile(),
    fullName: "Ada Okafor",
    email: "ada.okafor@example.com",
    phone: "+234 801 234 5678",
    location: "Lagos",
    country: "Nigeria",
    headline: "Graduate software engineer",
    summary:
      "Recent computer science graduate with one year of internship experience building web applications with JavaScript, React and SQL. Interested in graduate software engineering and technology programmes.",
    skills: ["JavaScript", "TypeScript", "React", "SQL", "Git", "Python"],
    education: "BSc Computer Science, University of Lagos, 2026",
    yearsExperience: 1,
    desiredTitles: ["Graduate Software Engineer", "Junior Software Developer", "Graduate Trainee", "Technology Analyst"],
    jobTypes: ["full-time", "internship", "graduate"],
    workModes: ["remote", "hybrid", "onsite"],
    minScore: 55,
    autoApply: false,
    autoCreateAccounts: false,
    autoSubmit: true,
    workAuthorization: "yes",
    needsSponsorship: "no",
    willingToRelocate: "yes",
    availability: "Available immediately",
    coverLetter: "",
  };
}

function httpHref(url: string): string | null {
  return /^https?:\/\//i.test(url) ? url : null;
}

function JobCard({
  job,
  minScore,
  busy,
  workerOnline,
  onAction,
}: {
  job: AgentJob;
  minScore: number;
  busy: boolean;
  workerOnline: boolean;
  onAction: (id: string, action: "queue" | "skip" | "reset" | "retry") => void;
}) {
  const status = job.status;
  const label = STATUS_LABEL[status];
  const tone = toneFor(status);
  const band = job.score >= 80 ? "high" : job.score >= 60 ? "mid" : "low";
  const stuckApplying = status === "applying" && isStuckApplying(job, workerOnline);
  const originalUrl = httpHref(job.url);
  return (
    <article className={`ap-job ap-job-${tone}`}>
      <div className="ap-job-score" data-band={band} aria-label={`Match score ${job.score} out of 100`}>
        <strong>{job.score}</strong>
        <span>match</span>
      </div>
      <div className="ap-job-main">
        <div className="ap-job-top">
          <div className="ap-job-title">
            <h3>{job.title}</h3>
            <p className="ap-job-company">
              {job.company || "Company not listed"}
              <span className="ap-sep">·</span>
              {job.location || (job.remote ? "Remote" : "Location not listed")}
              {job.remote && <span className="ap-mini-tag">Remote</span>}
            </p>
          </div>
          <span className={`ap-pill ap-pill-${tone}`}>{label}</span>
        </div>

        <div className="ap-job-meta">
          {originalUrl ? (
            <a href={originalUrl} target="_blank" rel="noopener noreferrer">
              via {SOURCE_LABELS[job.source] ?? job.source}
            </a>
          ) : (
            <span>via {SOURCE_LABELS[job.source] ?? job.source}</span>
          )}
          {job.jobType && <span>{job.jobType}</span>}
          {job.salary && <span>{job.salary}</span>}
          {job.publishedAt && <span>Posted {fmtDate(job.publishedAt)}</span>}
        </div>

        {job.reasons.length > 0 && (
          <ul className="ap-reasons" aria-label="Why this job matched">
            {job.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        )}

        {status === "matched" && job.score < minScore && (
          <p className="ap-job-note ap-job-note-quiet">Below your minimum score of {minScore}. Queue it only if you still want it.</p>
        )}
        {job.note && <p className="ap-job-note">{job.note}</p>}
        {job.appliedAt && <p className="ap-job-note ap-job-note-ok">Applied on {fmtDate(job.appliedAt)}</p>}

        {job.description && (
          <details className="ap-job-details">
            <summary>Show job description</summary>
            <p>{job.description.slice(0, 2200)}{job.description.length > 2200 ? "…" : ""}</p>
          </details>
        )}

        <div className="ap-job-actions">
          {status === "matched" && (
            <>
              <button type="button" className="b primary small" disabled={busy} onClick={() => onAction(job.id, "queue")}>
                {busy ? "Working…" : "Queue apply"}
              </button>
              <button type="button" className="b small" disabled={busy} onClick={() => onAction(job.id, "skip")}>Skip</button>
            </>
          )}
          {status === "queued" && (
            <>
              <span className="ap-wait">{workerOnline ? "Waiting for the worker" : "Waiting — start the worker to send it"}</span>
              <button type="button" className="b small" disabled={busy} onClick={() => onAction(job.id, "skip")}>Skip</button>
            </>
          )}
          {status === "applying" && !stuckApplying && <span className="ap-wait">The worker is applying now…</span>}
          {stuckApplying && (
            <>
              <span className="ap-wait">The worker stopped while applying. Check the employer site before you retry.</span>
              <button type="button" className="b primary small" disabled={busy} onClick={() => onAction(job.id, "retry")}>
                {busy ? "Working…" : "Retry application"}
              </button>
              <button type="button" className="b small" disabled={busy} onClick={() => onAction(job.id, "skip")}>Skip</button>
            </>
          )}
          {(status === "needs_action" || status === "failed") && (
            <>
              <button type="button" className="b primary small" disabled={busy} onClick={() => onAction(job.id, "retry")}>
                {busy ? "Working…" : "Retry application"}
              </button>
              <button type="button" className="b small" disabled={busy} onClick={() => onAction(job.id, "skip")}>Skip</button>
            </>
          )}
          {status === "skipped" && (
            <button type="button" className="b small" disabled={busy} onClick={() => onAction(job.id, "reset")}>Restore to matches</button>
          )}
          {originalUrl && (
            <a className="b small ap-job-open" href={originalUrl} target="_blank" rel="noopener noreferrer">Open original</a>
          )}
        </div>
      </div>
    </article>
  );
}

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className="ap-switch"
      data-on={checked}
      onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  );
}

export function AgentApp() {
  const [state, setState] = useState<AgentState | null>(null);
  const [profile, setProfile] = useState<AgentProfile>(() => emptyProfile());
  const [titlesText, setTitlesText] = useState("");
  const [skillsText, setSkillsText] = useState("");
  const [tab, setTab] = useState<Tab>("profile");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [searching, setSearching] = useState(false);
  const [resumeBusy, setResumeBusy] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [filter, setFilter] = useState<JobFilter>("all");
  const [query, setQuery] = useState("");
  const [visible, setVisible] = useState(40);
  const [credSite, setCredSite] = useState("");
  const [credEmail, setCredEmail] = useState("");
  const [credPassword, setCredPassword] = useState("");
  const [credBusy, setCredBusy] = useState(false);
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const dirtyRef = useRef(false);
  const initTabDone = useRef(false);

  const markDirty = useCallback(() => {
    dirtyRef.current = true;
    setDirty(true);
  }, []);

  const refresh = useCallback(async (syncProfile = false): Promise<AgentState | null> => {
    try {
      const res = await fetch("/api/agent/state", { cache: "no-store" });
      if (res.status === 401) {
        window.location.href = "/login?next=/agent";
        return null;
      }
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not load agent data.");
        return null;
      }
      const s = data.state as AgentState;
      setState(s);
      if (syncProfile) {
        const p = s.profile ?? emptyProfile();
        setProfile(p);
        setTitlesText(p.desiredTitles.join(", "));
        setSkillsText(p.skills.join(", "));
        dirtyRef.current = false;
        setDirty(false);
        if (!initTabDone.current) {
          initTabDone.current = true;
          setTab(p.completed ? "matches" : "profile");
        }
      }
      return s;
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
      return null;
    }
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      await refresh(true);
      if (alive) setLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, [refresh]);

  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh(false);
    }, 20000);
    return () => window.clearInterval(id);
  }, [refresh]);

  const problems = useMemo(() => profileProblems(profile), [profile]);
  const jobs = state?.jobs ?? [];
  const workerOnline = Boolean(state?.worker.online);

  const counts = useMemo(() => {
    const c = { all: jobs.length, matched: 0, ready: 0, queued: 0, applied: 0, needs: 0, skipped: 0 };
    for (const j of jobs) {
      if (j.status === "matched") {
        c.matched++;
        if (j.score >= profile.minScore) c.ready++;
      } else if (j.status === "queued" || j.status === "applying") c.queued++;
      else if (j.status === "applied") c.applied++;
      else if (j.status === "needs_action" || j.status === "failed") c.needs++;
      else if (j.status === "skipped") c.skipped++;
    }
    return c;
  }, [jobs, profile.minScore]);

  const filteredJobs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return jobs.filter((j) => {
      if (filter === "matched" && j.status !== "matched") return false;
      if (filter === "queued" && j.status !== "queued" && j.status !== "applying") return false;
      if (filter === "applied" && j.status !== "applied") return false;
      if (filter === "needs" && j.status !== "needs_action" && j.status !== "failed") return false;
      if (filter === "skipped" && j.status !== "skipped") return false;
      if (q && !`${j.title} ${j.company} ${j.location}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [jobs, filter, query]);

  const history = useMemo(
    () =>
      jobs
        .filter((j) => ["queued", "applying", "applied", "needs_action", "failed"].includes(j.status))
        .sort((a, b) => (b.appliedAt || b.createdAt).localeCompare(a.appliedAt || a.createdAt)),
    [jobs],
  );

  function patchProfile(patch: Partial<AgentProfile>) {
    setProfile((p) => ({ ...p, ...patch }));
    markDirty();
    setNotice("");
    setError("");
  }

  function toggleArray<T extends string>(list: T[], value: T): T[] {
    return list.includes(value) ? list.filter((x) => x !== value) : [...list, value];
  }

  function applyDraftSample() {
    const sample = sampleProfile();
    setProfile(sample);
    setTitlesText(sample.desiredTitles.join(", "));
    setSkillsText(sample.skills.join(", "));
    markDirty();
    setNotice("Sample data loaded. Edit it to match you, then press Save profile.");
    setError("");
  }

  async function saveProfile(silent = false): Promise<boolean> {
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/agent/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(profile),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Could not save your profile.");
        return false;
      }
      const saved = data.profile as AgentProfile;
      setProfile(saved);
      setTitlesText(saved.desiredTitles.join(", "));
      setSkillsText(saved.skills.join(", "));
      dirtyRef.current = false;
      setDirty(false);
      if (!silent) {
        const list = Array.isArray(data.problems) ? data.problems : [];
        setNotice(list.length ? `Saved as a draft. Still needed: ${list.join(" ")}` : "Profile saved. You can run a search now.");
      }
      await refresh(false);
      return true;
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function uploadResume(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setResumeBusy(true);
    setError("");
    setNotice("");
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/agent/resume", { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Could not upload the résumé.");
        return;
      }
      setProfile((p) => ({
        ...p,
        resumeFileName: data.profile.resumeFileName ?? "",
        resumeStoragePath: data.profile.resumeStoragePath ?? "",
      }));
      setNotice("Résumé uploaded. Save your profile to keep any other edits.");
      await refresh(false);
    } catch {
      setError("Could not upload the résumé. Check your connection and try again.");
    } finally {
      e.target.value = "";
      setResumeBusy(false);
    }
  }

  async function removeResume() {
    if (!window.confirm("Remove your saved résumé? The worker will stop at forms that require one.")) return;
    setResumeBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/agent/resume", { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Could not remove the résumé.");
        return;
      }
      setProfile((p) => ({ ...p, resumeFileName: "", resumeStoragePath: "" }));
      setNotice("Résumé removed.");
      await refresh(false);
    } catch {
      setError("Could not remove the résumé. Check your connection and try again.");
    } finally {
      setResumeBusy(false);
    }
  }

  async function runSearch() {
    if (problems.length) {
      setError("Finish these first: " + problems.join(" "));
      setTab("profile");
      return;
    }
    setSearching(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/agent/search", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Job search failed.");
        return;
      }
      await refresh(false);
      const failed = (data.sources ?? []).filter((s: any) => s.status === "error");
      setFilter("all");
      setVisible(40);
      setTab("matches");
      let message = `Search finished: ${data.total} jobs ranked, ${data.fetched} fresh listings.`;
      if (failed.length) message += ` Some feeds failed: ${failed.map((s: any) => s.label).join(", ")}.`;
      setNotice(message);
    } catch {
      setError("Job search failed. Check your connection and try again.");
    } finally {
      setSearching(false);
    }
  }

  async function jobAction(id: string, action: "queue" | "skip" | "reset" | "retry") {
    if (action === "retry") {
      const job = jobs.find((j) => j.id === id);
      if (job) {
        const risky =
          job.status === "applying" ||
          job.status === "failed" ||
          /confirmation|before you apply again|submitted/i.test(job.note);
        if (
          risky &&
          !window.confirm(
            "The last attempt may already have reached the employer. Retrying can send a second application. Check the employer site first. Continue?",
          )
        ) {
          return;
        }
      }
    }
    setBusyId(id);
    setError("");
    setNotice("");
    try {
      const res = await fetch(`/api/agent/jobs/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Could not update the job.");
        return;
      }
      setState((prev) =>
        prev ? { ...prev, jobs: prev.jobs.map((j) => (j.id === id ? (data.job as AgentJob) : j)) } : prev,
      );
      await refresh(false);
      setNotice(
        action === "skip"
          ? "Job skipped."
          : action === "reset"
            ? "Job restored to matches."
            : action === "retry"
              ? "Job queued again. The worker will try it again."
              : workerOnline
                ? "Queued. The worker will pick it up on its next pass."
                : "Queued. Start the worker with npm run worker to send it.",
      );
    } catch {
      setError("Could not update the job. Check your connection and try again.");
    } finally {
      setBusyId(null);
    }
  }

  async function saveCredential(e: React.FormEvent) {
    e.preventDefault();
    setCredBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/agent/credentials", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ site: credSite, email: credEmail, password: credPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Could not save the login.");
        return;
      }
      setState((prev) => (prev ? { ...prev, credentials: data.credentials } : prev));
      setCredSite("");
      setCredEmail("");
      setCredPassword("");
      setNotice("Login saved and encrypted. The worker can use it on that site.");
    } catch {
      setError("Could not save the login. Check your connection and try again.");
    } finally {
      setCredBusy(false);
    }
  }

  async function removeCredential(site: string) {
    if (!window.confirm(`Remove the saved login for ${site}? The worker will not be able to sign in there.`)) return;
    setError("");
    try {
      const res = await fetch(`/api/agent/credentials?site=${encodeURIComponent(site)}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Could not remove the login.");
        return;
      }
      setState((prev) => (prev ? { ...prev, credentials: data.credentials } : prev));
      setRevealed((prev) => {
        const next = { ...prev };
        delete next[site];
        return next;
      });
      setNotice(`Login for ${site} removed.`);
    } catch {
      setError("Could not remove the login. Check your connection and try again.");
    }
  }

  async function revealCredential(site: string) {
    setError("");
    try {
      const res = await fetch(`/api/agent/credentials?reveal=${encodeURIComponent(site)}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Could not reveal the password.");
        return;
      }
      setRevealed((prev) => ({ ...prev, [site]: data.password }));
    } catch {
      setError("Could not reveal the password. Check your connection and try again.");
    }
  }

  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNotice("Password copied to clipboard.");
    } catch {
      setNotice("Could not copy. Select the password and copy it by hand.");
    }
  }

  if (loading) {
    return (
      <main className="ap-center">
        <div className="ap-card ap-loading">Loading your agent…</div>
      </main>
    );
  }

  if (!state) {
    return (
      <main className="ap-center">
        <div className="card">
          <h1>Agent unavailable</h1>
          <p>{error || "Could not load the agent."}</p>
          <button type="button" className="b primary" onClick={() => window.location.reload()}>Try again</button>
        </div>
      </main>
    );
  }

  const hasProfile = Boolean(state.profile?.completed);
  const banner = error || notice;
  const showMore = filteredJobs.length > visible;

  return (
    <>
      <header className="bar ap-bar">
        <div className="wrap bar-in">
          <Link className="brand" href="/">ApplyPilot</Link>
          <span className="ap-mode-chip" title={state.mode === "local" ? "Data is saved in the .data folder on this machine" : "Data is saved in Supabase"}>
            {state.mode === "local" ? "Local mode" : "Cloud sync"}
          </span>
          <span className="ap-worker-chip" data-online={workerOnline}>
            <i /> {workerOnline ? `Worker online · ${timeAgo(state.worker.lastSeen)}` : "Worker offline"}
          </span>
          <span className="sp" />
          {dirty && <span className="status" data-s="dirty">Unsaved changes</span>}
          {dirty && (
            <button type="button" className="b primary" disabled={saving} onClick={() => void saveProfile()}>
              {saving ? "Saving…" : "Save profile"}
            </button>
          )}
          {state.mode === "cloud" && (
            <form action="/auth/signout" method="post">
              <button className="b" type="submit">Sign out</button>
            </form>
          )}
        </div>
      </header>

      <main className="wrap ap-main">
        <div className="ap-tabs" role="tablist" aria-label="Agent sections">
          {TABS.map(([t, label]) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              className="ap-tab"
              onClick={() => setTab(t)}
            >
              {label}
              {t === "matches" && <span className="ap-tab-count">{counts.all}</span>}
              {t === "applications" && counts.queued + counts.needs > 0 && (
                <span className="ap-tab-count">{counts.queued + counts.needs}</span>
              )}
            </button>
          ))}
        </div>

        {banner && (
          <div className={`ap-banner ${error ? "ap-banner-err" : "ap-banner-ok"}`} role={error ? "alert" : "status"}>
            <span>{banner}</span>
            <button
              type="button"
              aria-label="Dismiss message"
              onClick={() => {
                setError("");
                setNotice("");
              }}
            >
              ×
            </button>
          </div>
        )}

        {/* ------------------------------------------------------------ matches */}
        {tab === "matches" && (
          <section className="ap-pane" role="tabpanel" aria-label="Matches">
            {!hasProfile && (
              <div className="ap-callout ap-callout-warn">
                <div>
                  <strong>Finish your profile first.</strong>
                  <p>The agent needs your details and skills before it can rank jobs for you.</p>
                </div>
                <button type="button" className="b" onClick={() => setTab("profile")}>Go to profile</button>
              </div>
            )}

            <div className="ap-hero-strip">
              <div>
                <p className="ap-eyebrow">Matches</p>
                <h1>Jobs that fit you.</h1>
                <p className="ap-sub">
                  Ranked by your desired titles, skills, experience level, location and work preferences. Listings
                  come from Jobicy, Arbeitnow, Remotive and Remote OK, and link back to the original source.
                </p>
              </div>
              <button
                type="button"
                className="b primary big ap-search-btn"
                onClick={() => void runSearch()}
                disabled={searching || problems.length > 0}
                title={problems.length ? "Finish your profile first" : undefined}
              >
                {searching ? "Searching feeds…" : jobs.length ? "Find new matches" : "Run first search"}
              </button>
            </div>

            {problems.length > 0 && (
              <p className="ap-inline-hint">Still needed before search: {problems.join(" ")}</p>
            )}

            {jobs.length > 0 && (
              <div className="tiles ap-tiles">
                <div className="tile"><div className="v">{counts.all}</div><div className="l">All jobs</div></div>
                <div className="tile"><div className="v">{counts.matched}</div><div className="l">Matched</div></div>
                <div className="tile"><div className="v">{counts.queued}</div><div className="l">In queue</div></div>
                <div className="tile"><div className="v">{counts.applied}</div><div className="l">Applied</div></div>
                <div className="tile"><div className="v">{counts.needs}</div><div className="l">Needs you</div></div>
              </div>
            )}

            {jobs.length === 0 ? (
              <div className="ap-empty">
                <div className="ap-empty-mark" aria-hidden="true">◎</div>
                <h2>{hasProfile ? "No searches yet." : "Your matches will appear here."}</h2>
                <p>
                  {hasProfile
                    ? "Press Run first search. The agent will pull live listings, remove duplicates and score each one for you."
                    : "Complete the Profile tab, then press Run first search to pull live jobs and graduate programmes."}
                </p>
                {hasProfile && (
                  <button type="button" className="b primary" onClick={() => void runSearch()} disabled={searching}>
                    {searching ? "Searching…" : "Run first search"}
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="ap-filters">
                  <div className="ap-filter-chips" role="group" aria-label="Filter jobs">
                    {(
                      [
                        ["all", "All", counts.all],
                        ["matched", "Matches", counts.matched],
                        ["queued", "Queue", counts.queued],
                        ["applied", "Applied", counts.applied],
                        ["needs", "Needs you", counts.needs],
                        ["skipped", "Skipped", counts.skipped],
                      ] as [JobFilter, string, number][]
                    ).map(([value, label, n]) => (
                      <button
                        key={value}
                        type="button"
                        className="ap-chip"
                        aria-pressed={filter === value}
                        onClick={() => {
                          setFilter(value);
                          setVisible(40);
                        }}
                      >
                        {label} <span>{n}</span>
                      </button>
                    ))}
                  </div>
                  <input
                    className="ap-search"
                    type="text"
                    placeholder="Filter by title, company or place"
                    aria-label="Filter jobs by title, company or place"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setVisible(40);
                    }}
                  />
                </div>

                {filteredJobs.length === 0 ? (
                  <p className="ap-empty-line">No jobs in this view. Try another filter or run a new search.</p>
                ) : (
                  <div className="ap-job-list">
                    {filteredJobs.slice(0, visible).map((job) => (
                      <JobCard
                        key={job.id}
                        job={job}
                        minScore={profile.minScore}
                        busy={busyId === job.id}
                        workerOnline={workerOnline}
                        onAction={(id, action) => void jobAction(id, action)}
                      />
                    ))}
                  </div>
                )}
                {showMore && (
                  <div className="ap-more">
                    <button type="button" className="b" onClick={() => setVisible((v) => v + 40)}>
                      Show more ({filteredJobs.length - visible} left)
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        )}

        {/* ------------------------------------------------------------ profile */}
        {tab === "profile" && (
          <section className="ap-pane" role="tabpanel" aria-label="Profile">
            {!hasProfile && (
              <div className="ap-welcome">
                <div>
                  <p className="ap-eyebrow">Set up</p>
                  <h1>Tell the agent who you are.</h1>
                  <p className="ap-sub">
                    This takes about three minutes. The agent uses these details to rank jobs and fill employer
                    forms. Nothing is submitted until you save, turn on auto-apply, and start the worker.
                  </p>
                  <div className="cta">
                    <button type="button" className="b primary" onClick={applyDraftSample}>Fill with sample data</button>
                    <span className="ap-small">Useful for a quick look. Edit it before searching.</span>
                  </div>
                </div>
              </div>
            )}

            {problems.length > 0 && (
              <div className="ap-callout ap-callout-warn">
                <div>
                  <strong>Still needed before matching:</strong>
                  <p>{problems.join(" ")}</p>
                </div>
              </div>
            )}

            {state.profile && !state.profile.completed && state.profile.resumeFileName && problems.length === 0 && (
              <p className="ap-inline-hint">Press Save profile to finish.</p>
            )}

            <div className="ap-card">
              <div className="ap-card-head">
                <h2>Personal details</h2>
                <span className="ap-hint">Used on employer application forms</span>
              </div>
              <div className="ap-grid-2">
                <label className="field">
                  <span>Full name *</span>
                  <input type="text" autoComplete="name" value={profile.fullName} onChange={(e) => patchProfile({ fullName: e.target.value })} placeholder="Ada Okafor" />
                </label>
                <label className="field">
                  <span>Email *</span>
                  <input type="email" autoComplete="email" value={profile.email} onChange={(e) => patchProfile({ email: e.target.value })} placeholder="you@example.com" />
                </label>
                <label className="field">
                  <span>Phone with country code *</span>
                  <input type="text" autoComplete="tel" value={profile.phone} onChange={(e) => patchProfile({ phone: e.target.value })} placeholder="+234 801 234 5678" />
                </label>
                <label className="field">
                  <span>City *</span>
                  <input type="text" autoComplete="address-level2" value={profile.location} onChange={(e) => patchProfile({ location: e.target.value })} placeholder="Lagos" />
                </label>
                <label className="field">
                  <span>Country *</span>
                  <input type="text" autoComplete="country-name" value={profile.country} onChange={(e) => patchProfile({ country: e.target.value })} placeholder="Nigeria" />
                </label>
                <label className="field">
                  <span>Years of experience</span>
                  <input type="number" min={0} max={50} step={0.5} value={profile.yearsExperience} onChange={(e) => patchProfile({ yearsExperience: Number(e.target.value) || 0 })} />
                </label>
                <label className="field ap-span-2">
                  <span>Headline</span>
                  <input type="text" value={profile.headline} onChange={(e) => patchProfile({ headline: e.target.value })} placeholder="Graduate software engineer" />
                </label>
                <label className="field ap-span-2">
                  <span>Education</span>
                  <input type="text" value={profile.education} onChange={(e) => patchProfile({ education: e.target.value })} placeholder="BSc Computer Science, University of Lagos, 2026" />
                </label>
                <label className="field ap-span-2">
                  <span>Short summary</span>
                  <textarea value={profile.summary} onChange={(e) => patchProfile({ summary: e.target.value })} placeholder="What you studied, what you can do, and what kind of role you want." rows={4} />
                </label>
              </div>
            </div>

            <div className="ap-card">
              <div className="ap-card-head">
                <h2>Job preferences</h2>
                <span className="ap-hint">These drive the match score</span>
              </div>
              <div className="ap-grid-2">
                <label className="field ap-span-2">
                  <span>Desired job titles *</span>
                  <input
                    type="text"
                    value={titlesText}
                    onChange={(e) => {
                      setTitlesText(e.target.value);
                      patchProfile({ desiredTitles: splitList(e.target.value) });
                    }}
                    placeholder="Graduate Software Engineer, Junior Developer, Graduate Trainee"
                  />
                  <small className="ap-small">Separate titles with commas. Include graduate, trainee or internship titles if you want them.</small>
                </label>
                <label className="field ap-span-2">
                  <span>Skills *</span>
                  <input
                    type="text"
                    value={skillsText}
                    onChange={(e) => {
                      setSkillsText(e.target.value);
                      patchProfile({ skills: splitList(e.target.value) });
                    }}
                    placeholder="JavaScript, React, SQL, Python, Communication"
                  />
                  <small className="ap-small">Separate skills with commas. The agent looks for them in the title, tags and description.</small>
                </label>
                <div className="field ap-span-2">
                  <span className="lab">Job types</span>
                  <div className="ap-chip-group" role="group" aria-label="Job types">
                    {JOB_TYPE_OPTIONS.map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        className="ap-chip"
                        aria-pressed={profile.jobTypes.includes(value)}
                        onClick={() => patchProfile({ jobTypes: toggleArray(profile.jobTypes, value) })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="field ap-span-2">
                  <span className="lab">Work modes</span>
                  <div className="ap-chip-group" role="group" aria-label="Work modes">
                    {WORK_MODE_OPTIONS.map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        className="ap-chip"
                        aria-pressed={profile.workModes.includes(value)}
                        onClick={() => patchProfile({ workModes: toggleArray(profile.workModes, value) })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <label className="field ap-span-2">
                  <span>Minimum match score: {profile.minScore}%</span>
                  <input
                    type="range"
                    min={30}
                    max={90}
                    step={5}
                    value={profile.minScore}
                    onChange={(e) => patchProfile({ minScore: Number(e.target.value) })}
                  />
                  <small className="ap-small">
                    Auto-apply only picks matched jobs at or above this score. You can still queue a lower-scoring job by hand.
                  </small>
                </label>
              </div>
            </div>

            <div className="ap-card">
              <div className="ap-card-head">
                <h2>Application answers</h2>
                <span className="ap-hint">Only filled when you choose Yes or No</span>
              </div>
              <p className="ap-card-note">
                The worker never guesses these. If you choose “Not sure”, it leaves the field blank and stops the
                application for you to finish.
              </p>
              <div className="ap-grid-2">
                <label className="field">
                  <span>Authorized to work where the job is?</span>
                  <select value={profile.workAuthorization} onChange={(e) => patchProfile({ workAuthorization: e.target.value as AgentProfile["workAuthorization"] })}>
                    <option value="">Not answered</option>
                    <option value="yes">Yes</option>
                    <option value="no">No</option>
                    <option value="unsure">Not sure</option>
                  </select>
                </label>
                <label className="field">
                  <span>Need visa sponsorship?</span>
                  <select value={profile.needsSponsorship} onChange={(e) => patchProfile({ needsSponsorship: e.target.value as AgentProfile["needsSponsorship"] })}>
                    <option value="">Not answered</option>
                    <option value="yes">Yes</option>
                    <option value="no">No</option>
                    <option value="unsure">Not sure</option>
                  </select>
                </label>
                <label className="field">
                  <span>Willing to relocate?</span>
                  <select value={profile.willingToRelocate} onChange={(e) => patchProfile({ willingToRelocate: e.target.value as AgentProfile["willingToRelocate"] })}>
                    <option value="">Not answered</option>
                    <option value="yes">Yes</option>
                    <option value="no">No</option>
                    <option value="unsure">Not sure</option>
                  </select>
                </label>
                <label className="field">
                  <span>Availability / notice period</span>
                  <input type="text" value={profile.availability} onChange={(e) => patchProfile({ availability: e.target.value })} placeholder="Available immediately, or 4 weeks" />
                </label>
                <label className="field">
                  <span>Expected salary (optional)</span>
                  <input type="text" value={profile.salaryExpectation} onChange={(e) => patchProfile({ salaryExpectation: e.target.value })} placeholder="NGN 450,000 per month" />
                </label>
              </div>
            </div>

            <div className="ap-card">
              <div className="ap-card-head">
                <h2>Résumé and cover letter</h2>
                <span className="ap-hint">Needed by most employer forms</span>
              </div>
              <div className="ap-resume-row">
                <div className="ap-resume-status">
                  {profile.resumeFileName ? (
                    <>
                      <strong>{profile.resumeFileName}</strong>
                      <span className="ap-uploaded">Saved</span>
                    </>
                  ) : (
                    <span>No résumé uploaded yet. Many forms require one.</span>
                  )}
                </div>
                <div className="ap-resume-actions">
                  {profile.resumeFileName && (
                    <a className="b small" href="/api/agent/resume">Download</a>
                  )}
                  {profile.resumeFileName && (
                    <button type="button" className="b small" disabled={resumeBusy} onClick={() => void removeResume()}>Remove</button>
                  )}
                  <label className={`b small ap-upload-btn ${resumeBusy ? "is-busy" : ""}`}>
                    <input type="file" accept=".pdf,.doc,.docx,.txt" onChange={(e) => void uploadResume(e)} disabled={resumeBusy} />
                    {resumeBusy ? "Uploading…" : profile.resumeFileName ? "Replace résumé" : "Upload résumé"}
                  </label>
                </div>
              </div>
              <p className="ap-small">PDF, DOC, DOCX or TXT. Maximum 4 MB. It is stored privately and uploaded only when you apply.</p>
              <label className="field">
                <span>Cover letter (optional)</span>
                <textarea
                  rows={5}
                  maxLength={5000}
                  value={profile.coverLetter}
                  onChange={(e) => patchProfile({ coverLetter: e.target.value })}
                  placeholder="Leave empty and the worker writes a short letter from your summary, skills and education."
                />
                <small className="ap-small">If you write one, the worker uses it for every application. Use {"{title}"} and {"{company}"} only if you want them left as plain text.</small>
              </label>
            </div>

            <div className="ap-save-row">
              <button type="button" className="b primary big" onClick={() => void saveProfile()} disabled={saving || !dirty}>
                {saving ? "Saving…" : "Save profile"}
              </button>
              {!dirty && state.profile?.completed && <span className="ap-small">All changes saved.</span>}
              {dirty && <span className="ap-small">You have unsaved changes.</span>}
            </div>
          </section>
        )}

        {/* -------------------------------------------------------- applications */}
        {tab === "applications" && (
          <section className="ap-pane" role="tabpanel" aria-label="Applications">
            <div className="ap-hero-strip ap-strip-tight">
              <div>
                <p className="ap-eyebrow">Applications</p>
                <h1>Automation and history.</h1>
                <p className="ap-sub">The worker applies to queued jobs, and to matches at or above your score when auto-apply is on.</p>
              </div>
            </div>

            <div className="ap-two-col">
              <div className="ap-card">
                <div className="ap-card-head">
                  <h2>Worker</h2>
                  <span className="ap-worker-chip" data-online={workerOnline}>
                    <i /> {workerOnline ? "Online" : "Offline"}
                  </span>
                </div>
                <p className="ap-card-note">
                  {workerOnline
                    ? `Last heartbeat ${timeAgo(state.worker.lastSeen)}. It will check for queued jobs on its next pass.`
                    : "The worker is not running. Start it on the machine with your résumé or on a worker host. It stays offline until then."}
                </p>
                <pre className="ap-code ap-code-small"><code>{`npm install
npx playwright install chromium
npm run worker`}</code></pre>
                <p className="ap-small">
                  {state.mode === "local"
                    ? "Local mode: the worker reads the same .data folder as this site."
                    : "Cloud mode: give the worker the same SUPABASE_SERVICE_ROLE_KEY and CREDENTIALS_ENCRYPTION_KEY as the web app."}
                </p>
              </div>

              <div className="ap-card">
                <div className="ap-card-head">
                  <h2>Auto-apply</h2>
                  {dirty && <span className="ap-hint">Unsaved</span>}
                </div>
                <div className="ap-toggle-row">
                  <div>
                    <strong>Apply automatically to good matches</strong>
                    <p>Matches at or above {profile.minScore}% are attempted without you pressing Queue. Queued jobs are always attempted.</p>
                  </div>
                  <Switch checked={profile.autoApply} onChange={(v) => patchProfile({ autoApply: v })} label="Auto-apply to good matches" />
                </div>
                <div className="ap-toggle-row">
                  <div>
                    <strong>Create accounts when a form needs one</strong>
                    <p>Uses your profile email and a generated password saved under Logins. Stops for CAPTCHA or email verification.</p>
                  </div>
                  <Switch checked={profile.autoCreateAccounts} onChange={(v) => patchProfile({ autoCreateAccounts: v })} label="Create accounts when needed" />
                </div>
                {profile.autoApply && problems.length > 0 && (
                  <p className="ap-inline-hint">Finish your profile before auto-apply can run.</p>
                )}
                {profile.autoApply && profile.completed && !profile.resumeFileName && (
                  <p className="ap-inline-hint">No résumé saved. Many forms will stop and ask you to add one.</p>
                )}
                <div className="ap-inline-actions">
                  <button type="button" className="b primary" disabled={!dirty || saving} onClick={() => void saveProfile()}>
                    {saving ? "Saving…" : "Save automation settings"}
                  </button>
                  {!dirty && <span className="ap-small">Settings are saved.</span>}
                </div>
              </div>
            </div>

            <div className="ap-card">
              <div className="ap-card-head">
                <h2>Application history</h2>
                <span className="ap-hint">{history.length} item{history.length === 1 ? "" : "s"}</span>
              </div>
              {history.length === 0 ? (
                <p className="ap-empty-line">Nothing here yet. Queue a job from Matches, or turn on auto-apply and start the worker.</p>
              ) : (
                <ul className="ap-history">
                  {history.map((j) => (
                    <li key={j.id}>
                      <span className={`ap-pill ap-pill-${toneFor(j.status)}`}>{STATUS_LABEL[j.status]}</span>
                      <div className="ap-history-info">
                        <strong>{j.title}</strong>
                        <span>
                          {j.company || "Company not listed"}
                          {j.appliedAt ? ` · applied ${fmtDate(j.appliedAt)}` : ""}
                        </span>
                        {j.note && <p>{j.note}</p>}
                      </div>
                      {httpHref(j.url) && (
                        <a className="b small" href={httpHref(j.url) ?? undefined} target="_blank" rel="noopener noreferrer">Open</a>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="ap-card">
              <div className="ap-card-head">
                <h2>Activity</h2>
                <span className="ap-hint">Latest first</span>
              </div>
              {state.runs.length === 0 ? (
                <p className="ap-empty-line">No activity yet. Run a search to start.</p>
              ) : (
                <ul className="ap-log">
                  {state.runs.map((r) => (
                    <li key={r.id} data-status={r.status}>
                      <span className="ap-log-dot" aria-hidden="true" />
                      <div>
                        <p>{r.message}</p>
                        <span>{r.kind} · {timeAgo(r.createdAt)}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        )}

        {/* --------------------------------------------------------------- logins */}
        {tab === "logins" && (
          <section className="ap-pane" role="tabpanel" aria-label="Saved logins">
            <div className="ap-hero-strip ap-strip-tight">
              <div>
                <p className="ap-eyebrow">Logins</p>
                <h1>Employer accounts.</h1>
                <p className="ap-sub">
                  Save the email and password the worker should use when an employer site asks for an account. Each
                  password is encrypted before it is stored and is never sent back to the page unless you press Reveal.
                </p>
              </div>
            </div>

            <div className="ap-two-col">
              <div className="ap-card">
                <div className="ap-card-head">
                  <h2>Add a login</h2>
                </div>
                <form className="ap-cred-form" onSubmit={(e) => void saveCredential(e)}>
                  <label className="field">
                    <span>Website domain</span>
                    <input type="text" value={credSite} onChange={(e) => setCredSite(e.target.value)} placeholder="boards.greenhouse.io" autoComplete="off" spellCheck={false} required />
                  </label>
                  <label className="field">
                    <span>Email</span>
                    <input type="email" value={credEmail} onChange={(e) => setCredEmail(e.target.value)} placeholder="you@example.com" autoComplete="off" required />
                  </label>
                  <label className="field">
                    <span>Password</span>
                    <input type="password" value={credPassword} onChange={(e) => setCredPassword(e.target.value)} placeholder="At least 8 characters" autoComplete="new-password" required />
                  </label>
                  <button type="submit" className="b primary" disabled={credBusy}>{credBusy ? "Saving…" : "Save login"}</button>
                </form>
                <p className="ap-small">
                  Use the domain that appears in the browser address bar when the site asks you to sign in. A login
                  saved for <code>greenhouse.io</code> also works for <code>boards.greenhouse.io</code>.
                </p>
              </div>

              <div className="ap-card">
                <div className="ap-card-head">
                  <h2>Saved logins</h2>
                  <span className="ap-hint">{state.credentials.length} saved</span>
                </div>
                {state.credentials.length === 0 ? (
                  <p className="ap-empty-line">No saved logins yet. Add one here, or let the worker create an account when a form requires it.</p>
                ) : (
                  <ul className="ap-cred-list">
                    {state.credentials.map((c) => (
                      <li key={c.site}>
                        <div className="ap-cred-info">
                          <strong>{c.site}</strong>
                          <span>{c.email}</span>
                          <small>Updated {fmtDate(c.updatedAt)}</small>
                        </div>
                        <div className="ap-cred-actions">
                          {revealed[c.site] ? (
                            <button type="button" className="b small" onClick={() => setRevealed((p) => { const n = { ...p }; delete n[c.site]; return n; })}>Hide</button>
                          ) : (
                            <button type="button" className="b small" onClick={() => void revealCredential(c.site)}>Reveal</button>
                          )}
                          <button type="button" className="b small" onClick={() => void removeCredential(c.site)}>Remove</button>
                        </div>
                        {revealed[c.site] && (
                          <div className="ap-reveal">
                            <code>{revealed[c.site]}</code>
                            <button type="button" className="b small" onClick={() => void copyText(revealed[c.site])}>Copy</button>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            <div className="ap-card ap-guardrails">
              <div className="ap-card-head">
                <h2>How applications stay safe</h2>
              </div>
              <ul className="ap-checks">
                <li>The worker uses a real Chromium browser and stops when a site shows a CAPTCHA or email verification step.</li>
                <li>It never ticks demographic, gender, race, disability or veteran questions. Optional ones stay blank; required ones stop the application.</li>
                <li>It fills work authorization, sponsorship and relocation answers only when you set them to Yes or No.</li>
                <li>It submits only when no required field is flagged as invalid. After submit, it needs a confirmation message before it marks a job Applied.</li>
                <li>Some sites do not allow automated applications. The worker does not bypass blocks. If a site refuses it, submit that one yourself.</li>
              </ul>
            </div>
          </section>
        )}
      </main>
    </>
  );
}
