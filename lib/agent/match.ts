import type { AgentJob, AgentProfile } from "./types";
import type { FeedJob } from "./job-feeds";

const STOP_WORDS = new Set(["the", "a", "an", "and", "or", "of", "in", "for", "at", "to", "with", "job", "role", "position", "work"]);

const COUNTRY_ALIASES: Record<string, string[]> = {
  nigeria: ["nigeria", "emea", "africa", "west africa"],
  ghana: ["ghana", "emea", "africa", "west africa"],
  kenya: ["kenya", "emea", "africa", "east africa"],
  "south africa": ["south africa", "emea", "africa", "southern africa"],
  egypt: ["egypt", "emea", "africa", "mena"],
  "united kingdom": ["uk", "united kingdom", "britain", "england", "emea", "europe"],
  "united states": ["usa", "united states", "u.s.", "america", "north america"],
  canada: ["canada", "north america", "americas"],
  germany: ["germany", "deutschland", "emea", "europe"],
  france: ["france", "emea", "europe"],
  netherlands: ["netherlands", "emea", "europe"],
  spain: ["spain", "emea", "europe"],
  ireland: ["ireland", "emea", "europe"],
  india: ["india", "apac", "asia"],
  singapore: ["singapore", "apac", "asia"],
  australia: ["australia", "apac", "oceania"],
  philippines: ["philippines", "apac", "asia"],
  brazil: ["brazil", "latam", "americas"],
  mexico: ["mexico", "latam", "americas"],
  "united arab emirates": ["uae", "united arab emirates", "emea", "middle east", "mena"],
};

const OTHER_COUNTRY_WORDS = [
  "usa",
  "united states",
  "u.s.",
  "canada",
  "united kingdom",
  "uk",
  "germany",
  "france",
  "netherlands",
  "spain",
  "ireland",
  "poland",
  "portugal",
  "italy",
  "india",
  "singapore",
  "australia",
  "new zealand",
  "philippines",
  "japan",
  "south korea",
  "brazil",
  "mexico",
  "argentina",
  "colombia",
  "united arab emirates",
  "uae",
  "saudi arabia",
  "israel",
  "turkey",
  "switzerland",
  "sweden",
  "norway",
  "denmark",
  "finland",
];

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasSkill(haystack: string, skill: string): boolean {
  const s = skill.trim().toLowerCase();
  if (!s) return false;
  if (s.length <= 3) return new RegExp(`(^|[^a-z0-9])${escapeRe(s)}([^a-z0-9]|$)`, "i").test(haystack);
  return haystack.includes(s);
}

function titleScore(title: string, desiredTitles: string[]) {
  const t = title.toLowerCase();
  let best = 0;
  let bestTitle = "";
  for (const desired of desiredTitles) {
    const d = desired.toLowerCase().trim();
    if (!d) continue;
    if (t.includes(d) || (t.length > 4 && d.includes(t) && t.split(/\s+/).length >= 2)) {
      if (40 > best) {
        best = 40;
        bestTitle = desired;
      }
      continue;
    }
    const tokens = d.split(/\W+/).filter((w) => w.length > 2 && !STOP_WORDS.has(w));
    if (!tokens.length) continue;
    const hits = tokens.filter((w) => t.includes(w)).length;
    const score = Math.min(30, hits * 12);
    if (score > best) {
      best = score;
      bestTitle = desired;
    }
  }
  return { score: best, title: bestTitle };
}

function locationScore(jobLocation: string, profile: AgentProfile) {
  const loc = jobLocation.toLowerCase();
  const country = profile.country.toLowerCase().trim();
  const city = profile.location.toLowerCase().trim();
  if (!loc) return { score: 0, reason: "" };
  if (/anywhere|worldwide|global|international|remote/.test(loc)) return { score: 4, reason: "" };
  if ((city && loc.includes(city)) || (country && loc.includes(country))) {
    return { score: 9, reason: `Location fits: ${jobLocation}` };
  }
  const aliases = COUNTRY_ALIASES[country] ?? [country];
  if (aliases.some((a) => loc.includes(a))) {
    return { score: 6, reason: `Location region fits: ${jobLocation}` };
  }
  const other = OTHER_COUNTRY_WORDS.find(
    (word) => word !== country && !aliases.includes(word) && new RegExp(`(^|[^a-z])${escapeRe(word)}([^a-z]|$)`).test(loc),
  );
  if (other) return { score: -10, reason: `Location may be limited to ${jobLocation}` };
  return { score: 0, reason: "" };
}

export function isGraduateProgram(job: Pick<AgentJob, "title" | "description" | "tags">): boolean {
  const t = `${job.title} ${job.tags.join(" ")}`.toLowerCase();
  return /graduate (program|programme|scheme|trainee|training|development)|graduate program|graduate programme|trainee program|trainee programme|rotational program|rotation program|early career program|new grad/.test(
    t,
  );
}

export function isEarlyCareer(job: Pick<AgentJob, "title">): boolean {
  return /graduate|trainee|intern(ship)?\b|entry.level|junior|early career|apprentice|associate\b|new grad/i.test(job.title);
}

export function isSeniorTitle(title: string): boolean {
  return /\b(senior|sr\.?|staff|principal|lead|head|director|manager|vp|vice president|chief|architect|expert|distinguished|fellow)\b/i.test(
    title,
  );
}

export function scoreJob(
  job: Pick<AgentJob, "title" | "company" | "location" | "remote" | "jobType" | "tags" | "description">,
  profile: AgentProfile,
): { score: number; reasons: string[] } {
  const reasons: string[] = [];
  let score = 18;
  const title = job.title || "";
  const t = title.toLowerCase();
  const haystack = `${title} ${job.tags.join(" ")} ${job.jobType} ${job.description.slice(0, 6000)}`.toLowerCase();

  const ts = titleScore(title, profile.desiredTitles);
  score += ts.score;
  if (ts.score >= 30) reasons.push(`Title fits "${ts.title}"`);

  const matchedSkills = profile.skills.filter((s) => hasSkill(haystack, s));
  if (matchedSkills.length) {
    score += Math.min(30, matchedSkills.length * 6);
    const inTitle = matchedSkills.filter((s) => hasSkill(t, s));
    score += Math.min(12, inTitle.length * 4);
    reasons.push(`Skills: ${matchedSkills.slice(0, 5).join(", ")}`);
  }

  const graduate = isGraduateProgram(job);
  const early = isEarlyCareer(job);
  const types = profile.jobTypes;
  if (graduate && types.includes("graduate")) {
    score += 16;
    reasons.push("Graduate or trainee program");
  } else if (early && (types.includes("graduate") || types.includes("internship"))) {
    score += 8;
    reasons.push("Early-career role");
  }
  if (types.includes("internship") && /\bintern(ship)?\b/i.test(title)) {
    score += 8;
    reasons.push("Internship matches your preferences");
  }
  const prefTypeHay = `${job.jobType} ${t} ${job.tags.join(" ")}`.toLowerCase();
  if (types.includes("part-time") && /part.?time/.test(prefTypeHay)) score += 4;
  if (types.includes("contract") && /contract|freelance/.test(prefTypeHay)) score += 4;

  if (profile.yearsExperience <= 2 && isSeniorTitle(title) && early === false) {
    score -= 24;
    reasons.push("Senior title — check the experience needed");
  } else if (profile.yearsExperience <= 2 && early) {
    score += 8;
    reasons.push("Fits early-career experience");
  }

  if (job.remote) {
    if (profile.workModes.includes("remote")) {
      score += 8;
      reasons.push("Remote work is in your preferences");
    } else {
      score -= 12;
      reasons.push("Remote role, but you did not select remote work");
    }
  } else if (profile.workModes.includes("onsite") || profile.workModes.includes("hybrid")) {
    score += 4;
  } else {
    score -= 12;
    reasons.push("On-site role, but you selected remote only");
  }

  const loc = locationScore(job.location, profile);
  score += loc.score;
  if (loc.score > 0 && loc.reason) reasons.push(loc.reason);
  if (loc.score < 0 && loc.reason) reasons.push(loc.reason);

  if (job.description) score += 2;

  const final = Math.max(0, Math.min(100, Math.round(score)));
  return { score: final, reasons: reasons.slice(0, 5) };
}

export function buildCoverLetter(profile: AgentProfile, job: Pick<AgentJob, "title" | "company" | "source">): string {
  if (profile.coverLetter.trim()) return profile.coverLetter.trim().slice(0, 4000);
  const company = job.company || "your team";
  const intro = profile.summary.trim() || profile.headline.trim() || `I am a ${profile.desiredTitles[0] ?? "candidate"} based in ${profile.location}.`;
  const skills = profile.skills.slice(0, 6).join(", ");
  const education = profile.education.trim() ? ` ${profile.education.trim()}` : "";
  return [
    "Dear Hiring Team,",
    "",
    `I am applying for the ${job.title} role at ${company}. ${intro}${education}`,
    skills ? `My relevant skills include ${skills}.` : "",
    profile.availability.trim() ? `I am available to start: ${profile.availability.trim()}.` : "",
    "Thank you for considering my application. I would welcome the chance to discuss how I can contribute.",
    "",
    "Kind regards,",
    profile.fullName,
    [profile.email, profile.phone].filter(Boolean).join(" · "),
  ]
    .filter((line, i, arr) => line !== "" || arr[i - 1] !== "")
    .join("\n")
    .trim();
}

export type ResumeSeed = Omit<
  AgentJob,
  "id" | "score" | "reasons" | "status" | "note" | "appliedAt" | "applyingAt" | "createdAt"
>;

export function feedJobToSeed(job: FeedJob): ResumeSeed {
  return { ...job, applyUrl: job.applyUrl || job.url };
}
