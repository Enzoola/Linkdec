export type FeedJob = {
  source: string;
  externalId: string;
  title: string;
  company: string;
  location: string;
  remote: boolean;
  jobType: string;
  url: string;
  applyUrl: string;
  description: string;
  tags: string[];
  salary: string;
  publishedAt: string;
};

export const FEEDS: { source: string; label: string; minIntervalMs: number }[] = [
  { source: "jobicy", label: "Jobicy", minIntervalMs: 60 * 60 * 1000 },
  { source: "arbeitnow", label: "Arbeitnow", minIntervalMs: 60 * 60 * 1000 },
  { source: "remotive", label: "Remotive", minIntervalMs: 6 * 60 * 60 * 1000 },
  { source: "remoteok", label: "Remote OK", minIntervalMs: 30 * 60 * 1000 },
];

export const SOURCE_LABELS: Record<string, string> = Object.fromEntries(FEEDS.map((f) => [f.source, f.label]));

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
};

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (entity[0] === "#") {
      const code = entity[1].toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return ENTITIES[entity.toLowerCase()] ?? match;
  });
}

export function cleanHtml(html: string): string {
  const decoded = decodeEntities(html || "");
  return decodeEntities(
    decoded
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<\/(p|div|li|h[1-6]|tr|br)>/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

async function getJson(url: string, headers: Record<string, string> = {}): Promise<any> {
  const res = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "ApplyPilot/1.0 job-search-agent", ...headers },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function str(v: unknown): string {
  return typeof v === "string" ? v : typeof v === "number" ? String(v) : "";
}

// Only web links are allowed. A feed must not inject javascript:, data: or
// file: links into the dashboard or the worker.
function httpUrl(v: unknown): string {
  const raw = str(v).trim();
  if (!raw) return "";
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}

async function fetchJobicy(): Promise<FeedJob[]> {
  const headers: Record<string, string> = {};
  if (process.env.JOBICY_API_KEY) headers.Authorization = `Bearer ${process.env.JOBICY_API_KEY}`;
  const data = await getJson("https://jobicy.com/api/jobs?count=100", headers);
  const jobs = Array.isArray(data.jobs) ? data.jobs : [];
  return jobs
    .map((j: any): FeedJob => {
      const salary =
        j.salaryMin || j.salaryMax
          ? `${j.salaryCurrency ?? ""} ${j.salaryMin ?? ""}${j.salaryMax ? "–" + j.salaryMax : ""} ${j.salaryPeriod ?? ""}`.trim()
          : "";
      return {
        source: "jobicy",
        externalId: str(j.id),
        title: str(j.jobTitle),
        company: str(j.companyName),
        location: str(j.jobGeo),
        remote: true,
        jobType: Array.isArray(j.jobType) ? j.jobType.join(", ") : str(j.jobType),
        url: httpUrl(j.url),
        applyUrl: httpUrl(j.url),
        description: cleanHtml(str(j.jobDescription) || str(j.jobExcerpt)).slice(0, 7000),
        tags: [...(Array.isArray(j.jobIndustry) ? j.jobIndustry : []), ...(Array.isArray(j.jobType) ? j.jobType : [])]
          .map(str)
          .filter(Boolean),
        salary,
        publishedAt: str(j.pubDate),
      };
    })
    .filter((j: FeedJob) => j.externalId && j.title && j.url);
}

async function fetchArbeitnow(): Promise<FeedJob[]> {
  const data = await getJson("https://www.arbeitnow.com/api/job-board-api");
  const jobs = Array.isArray(data.data) ? data.data : [];
  return jobs
    .map((j: any): FeedJob => {
      const url = httpUrl(j.url);
      return {
        source: "arbeitnow",
        externalId: str(j.slug) || url,
        title: str(j.title),
        company: str(j.company_name),
        location: str(j.location) || (j.remote ? "Remote" : "Germany / Europe"),
        remote: Boolean(j.remote),
        jobType: Array.isArray(j.job_types) ? j.job_types.join(", ") : str(j.job_types),
        url,
        applyUrl: url ? url.replace(/\/$/, "") + "/apply" : "",
        description: cleanHtml(str(j.description)).slice(0, 7000),
        tags: Array.isArray(j.tags) ? j.tags.map(str).filter(Boolean) : [],
        salary: "",
        publishedAt: j.created_at ? new Date(Number(j.created_at) * 1000).toISOString() : "",
      };
    })
    .filter((j: FeedJob) => j.externalId && j.title && j.url);
}

async function fetchRemotive(): Promise<FeedJob[]> {
  const data = await getJson("https://remotive.com/api/remote-jobs?limit=100");
  const jobs = Array.isArray(data.jobs) ? data.jobs : [];
  return jobs
    .map((j: any): FeedJob => ({
      source: "remotive",
      externalId: str(j.id),
      title: str(j.title),
      company: str(j.company_name),
      location: str(j.candidate_required_location) || "Remote",
      remote: true,
      jobType: str(j.job_type).replace(/_/g, " "),
      url: httpUrl(j.url),
      applyUrl: httpUrl(j.url),
      description: cleanHtml(str(j.description)).slice(0, 7000),
      tags: Array.isArray(j.tags) ? j.tags.map(str).filter(Boolean) : [],
      salary: str(j.salary),
      publishedAt: str(j.publication_date),
    }))
    .filter((j: FeedJob) => j.externalId && j.title && j.url);
}

async function fetchRemoteOk(): Promise<FeedJob[]> {
  const data = await getJson("https://remoteok.com/api");
  const jobs = Array.isArray(data) ? data : [];
  return jobs
    .filter((j: any) => j && j.id && j.position && (httpUrl(j.url) || j.slug))
    .map((j: any): FeedJob => {
      const tags: string[] = Array.isArray(j.tags) ? j.tags.map(str).filter(Boolean) : [];
      const url = httpUrl(j.url) || `https://remoteok.com/remote-jobs/${str(j.slug)}`;
      const salary =
        j.salary_min || j.salary_max
          ? `$${Math.round(Number(j.salary_min) / 1000)}k–$${Math.round(Number(j.salary_max) / 1000)}k`
          : "";
      return {
        source: "remoteok",
        externalId: str(j.id),
        title: str(j.position),
        company: str(j.company),
        location: "Remote",
        remote: true,
        jobType: tags.find((t) => /full.?time|part.?time|contract|intern/i.test(t)) ?? "",
        url,
        applyUrl: url,
        description: cleanHtml(str(j.description)).slice(0, 7000),
        tags,
        salary: /^\$0k–\$0k$/.test(salary) ? "" : salary,
        publishedAt: str(j.date) || (j.epoch ? new Date(Number(j.epoch) * 1000).toISOString() : ""),
      };
    });
}

export async function fetchFeed(source: string): Promise<FeedJob[]> {
  switch (source) {
    case "jobicy":
      return fetchJobicy();
    case "arbeitnow":
      return fetchArbeitnow();
    case "remotive":
      return fetchRemotive();
    case "remoteok":
      return fetchRemoteOk();
    default:
      return [];
  }
}
