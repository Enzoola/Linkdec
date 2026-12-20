import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

let cachedKey: Buffer | null = null;

function cloudMode() {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.SUPABASE_SERVICE_ROLE_KEY &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  );
}

function dataDir() {
  return process.env.AGENT_DATA_DIR || path.join(process.cwd(), ".data");
}

function getKey(): Buffer {
  if (cachedKey) return cachedKey;

  let secret = process.env.CREDENTIALS_ENCRYPTION_KEY;
  if (!secret) {
    if (cloudMode()) {
      throw new Error("CREDENTIALS_ENCRYPTION_KEY is required when Supabase cloud mode is enabled.");
    }
    // Local single-user mode: keep a random key beside the local data.
    const dir = dataDir();
    const keyFile = path.join(dir, "secret.key");
    fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(keyFile)) {
      secret = fs.readFileSync(keyFile, "utf8").trim();
    } else {
      secret = crypto.randomBytes(32).toString("base64");
      fs.writeFileSync(keyFile, secret, { mode: 0o600 });
    }
  }

  cachedKey = crypto.scryptSync(secret, "applypilot-credentials-v1", 32);
  return cachedKey;
}

export function encryptSecret(plain: string): string {
  const key = getKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64url"), tag.toString("base64url"), body.toString("base64url")].join(".");
}

export function decryptSecret(payload: string): string {
  const parts = payload.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") throw new Error("Unsupported credential format.");
  const key = getKey();
  const iv = Buffer.from(parts[1], "base64url");
  const tag = Buffer.from(parts[2], "base64url");
  const body = Buffer.from(parts[3], "base64url");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
}

export function generateStrongPassword(length = 20): string {
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const digits = "23456789";
  const symbols = "!@#$%^&*-_=+";
  const all = lower + upper + digits + symbols;
  const chars = [
    lower[crypto.randomInt(lower.length)],
    upper[crypto.randomInt(upper.length)],
    digits[crypto.randomInt(digits.length)],
    symbols[crypto.randomInt(symbols.length)],
  ];
  for (let i = chars.length; i < length; i++) chars.push(all[crypto.randomInt(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}
