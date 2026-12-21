export type StorageMode = "local" | "cloud";

export type JobStatus = "matched" | "queued" | "applying" | "applied" | "needs_action" | "failed" | "skipped";

export type JobTypePref = "full-time" | "part-time" | "contract" | "internship" | "graduate";
export type WorkMode = "remote" | "hybrid" | "onsite";

export type AgentProfile = {
  fullName: string;
  email: string;
  phone: string;
  location: string;
  country: string;
  headline: string;
  summary: string;
  skills: string[];
  education: string;
  yearsExperience: number;
  desiredTitles: string[];
  jobTypes: JobTypePref[];
  workModes: WorkMode[];
  minScore: number;
  autoApply: boolean;
  autoCreateAccounts: boolean;
  autoSubmit: boolean;
  workAuthorization: "yes" | "no" | "unsure" | "";
  needsSponsorship: "yes" | "no" | "unsure" | "";
  willingToRelocate: "yes" | "no" | "unsure" | "";
  salaryExpectation: string;
  availability: string;
  coverLetter: string;
  resumeFileName: string;
  resumeStoragePath: string;
  completed: boolean;
};

export type AgentJob = {
  id: string;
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
  score: number;
  reasons: string[];
  status: JobStatus;
  note: string;
  appliedAt: string | null;
  applyingAt: string | null;
  createdAt: string;
};

export type AgentRun = {
  id: string;
  kind: string;
  jobId: string | null;
  status: string;
  message: string;
  createdAt: string;
};

export type CredentialInfo = {
  site: string;
  email: string;
  updatedAt: string;
};

export type AgentState = {
  mode: StorageMode;
  userEmail: string | null;
  profile: AgentProfile | null;
  jobs: AgentJob[];
  runs: AgentRun[];
  credentials: CredentialInfo[];
  worker: { online: boolean; lastSeen: string | null };
};

export function emptyProfile(): AgentProfile {
  return {
    fullName: "",
    email: "",
    phone: "",
    location: "",
    country: "",
    headline: "",
    summary: "",
    skills: [],
    education: "",
    yearsExperience: 0,
    desiredTitles: [],
    jobTypes: ["full-time", "internship", "graduate"],
    workModes: ["remote", "hybrid", "onsite"],
    minScore: 60,
    autoApply: false,
    autoCreateAccounts: false,
    autoSubmit: true,
    workAuthorization: "",
    needsSponsorship: "",
    willingToRelocate: "",
    salaryExpectation: "",
    availability: "",
    coverLetter: "",
    resumeFileName: "",
    resumeStoragePath: "",
    completed: false,
  };
}
