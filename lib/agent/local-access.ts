import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { cookies, headers } from "next/headers";

export const LOCAL_SESSION_COOKIE = "applypilot_local_session";
export const LOCAL_SESSION_MAX_AGE = 7 * 24 * 60 * 60;

const MIN_KEY_LENGTH = 16;
const SESSION_MESSAGE = "applypilot-local-session-v1";

function dataDir() {
  return process.env.AGENT_DATA_DIR || path.join(process.cwd(), ".data");
}

function keyFile() {
  return path.join(dataDir(), "local-access.key");
}

export type LocalAccessKey =
  | { key: string; source: "env" | "file"; problem?: undefined }
  | { key: null; source: null; problem: string };

// Local mode is never anonymous. It needs a key that stays on the server host:
// either AGENT_LOCAL_KEY or a generated file in the private data folder.
export function getLocalAccessKey(): LocalAccessKey {
  const envKey = process.env.AGENT_LOCAL_KEY?.trim();
  if (envKey) {
    if (envKey.length < MIN_KEY_LENGTH) {
      return { key: null, source: null, problem: `AGENT_LOCAL_KEY must have at least ${MIN_KEY_LENGTH} characters.` };
    }
    return { key: envKey, source: "env" };
  }

  const file = keyFile();
  try {
    if (fs.existsSync(file)) {
      const existing = fs.readFileSync(file, "utf8").trim();
      if (existing.length < MIN_KEY_LENGTH) {
        return {
          key: null,
          source: null,
          problem: `The local access key file is too short. Delete ${file} so a new key can be made.`,
        };
      }
      return { key: existing, source: "file" };
    }
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const generated = crypto.randomBytes(32).toString("base64url");
    try {
      fs.writeFileSync(file, `${generated}\n`, { mode: 0o600, flag: "wx" });
      return { key: generated, source: "file" };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const raced = fs.readFileSync(file, "utf8").trim();
      if (raced.length >= MIN_KEY_LENGTH) return { key: raced, source: "file" };
      return { key: null, source: null, problem: "The local access key file could not be read." };
    }
  } catch {
    return { key: null, source: null, problem: "Could not create or read the local access key file." };
  }
}

function hostnameOf(raw: string, pickLast = false): string {
  const parts = raw
    .split(",")
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  const first = pickLast ? parts[parts.length - 1] : parts[0];
  if (!first) return "";
  if (first.startsWith("[")) {
    const end = first.indexOf("]");
    return end > 0 ? first.slice(1, end) : "";
  }
  return first.split(":")[0] ?? "";
}

function isLoopbackHostname(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
}

// Local mode is only offered on a loopback address. BOTH the Host header and
// the nearest proxy's X-Forwarded-Host (the last value) must be loopback, so a
// public proxy or a spoofed header cannot make a public request look local.
export async function isLoopbackRequest(): Promise<boolean> {
  try {
    const h = await headers();
    if (!isLoopbackHostname(hostnameOf(h.get("host") ?? ""))) return false;
    const forwarded = h.get("x-forwarded-host");
    if (forwarded && !isLoopbackHostname(hostnameOf(forwarded, true))) return false;
    return true;
  } catch {
    return false;
  }
}

function sessionToken(key: string): string {
  return crypto.createHmac("sha256", key).update(SESSION_MESSAGE).digest("base64url");
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && left.length > 0 && crypto.timingSafeEqual(left, right);
}

export function checkLocalAccessKey(input: string): boolean {
  const state = getLocalAccessKey();
  if (!state.key || !input) return false;
  const a = crypto.createHash("sha256").update(input, "utf8").digest();
  const b = crypto.createHash("sha256").update(state.key, "utf8").digest();
  return crypto.timingSafeEqual(a, b);
}

export function localSessionCookie(key: string) {
  return {
    name: LOCAL_SESSION_COOKIE,
    value: sessionToken(key),
    options: {
      httpOnly: true,
      sameSite: "lax" as const,
      secure: false,
      path: "/",
      maxAge: LOCAL_SESSION_MAX_AGE,
    },
  };
}

export async function hasLocalSession(): Promise<boolean> {
  try {
    const state = getLocalAccessKey();
    if (!state.key) return false;
    const store = await cookies();
    const value = store.get(LOCAL_SESSION_COOKIE)?.value ?? "";
    return safeEqual(value, sessionToken(state.key));
  } catch {
    return false;
  }
}

export type LocalAccessStatus = {
  loopback: boolean;
  keyConfigured: boolean;
  unlocked: boolean;
  problem?: string;
};

export async function getLocalAccessStatus(): Promise<LocalAccessStatus> {
  const loopback = await isLoopbackRequest();
  if (!loopback) return { loopback: false, keyConfigured: false, unlocked: false };
  const state = getLocalAccessKey();
  if (!state.key) return { loopback: true, keyConfigured: false, unlocked: false, problem: state.problem };
  return { loopback: true, keyConfigured: true, unlocked: await hasLocalSession() };
}
