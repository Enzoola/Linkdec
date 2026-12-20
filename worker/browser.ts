import fs from "node:fs/promises";
import path from "node:path";
import { chromium, type BrowserContext, type Page } from "playwright";
import { generateStrongPassword } from "../lib/agent/crypto";
import { buildCoverLetter } from "../lib/agent/match";
import { deleteCredential, getCredential, materializeResume, saveCredential } from "../lib/agent/store";
import type { AgentJob, AgentProfile } from "../lib/agent/types";

export type ApplyOutcome = { status: "applied" | "needs_action" | "failed"; note: string; appliedAt?: string };

type ResolveResult = { page: Page; status: "ok" | "human_check" | "listing_gate" | "no_form" | "error"; note?: string };

type FieldInfo = {
  idx: number;
  tag: string;
  type: string;
  label: string;
  question: string;
  hay: string;
  name: string;
  required: boolean;
  checked: boolean;
  value: string;
  options: { value: string; label: string }[];
};

function dataDir() {
  return process.env.AGENT_DATA_DIR || path.join(process.cwd(), ".data");
}

function isPrivateIpv4(host: string): boolean {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return false;
  const parts = host.split(".").map(Number);
  if (parts.some((n) => n < 0 || n > 255)) return true;
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 198 && (b === 18 || b === 19))
  );
}

// Handles every written form of IPv6, not only ::1. For example
// [0:0:0:0:0:0:0:1] is loopback too, and [::ffff:127.0.0.1] maps to IPv4.
function isPrivateIpv6(host: string): boolean {
  const addr = host.split("%")[0];
  const embedded = addr.match(/(\d{1,3}(?:\.\d{1,3}){3})$/)?.[1];
  if (embedded && isPrivateIpv4(embedded)) return true;
  const halves = addr.split("::");
  if (halves.length > 2) return true;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length > 1 && halves[1] ? halves[1].split(":") : [];
  const groups = [...head];
  if (halves.length > 1) {
    const missing = 8 - head.length - tail.length;
    if (missing < 0) return true;
    for (let i = 0; i < missing; i++) groups.push("0");
  }
  groups.push(...tail);
  if (groups.length !== 8) return true;
  const nums = groups.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  if (nums.some((n) => !Number.isFinite(n))) return true;
  const [a, b] = nums;
  if (nums.every((n) => n === 0)) return true; // ::
  if (nums.slice(0, 7).every((n) => n === 0) && nums[7] === 1) return true; // ::1
  if (nums.slice(0, 5).every((n) => n === 0) && nums[5] === 0xffff) return true; // IPv4-mapped
  if ((a & 0xfe00) === 0xfc00) return true; // unique local fc00::/7
  if ((a & 0xffc0) === 0xfe80) return true; // link local fe80::/10
  return false;
}

// Job feeds are third-party data. Do not let a listing send the worker to a
// local or private network address (for example a cloud metadata endpoint).
function isPrivateHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host) return true;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".home.arpa")) {
    return true;
  }
  if (host.includes(":")) return isPrivateIpv6(host);
  return isPrivateIpv4(host);
}

function isBlockedRequestUrl(raw: string): boolean {
  if (process.env.AGENT_ALLOW_PRIVATE_URLS === "true") return false;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    return isPrivateHostname(url.hostname);
  } catch {
    return false;
  }
}

export async function openBrowser(userId: string): Promise<BrowserContext> {
  const dir = path.join(dataDir(), "browser-profiles", userId);
  await fs.mkdir(dir, { recursive: true });
  const context = await chromium.launchPersistentContext(dir, {
    headless: process.env.AGENT_HEADLESS !== "false",
    viewport: { width: 1280, height: 900 },
    locale: "en-US",
  });
  if (process.env.AGENT_ALLOW_PRIVATE_URLS !== "true") {
    await context.route("**/*", async (route) => {
      if (isBlockedRequestUrl(route.request().url())) {
        await route.abort("blockedbyclient").catch(() => undefined);
        return;
      }
      await route.continue().catch(() => undefined);
    });
  }
  return context;
}

async function shot(page: Page, jobId: string): Promise<void> {
  try {
    const dir = path.join(dataDir(), "screenshots");
    await fs.mkdir(dir, { recursive: true });
    await page.screenshot({ path: path.join(dir, `${jobId}.png`), fullPage: false, timeout: 5000 });
  } catch {
    // A screenshot is only a debugging aid.
  }
}

async function bodyText(page: Page): Promise<string> {
  try {
    return (await page.locator("body").innerText({ timeout: 4000 })).replace(/\s+/g, " ").trim();
  } catch {
    return "";
  }
}

async function humanCheck(page: Page): Promise<boolean> {
  // Only visible challenge widgets count. Many forms embed an invisible bot-check
  // script and still submit normally.
  const widgets = page.locator(
    'iframe[src*="captcha" i], iframe[src*="turnstile" i], iframe[src*="hcaptcha" i], iframe[title*="captcha" i], .cf-turnstile, #challenge-stage, #challenge-form',
  );
  const count = await widgets.count();
  for (let i = 0; i < count; i++) {
    const w = widgets.nth(i);
    if (!(await w.isVisible().catch(() => false))) continue;
    const box = await w.boundingBox().catch(() => null);
    if (box && box.width >= 40 && box.height >= 30) return true;
  }
  const text = await bodyText(page);
  return /just making sure you.{0,3}re human|complete the security check|verify (that )?you are human|verif(y|ies|ying) (that )?you are not a bot|performing security verification|unusual traffic|are you a robot|checking your browser/i.test(
    text,
  );
}

async function emailVerificationGate(page: Page): Promise<boolean> {
  const text = await bodyText(page);
  return /verify your email|verify your e-mail|check your (email|inbox|e-mail)|confirmation (link|code)|verification (link|code)|we sent (you )?(a|an) (link|code|email)|confirm your email|activate your account/i.test(
    text,
  );
}

async function clickIfVisible(page: Page, selectors: string[]): Promise<boolean> {
  for (const sel of selectors) {
    try {
      const loc = page.locator(sel).first();
      if ((await loc.count()) && (await loc.isVisible()) && (await loc.isEnabled())) {
        await loc.click({ timeout: 2000 });
        await page.waitForTimeout(400);
        return true;
      }
    } catch {
      // Try the next selector.
    }
  }
  return false;
}

async function dismissCookies(page: Page) {
  await clickIfVisible(page, [
    "#onetrust-accept-btn-handler",
    "button:has-text('Accept all')",
    "button:has-text('Accept All')",
    "button:has-text('Accept cookies')",
    "button:has-text('Allow all')",
    "button:has-text('Allow all cookies')",
    "button:has-text('I agree')",
    "button:has-text('Got it')",
  ]);
}

async function hasForm(page: Page): Promise<boolean> {
  const counts = await page.evaluate(() => {
    const els = Array.from(document.querySelectorAll("input, textarea, select")) as HTMLInputElement[];
    const visible = (el: HTMLElement) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
    let fields = 0;
    let password = 0;
    for (const el of els) {
      const tag = el.tagName.toLowerCase();
      const type = (el.type || "text").toLowerCase();
      if (["hidden", "submit", "button", "reset", "image", "search"].includes(type)) continue;
      if (!visible(el) || el.disabled) continue;
      if (type === "password") password++;
      if (type === "file" || type === "email" || type === "tel" || type === "text" || type === "number" || type === "password" || tag === "textarea" || tag === "select") {
        fields++;
      }
    }
    return { fields, password };
  });
  return counts.password > 0 || counts.fields >= 2;
}

async function firstApplyHref(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const clean = (v: string) => (v || "").replace(/\s+/g, " ").trim();
    const current = new URL(location.href);
    const currentHost = current.hostname.replace(/^www\./, "");
    const listingHost = /(^|\.)(jobicy\.com|remotive\.com|arbeitnow\.com|remoteok\.com)$/i.test(currentHost);
    const signal = /apply|application|original (job|posting|listing)|view original/i;
    const social = /(linkedin|indeed|glassdoor|ziprecruiter|facebook|twitter)\./i;
    const bad = /privacy|terms|cookie|safety|guidance|blog|login|sign in|signin|create account|share/i;
    const candidates: { href: string; score: number; text: string }[] = [];

    const anchors = Array.from(document.querySelectorAll("a[href]")) as HTMLAnchorElement[];
    for (const a of anchors) {
      const visible = !!(a.offsetWidth || a.offsetHeight || a.getClientRects().length);
      if (!visible) continue;
      const href = a.href;
      if (!/^https?:/i.test(href)) continue;
      const text = clean(`${a.innerText} ${a.getAttribute("aria-label") || ""} ${a.getAttribute("title") || ""}`);
      const hrefHost = new URL(href).hostname.replace(/^www\./, "");
      const samePage = href.split("#")[0] === location.href.split("#")[0];
      if (samePage) continue;
      if (social.test(hrefHost) || bad.test(text)) continue;
      if (/job-?copilot/i.test(href) || /job-?copilot/i.test(text)) continue;
      if (/^(company|employer) (site|website)$/i.test(text)) continue;
      if (!signal.test(text) && !/\/apply(\/|$|\?)/i.test(new URL(href).pathname)) continue;
      let score = 0;
      if (/^apply( now| for this (job|position|role))?$/i.test(text)) score += 10;
      if (/apply for this|apply now|start (your )?application|submit application/i.test(text)) score += 8;
      if (/original (job|posting|listing)|view original/i.test(text)) score += 6;
      if (/\/apply(\/|$|\?)/i.test(new URL(href).pathname)) score += 8;
      if (hrefHost !== currentHost) score += listingHost ? 8 : 4;
      if (listingHost && hrefHost === currentHost) score -= 3;
      if (/(^|\.)(jobicy|remotive|remoteok)\.com$/i.test(hrefHost) && hrefHost === currentHost) score -= 6;
      candidates.push({ href, score, text });
    }
    // Prefer real employer/ATS links on job-board pages.
    candidates.sort((a, b) => b.score - a.score);
    return candidates[0]?.href ?? null;
  });
}

async function waitAfterAction(page: Page, ms = 1500) {
  await page.waitForTimeout(ms);
}

async function resolveApplyPage(startPage: Page, job: AgentJob): Promise<ResolveResult> {
  let page = startPage;
  const target = job.applyUrl || job.url;
  if (!/^https?:\/\//i.test(target)) return { page, status: "error", note: "This job has no usable application link." };
  if (isBlockedRequestUrl(target)) {
    return { page, status: "error", note: "This job link points to a private or local network address. The worker blocked it for safety." };
  }

  try {
    await page.goto(target, { waitUntil: "domcontentloaded", timeout: 35_000 });
  } catch (error) {
    return { page, status: "error", note: `Could not open the job page: ${error instanceof Error ? error.message : "unknown error"}` };
  }
  await waitAfterAction(page);
  await dismissCookies(page);

  for (let hop = 0; hop < 4; hop++) {
    if (await humanCheck(page)) return { page, status: "human_check" };
    const host = new URL(page.url()).hostname.replace(/^www\./, "");

    if (/(^|\.)jobicy\.com$/i.test(host) && !process.env.JOBICY_API_KEY) {
      return {
        page,
        status: "listing_gate",
        note: "Jobicy asks for a human check before it opens the employer page. Open this job, click Apply Now, or add a Jobicy API key for direct employer links.",
      };
    }

    if (await hasForm(page)) return { page, status: "ok" };

    // Many job boards open the employer's application page from a JavaScript
    // button in a new tab. Try that button before following plain links, since
    // board pages also link to the company home page and to partner ads.
    const button = page
      .getByRole("button", {
        name: /^(apply( now| for (this )?(job|position|role))?|start (your )?application|apply online|continue to application)$/i,
      })
      .first();
    if ((await button.count()) && (await button.isVisible().catch(() => false))) {
      const before = page.url();
      const popupPromise = page.waitForEvent("popup", { timeout: 8000 }).catch(() => null);
      const navPromise = page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 8000 }).catch(() => null);
      await button.click({ timeout: 5000 }).catch(() => undefined);
      const popup = await popupPromise;
      if (popup) {
        page = popup;
        await page.waitForLoadState("domcontentloaded").catch(() => undefined);
        await waitAfterAction(page, 1800);
        await dismissCookies(page);
        continue;
      }
      await navPromise;
      await waitAfterAction(page, 1800);
      await dismissCookies(page);
      if ((await humanCheck(page)) || (await hasForm(page)) || page.url() !== before) continue;
    }

    const href = await firstApplyHref(page);
    if (href) {
      if (isBlockedRequestUrl(href)) {
        return { page, status: "error", note: "The application link points to a private or local network address. The worker blocked it for safety." };
      }
      try {
        await page.goto(href, { waitUntil: "domcontentloaded", timeout: 35_000 });
      } catch {
        return { page, status: "error", note: `Could not follow the application link: ${href.slice(0, 120)}` };
      }
      await waitAfterAction(page, 2000);
      await dismissCookies(page);
      continue;
    }
    break;
  }

  if (await humanCheck(page)) return { page, status: "human_check" };
  if (await hasForm(page)) return { page, status: "ok" };
  return {
    page,
    status: "no_form",
    note: `No application form was found at ${page.url().slice(0, 180)}. The employer may use a different application system.`,
  };
}

async function fillLogin(page: Page, email: string, password: string) {
  const emailLoc = page
    .locator('input[type="email"]:visible, input[autocomplete="email"]:visible, input[name*="email" i]:visible, input[id*="email" i]:visible')
    .first();
  const passLoc = page.locator('input[type="password"]:visible').first();
  if ((await emailLoc.count()) && (await emailLoc.isVisible().catch(() => false))) {
    const current = await emailLoc.inputValue().catch(() => "");
    if (!current) await emailLoc.fill(email);
  }
  if (await passLoc.count()) {
    await passLoc.fill(password);
  }
}

async function clickAccountSubmit(page: Page, mode: "signin" | "signup") {
  const pattern =
    mode === "signin"
      ? /^(sign in|log in|login|continue|next|submit)$/i
      : /^(create (an )?account|sign up|register|create profile|continue|next|submit|apply)$/i;
  const buttons = page.locator('button:visible, input[type="submit"]:visible');
  const count = await buttons.count();
  for (let i = 0; i < count; i++) {
    const b = buttons.nth(i);
    const label = ((await b.innerText().catch(() => "")) || (await b.getAttribute("value").catch(() => "")) || "").replace(/\s+/g, " ").trim();
    if (!pattern.test(label)) continue;
    if (/google|linkedin|indeed|facebook|apple|microsoft|sso|forgot|back|cancel/i.test(label)) continue;
    if (await b.isEnabled().catch(() => false)) {
      await b.click({ timeout: 5000 }).catch(() => undefined);
      return true;
    }
  }
  return false;
}

async function clickCreateAccountLink(page: Page): Promise<boolean> {
  const links = page.locator('a:visible, button:visible');
  const count = await links.count();
  for (let i = 0; i < count; i++) {
    const el = links.nth(i);
    const text = ((await el.innerText().catch(() => "")) || "").replace(/\s+/g, " ").trim();
    if (!/^(create (an )?account|sign up|register|new (candidate|user)|don'?t have an account)/i.test(text)) continue;
    await el.click({ timeout: 4000 }).catch(() => undefined);
    await waitAfterAction(page, 1800);
    return true;
  }
  return false;
}

async function fillNameEmailPhone(page: Page, profile: AgentProfile) {
  const parts = profile.fullName.trim().split(/\s+/).filter(Boolean);
  const first = parts[0] || "";
  const last = parts.length > 1 ? parts.slice(1).join(" ") : "";
  const inputs = page.locator('input:visible');
  const count = await inputs.count();
  for (let i = 0; i < count; i++) {
    const input = inputs.nth(i);
    const type = (await input.getAttribute("type"))?.toLowerCase() || "text";
    if (!["text", "email", "tel"].includes(type)) continue;
    const pieces: string[] = [];
    for (const attr of ["name", "id", "placeholder", "autocomplete", "aria-label"]) {
      const v = await input.getAttribute(attr);
      if (v) pieces.push(v);
    }
    const label = await input.evaluate((el) => (el as HTMLInputElement).labels?.[0]?.innerText || "").catch(() => "");
    if (label) pieces.push(label);
    const hay = pieces.join(" ").toLowerCase();
    const value = await input.inputValue().catch(() => "");
    if (value) continue;
    if (/first|given|fname/.test(hay)) await input.fill(first).catch(() => undefined);
    else if (/last|surname|family|lname/.test(hay)) await input.fill(last).catch(() => undefined);
    else if (/email|e-mail/.test(hay)) await input.fill(profile.email).catch(() => undefined);
    else if (/phone|mobile|tel/.test(hay)) await input.fill(profile.phone).catch(() => undefined);
    else if (toHaveName(hay)) await input.fill(profile.fullName).catch(() => undefined);
  }
}

function toHaveName(hay: string): boolean {
  return /\bname\b/.test(hay) && !/first|last|middle|company|employer|organi[sz]ation|user|school|university|reference|emergency|user.?name/.test(hay);
}

async function handleAccount(
  page: Page,
  profile: AgentProfile,
  userId: string,
  job: AgentJob,
): Promise<{ page: Page; done: boolean; needsAction?: string; message?: string }> {
  const passCount = await page.locator('input[type="password"]:visible').count();
  if (!passCount) return { page, done: true };

  let host = new URL(page.url()).hostname.replace(/^www\./, "");
  const existing = await getCredential(userId, host).catch(() => null);

  if (existing) {
    await fillLogin(page, existing.email, existing.password);
    const clicked = await clickAccountSubmit(page, "signin");
    if (!clicked) {
      return { page, done: false, needsAction: `Sign-in form at ${host} has no usable sign-in button. Open it yourself, or reset this job.` };
    }
    await waitAfterAction(page, 2500);
    if (await humanCheck(page)) {
      return { page, done: false, needsAction: `The sign-in for ${host} needs a human check (CAPTCHA). Complete it in a browser, then reset this job.` };
    }
    if (await emailVerificationGate(page)) {
      return { page, done: false, needsAction: `The site sent a sign-in verification step for ${host}. Complete it in a browser, then reset this job.` };
    }
    const stillPass = await page.locator('input[type="password"]:visible').count();
    if (stillPass) {
      const text = await bodyText(page);
      const err = /invalid|incorrect|wrong password|try again|not recognised|not recognized/i.test(text)
        ? "The site rejected the saved login."
        : "The sign-in did not complete.";
      return { page, done: false, needsAction: `Could not sign in to ${host}. ${err} Update the saved login in Credentials, then reset this job.` };
    }
    return { page, done: true };
  }

  if (!profile.autoCreateAccounts) {
    return {
      page,
      done: false,
      needsAction: `This job needs an account on ${host}. Add that site login in Credentials, or turn on account creation, then reset this job.`,
    };
  }

  // No saved login: try to reach a sign-up form.
  if ((await clickCreateAccountLink(page)) === false) {
    // Maybe the page already shows a combined email/password sign-up form.
  }
  // The sign-up form may live on another host, such as an identity provider.
  host = new URL(page.url()).hostname.replace(/^www\./, "");
  const signupPassCount = await page.locator('input[type="password"]:visible').count();
  if (!signupPassCount) {
    return { page, done: false, needsAction: `Could not find a sign-up form on ${host}. Create your account there yourself, save the login in Credentials, then reset this job.` };
  }

  const text = (await bodyText(page)).toLowerCase();
  const looksLikeSignup =
    /create (an )?account|sign up|register|new (candidate|user)|join now|start your application|first time/i.test(text) ||
    (await page.locator('input[type="password"]:visible').count()) >= 2;
  const hasEmail = await page
    .locator('input[type="email"]:visible, input[name*="email" i]:visible, input[id*="email" i]:visible')
    .count();
  if (!hasEmail) {
    return { page, done: false, needsAction: `Could not find a sign-up form on ${host} with an email field. Create the account yourself, save the login in Credentials, then reset this job.` };
  }
  if (!looksLikeSignup) {
    return { page, done: false, needsAction: `The page asks you to sign in to ${host}, but no sign-up form is shown. Create the account yourself, save the login in Credentials, then reset this job.` };
  }

  const password = generateStrongPassword(20);
  // Save the generated login before the account exists. If storage fails, the
  // worker must not create an account with a password nobody can recover.
  try {
    await saveCredential(userId, { site: host, email: profile.email, password });
  } catch (error) {
    return {
      page,
      done: false,
      needsAction: `Could not save the generated login before creating an account on ${host}. Fix credential storage (for example CREDENTIALS_ENCRYPTION_KEY), then reset this job. ${
        error instanceof Error ? error.message.slice(0, 160) : ""
      }`.trim(),
    };
  }
  await fillNameEmailPhone(page, profile);
  const emails = page.locator('input[type="email"]:visible, input[name*="email" i]:visible, input[id*="email" i]:visible');
  const emailCount = await emails.count();
  for (let i = 0; i < emailCount; i++) {
    if (!(await emails.nth(i).inputValue().catch(() => ""))) await emails.nth(i).fill(profile.email).catch(() => undefined);
  }
  const passwords = page.locator('input[type="password"]:visible');
  const pCount = await passwords.count();
  for (let i = 0; i < pCount; i++) await passwords.nth(i).fill(password).catch(() => undefined);

  // Accept account terms / privacy consent, but never marketing or demographic boxes.
  const boxes = page.locator('input[type="checkbox"]:visible');
  const bCount = await boxes.count();
  for (let i = 0; i < bCount; i++) {
    const box = boxes.nth(i);
    if (await box.isChecked().catch(() => false)) continue;
    const hay = await box.evaluate((el) => {
      const input = el as HTMLInputElement;
      const labels = input.labels ? Array.from(input.labels).map((l) => l.innerText || "").join(" ") : "";
      const parent = input.closest("label")?.innerText || "";
      return `${labels} ${parent} ${input.getAttribute("aria-label") || ""} ${input.name || ""}`.toLowerCase();
    });
    if (/marketing|newsletter|sms|text message|optional|demographic|gender|race|veteran|disability|ethnic|future opportunit|talent (pool|community|network)|keep me informed|contact me|job alerts|career opportunities/.test(hay)) continue;
    if (/terms|privacy|consent|acknowledge|certify|agree|data protection|store my|confirm/.test(hay)) {
      await box.check().catch(() => undefined);
    }
  }

  const clicked = await clickAccountSubmit(page, "signup");
  if (!clicked) {
    await deleteCredential(userId, host).catch(() => undefined);
    return { page, done: false, needsAction: `Could not find the Create account button on ${host}. Create the account yourself, save the login in Credentials, then reset this job.` };
  }
  await waitAfterAction(page, 3000);

  if (await humanCheck(page)) {
    return {
      page,
      done: false,
      needsAction: `Account creation on ${host} needs a human check (CAPTCHA). The generated login is saved in Credentials; reveal it and finish the account yourself, then reset this job.`,
    };
  }
  if (await emailVerificationGate(page)) {
    return {
      page,
      done: false,
      needsAction: `Account created on ${host}. Open the verification email, then reveal the saved login in Credentials. The generated login was saved. Reset this job after verification.`,
    };
  }
  const stillPass = await page.locator('input[type="password"]:visible').count();
  if (stillPass) {
    const pageText = await bodyText(page);
    if (/already (exists|registered)/i.test(pageText)) {
      await deleteCredential(userId, host).catch(() => undefined);
      return {
        page,
        done: false,
        needsAction: `An account already exists on ${host}. Sign in or reset its password, save the correct login in Credentials, then reset this job.`,
      };
    }
    const err = /invalid|required|error|must be|does not match|too short|too long/i.test(pageText)
      ? pageText.slice(0, 240)
      : "The sign-up form did not complete.";
    return {
      page,
      done: false,
      needsAction: `Could not confirm the account on ${host}. ${err} The generated login is saved in Credentials in case the account was created. Check the site, then reset this job.`,
    };
  }

  void job;
  return {
    page,
    done: true,
    message: `Created an account on ${host}. The generated password is saved in Credentials.`,
  };
}

function answerForQuestion(question: string, profile: AgentProfile): string {
  const q = question.toLowerCase();
  if (/sponsor/.test(q)) return profile.needsSponsorship === "yes" ? "yes" : profile.needsSponsorship === "no" ? "no" : "";
  if (/authori[sz]ed|eligible to work|right to work|work permit/.test(q)) {
    return profile.workAuthorization === "yes" ? "yes" : profile.workAuthorization === "no" ? "no" : "";
  }
  if (/relocat|willing to move/.test(q)) return profile.willingToRelocate === "yes" ? "yes" : profile.willingToRelocate === "no" ? "no" : "";
  return "";
}

function pickOption(options: { value: string; label: string }[], candidates: string[]): string | null {
  for (const cand of candidates) {
    const c = cand.toLowerCase().trim();
    if (!c) continue;
    const exact = options.find((o) => o.label.toLowerCase().trim() === c || o.value.toLowerCase().trim() === c);
    if (exact) return exact.value;
    const partial = options.find((o) => o.label.toLowerCase().includes(c) || o.value.toLowerCase().includes(c));
    if (partial) return partial.value;
  }
  return null;
}

function answerValueFromText(hay: string, profile: AgentProfile, job: AgentJob): string | null {
  const first = profile.fullName.trim().split(/\s+/)[0] || "";
  const last = profile.fullName.trim().split(/\s+/).slice(1).join(" ");

  if (/country code|dial(ling)? code/.test(hay) && !/country\b(?! code)/.test(hay)) {
    const m = profile.phone.match(/^\+\d{1,3}/);
    return m ? m[0] : null;
  }
  if (/first.?name|given.?name|\bfname\b/.test(hay)) return first || null;
  if (/last.?name|surname|family.?name|\blname\b/.test(hay)) return last || null;
  if (/e-?mail/.test(hay)) return profile.email;
  if (/phone|mobile|telephone|\btel\b/.test(hay) && !/type|extension|ext\b/.test(hay)) return profile.phone;

  if (/expected.*(salary|compensation|pay)|desired.*(salary|compensation|pay)|salary expectation|compensation expectation/.test(hay)) {
    return profile.salaryExpectation || null;
  }
  if (/available|availability|start date|notice period|when can you start/.test(hay)) return profile.availability || null;
  if (/cover.?letter|why (do you want|are you interested|this role)|motivation for (applying|this)/.test(hay)) {
    return buildCoverLetter(profile, job);
  }
  if (/sponsor/.test(hay)) {
    return profile.needsSponsorship === "yes" ? "Yes" : profile.needsSponsorship === "no" ? "No" : null;
  }
  if (/authori[sz]ed|eligible to work|right to work|work permit/.test(hay)) {
    return profile.workAuthorization === "yes" ? "Yes" : profile.workAuthorization === "no" ? "No" : null;
  }
  if (/relocat|willing to move/.test(hay)) {
    return profile.willingToRelocate === "yes" ? "Yes" : profile.willingToRelocate === "no" ? "No" : null;
  }
  if (/summary|about you|tell us about yourself|brief bio|personal statement/.test(hay)) return profile.summary || null;
  if (/years.*experience|experience.*years|year of experience/.test(hay)) return String(profile.yearsExperience);
  if (/skills\b/.test(hay) && !/skill assessment/.test(hay)) return profile.skills.join(", ");
  if (/headline|current (job )?title|current role/.test(hay)) return profile.headline || null;
  if (/university|college|school|degree|qualification|education/.test(hay) && !/how did you hear/.test(hay)) {
    return profile.education || null;
  }
  if (/city|town|current location|\blocation\b/.test(hay) && !/country|state|province|zip|postal|address|relocat|willing/.test(hay)) {
    return profile.location || null;
  }
  if (/country\b/.test(hay) && !/country code|dial/.test(hay)) return profile.country || null;
  if (/\bname\b/.test(hay) && !/first|last|middle|company|employer|organi[sz]ation|school|university|user.?name|referrer|reference|emergency/.test(hay)) {
    return profile.fullName || null;
  }
  return null;
}

async function uploadResume(page: Page, resumePath: string | null): Promise<void> {
  if (!resumePath) return;
  const inputs = page.locator('input[type="file"]');
  const count = await inputs.count();
  if (!count) return;
  let chosen = -1;
  for (let i = 0; i < count; i++) {
    const el = inputs.nth(i);
    const hay = `${(await el.getAttribute("name")) || ""} ${(await el.getAttribute("id")) || ""} ${(await el.getAttribute("accept")) || ""}`.toLowerCase();
    if (/resume|cv|curriculum/.test(hay)) {
      chosen = i;
      break;
    }
  }
  if (chosen < 0) chosen = 0;
  try {
    await inputs.nth(chosen).setInputFiles(resumePath, { timeout: 8000 });
    await page.waitForTimeout(1800);
  } catch {
    // The form may use a custom upload control. Validation will catch a missing file.
  }
}

async function scanFields(page: Page): Promise<FieldInfo[]> {
  return page.evaluate(() => {
    const clean = (v: string) => (v || "").replace(/\s+/g, " ").trim();
    const visible = (el: HTMLElement) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length) && getComputedStyle(el).visibility !== "hidden";
    const textOf = (el: Element) => clean((el as HTMLElement).innerText || el.textContent || "");
    const els = Array.from(document.querySelectorAll("input, textarea, select")) as HTMLInputElement[];
    let idx = 0;
    const out: any[] = [];
    for (const el of els) {
      const tag = el.tagName.toLowerCase();
      const type = (el.getAttribute("type") || (tag === "input" ? "text" : tag)).toLowerCase();
      if (["hidden", "submit", "button", "reset", "image", "search", "file"].includes(type)) continue;
      if (!visible(el) || el.disabled) continue;
      const labels = el.labels ? Array.from(el.labels).map(textOf) : [];
      const parentLabel = el.closest("label") ? textOf(el.closest("label") as Element) : "";
      const aria = el.getAttribute("aria-label") || "";
      const labelledBy = (el.getAttribute("aria-labelledby") || "")
        .split(/\s+/)
        .map((id) => {
          const e = document.getElementById(id);
          return e ? textOf(e) : "";
        })
        .join(" ");
      let label = clean([...labels, parentLabel, aria, labelledBy].filter(Boolean).join(" ")).slice(0, 320);
      let question = "";
      if (type === "radio") {
        const fs = el.closest("fieldset");
        const lg = fs?.querySelector("legend");
        const rg = el.closest('[role="radiogroup"]');
        question = clean(lg ? textOf(lg) : "") || clean(rg?.getAttribute("aria-label") || "");
        if (!question) {
          const group = el.closest('[class*="question"], [data-qa*="question"], [data-testid*="question"], [class*="field"]');
          if (group) question = textOf(group).slice(0, 300);
        }
      }
      if (!label) label = question;
      if (!label) {
        const container = el.closest('fieldset, [class*="field"], [class*="question"], [data-testid*="field"], li');
        if (container) label = textOf(container).slice(0, 320);
      }
      const name = el.getAttribute("name") || "";
      const id = el.getAttribute("id") || "";
      const placeholder = el.getAttribute("placeholder") || "";
      const autocomplete = el.getAttribute("autocomplete") || "";
      const hay = clean(
        type === "radio" ? `${question} ${label}` : `${label} ${aria} ${labelledBy} ${placeholder} ${name} ${id} ${autocomplete}`,
      ).toLowerCase();
      const my = idx++;
      el.setAttribute("data-ap-field", String(my));
      const options =
        tag === "select"
          ? Array.from((el as unknown as HTMLSelectElement).options).map((o) => ({ value: o.value, label: textOf(o) }))
          : [];
      out.push({
        idx: my,
        tag,
        type,
        label,
        question,
        hay,
        name,
        required: Boolean(el.required) || el.getAttribute("aria-required") === "true",
        checked: Boolean(el.checked),
        value: el.value || "",
        options,
      });
    }
    return out;
  });
}

async function fillApplicationForm(
  page: Page,
  profile: AgentProfile,
  job: AgentJob,
  resumePath: string | null,
): Promise<{ problem?: string }> {
  await uploadResume(page, resumePath);
  const fields = await scanFields(page);
  const handledRadio = new Set<string>();

  for (const f of fields) {
    const loc = page.locator(`[data-ap-field="${f.idx}"]`).first();
    if (!(await loc.count())) continue;

    if (f.type === "radio") {
      const groupKey = f.name || f.question;
      if (handledRadio.has(groupKey)) continue;
      handledRadio.add(groupKey);
      const answer = answerForQuestion(`${f.question} ${f.hay}`, profile);
      if (!answer) continue;
      const group = fields.filter((x) => x.type === "radio" && (x.name || x.question) === groupKey);
      const want = group.find((x) => (answer === "yes" ? /^yes\b|^y$/i.test(x.label.trim()) : /^no\b|^n$/i.test(x.label.trim())));
      if (want && !want.checked) await page.locator(`[data-ap-field="${want.idx}"]`).first().check({ timeout: 3000 }).catch(() => undefined);
      continue;
    }

    if (f.type === "checkbox") {
      if (f.checked) continue;
      if (/marketing|newsletter|sms|text message|optional|demographic|gender|race|veteran|disability|ethnic|communit|future opportunit|talent (pool|community|network)|keep me informed|contact me|job alerts|career opportunities/.test(f.hay)) continue;
      if (/terms|privacy|consent|acknowledge|certify|agree|data protection|store my|confirm|accurate|truthful/.test(f.hay)) {
        await loc.check({ timeout: 3000 }).catch(() => undefined);
      }
      continue;
    }

    if (f.tag === "select") {
      if (f.value && !/^(select|choose|please|--)/i.test(f.options.find((o) => o.value === f.value)?.label || "")) continue;
      let pick: string | null = null;
      if (/country code|dial(ling)? code/.test(f.hay) && !/country\b(?! code)/.test(f.hay)) {
        const prefix = profile.phone.match(/^\+\d{1,3}/)?.[0] || "";
        pick = pickOption(f.options, [profile.country, prefix, prefix.replace("+", "")]);
      } else if (/country\b/.test(f.hay) && !/country code|dial/.test(f.hay)) {
        pick = pickOption(f.options, [profile.country]);
      } else if (/sponsor/.test(f.hay)) {
        const a = profile.needsSponsorship === "yes" ? "yes" : profile.needsSponsorship === "no" ? "no" : "";
        if (a) pick = pickOption(f.options, [a]);
      } else if (/authori[sz]ed|eligible to work|right to work|work permit/.test(f.hay)) {
        const a = profile.workAuthorization === "yes" ? "yes" : profile.workAuthorization === "no" ? "no" : "";
        if (a) pick = pickOption(f.options, [a]);
      } else if (/relocat|willing to move/.test(f.hay)) {
        const a = profile.willingToRelocate === "yes" ? "yes" : profile.willingToRelocate === "no" ? "no" : "";
        if (a) pick = pickOption(f.options, [a]);
      }
      if (pick !== null) await loc.selectOption(pick).catch(() => undefined);
      continue;
    }

    if (f.tag === "textarea" || f.type === "text" || f.type === "email" || f.type === "tel" || f.type === "number") {
      if (f.value && f.type !== "email") continue;
      // Do not overwrite prefilled values from résumé parsing, except an empty email.
      if (f.value.trim() && f.type === "email") continue;
      const value = answerValueFromText(f.hay, profile, job);
      if (value === null || value === "" || value === undefined) continue;
      if (f.type === "number" && !/^\d+(\.\d+)?$/.test(value)) continue;
      await loc.fill(String(value), { timeout: 4000 }).catch(() => undefined);
    }
  }

  // Any remaining native validation errors are safer to stop on than to guess.
  const invalid = await page.evaluate(() => {
    const clean = (v: string) => (v || "").replace(/\s+/g, " ").trim();
    const visible = (el: HTMLElement) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
    const els = Array.from(document.querySelectorAll("input, textarea, select")) as HTMLInputElement[];
    const out: string[] = [];
    for (const el of els) {
      const type = (el.getAttribute("type") || "").toLowerCase();
      if (["hidden", "submit", "button", "reset", "image"].includes(type)) continue;
      if (!visible(el) || el.disabled) continue;
      if (!el.matches(":invalid")) continue;
      const label =
        (el.labels && el.labels.length ? clean(Array.from(el.labels).map((l) => l.innerText || "").join(" ")) : "") ||
        el.getAttribute("aria-label") ||
        el.getAttribute("placeholder") ||
        el.getAttribute("name") ||
        el.id ||
        el.tagName.toLowerCase();
      if (type === "file") {
        out.push("Résumé / CV file");
      } else {
        out.push(label.slice(0, 80));
      }
    }
    return [...new Set(out)];
  });
  if (invalid.length) {
    return { problem: `These required fields still need you: ${invalid.slice(0, 6).join("; ")}.` };
  }
  return {};
}

async function submitApplication(page: Page): Promise<{ applied: boolean; problem?: string }> {
  const clicked = await page.evaluate(() => {
    const clean = (v: string) => (v || "").replace(/\s+/g, " ").trim();
    const visible = (el: HTMLElement) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
    const good = /submit (your )?application|submit application|send application|submit now|complete application|finish application|^submit$/i;
    const bad = /save|draft|back|previous|next|continue|sign in|log in|login|create account|google|linkedin|indeed|facebook|apple|cancel|withdraw/i;
    const candidates: { el: HTMLElement; text: string; score: number }[] = [];
    document.querySelectorAll("button, input[type=submit]").forEach((node) => {
      const el = node as HTMLElement;
      const input = el as HTMLInputElement;
      const text = clean(el.innerText || input.value || el.getAttribute("aria-label") || "");
      if (!visible(el) || (el as HTMLButtonElement).disabled) return;
      if (bad.test(text)) return;
      let score = 0;
      if (good.test(text)) score += 10;
      else if (/^apply$/i.test(text) || /apply now/i.test(text)) score += 4;
      else return;
      if ((input.type || "").toLowerCase() === "submit") score += 2;
      candidates.push({ el, text, score });
    });
    candidates.sort((a, b) => b.score - a.score);
    if (!candidates.length) return null;
    candidates[0].el.setAttribute("data-ap-submit", "1");
    return candidates[0].text;
  });
  if (!clicked) return { applied: false, problem: "Could not find a submit button on the application form." };

  const before = page.url();
  await page.locator('[data-ap-submit="1"]').first().click({ timeout: 8000 }).catch(() => undefined);

  for (let i = 0; i < 8; i++) {
    await page.waitForTimeout(1800);
    if (await humanCheck(page)) return { applied: false, problem: "The site added a human check (CAPTCHA) at submit. Finish it in a browser, then submit." };
    const text = await bodyText(page);
    if (/application (submitted|received|complete)|thank you for applying|thanks for applying|we have received your application|successfully submitted|your application has been sent|application has been submitted|we.{0,3}ve received your application/i.test(text)) {
      return { applied: true };
    }
    const errs = await page.evaluate(() => {
      const clean = (v: string) => (v || "").replace(/\s+/g, " ").trim();
      const nodes = Array.from(document.querySelectorAll('[role="alert"], .error, .errors, [class*="error"], [aria-invalid="true"]'));
      return nodes
        .map((n) => clean((n as HTMLElement).innerText || ""))
        .filter((t) => t.length > 2)
        .slice(0, 4);
    });
    if (errs.length && i >= 2) {
      return { applied: false, problem: `The form needs attention: ${errs.join("; ").slice(0, 320)}` };
    }
    if (i === 3 && page.url() !== before) {
      // New page after submit: give it a little longer for the confirmation text.
      continue;
    }
  }
  return {
    applied: false,
    problem: "No confirmation appeared after submit. The site may be slow or may need a human step. Open the job and check before you apply again.",
  };
}

export async function applyToJob(
  context: BrowserContext,
  job: AgentJob,
  profile: AgentProfile,
  userId: string,
): Promise<ApplyOutcome> {
  const resume = await materializeResume(userId, profile);
  if (profile.resumeStoragePath && !resume) {
    return { status: "needs_action", note: "Your saved résumé file could not be loaded on this worker. Upload it again." };
  }
  const resumePath = resume?.path ?? null;
  let page = await context.newPage();
  page.setDefaultTimeout(15_000);
  page.setDefaultNavigationTimeout(35_000);

  try {
    let resolved = await resolveApplyPage(page, job);
    page = resolved.page;

    if (resolved.status === "human_check") {
      await shot(page, job.id);
      return { status: "needs_action", note: "The site needs a human check (CAPTCHA). Open the job, finish the check yourself, then queue it again." };
    }
    if (resolved.status === "listing_gate") {
      return { status: "needs_action", note: resolved.note ?? "The job board asks for a human check before the employer page." };
    }
    if (resolved.status === "error") {
      await shot(page, job.id);
      return { status: "failed", note: resolved.note ?? "Could not open the application page." };
    }
    if (resolved.status !== "ok") {
      await shot(page, job.id);
      return { status: "needs_action", note: resolved.note ?? "No application form was found." };
    }

    const account = await handleAccount(page, profile, userId, job);
    page = account.page;
    if (account.needsAction) {
      await shot(page, job.id);
      return { status: "needs_action", note: account.message ? `${account.message} ${account.needsAction}` : account.needsAction };
    }
    if (await humanCheck(page)) {
      await shot(page, job.id);
      return { status: "needs_action", note: "The site needs a human check (CAPTCHA) after sign-in." };
    }
    if (!(await hasForm(page))) {
      resolved = await resolveApplyPage(page, job);
      page = resolved.page;
      if (resolved.status !== "ok") {
        await shot(page, job.id);
        return {
          status: resolved.status === "error" ? "failed" : "needs_action",
          note: resolved.note ?? "Could not reach the application form after sign-in.",
        };
      }
      const secondAccount = await handleAccount(page, profile, userId, job);
      page = secondAccount.page;
      if (secondAccount.needsAction) {
        await shot(page, job.id);
        return { status: "needs_action", note: secondAccount.needsAction };
      }
    }

    const filled = await fillApplicationForm(page, profile, job, resumePath);
    if (filled.problem) {
      await shot(page, job.id);
      return { status: "needs_action", note: filled.problem };
    }
    if (await humanCheck(page)) {
      await shot(page, job.id);
      return { status: "needs_action", note: "The site added a human check (CAPTCHA) before submit." };
    }
    if (!profile.autoSubmit) {
      await shot(page, job.id);
      return { status: "needs_action", note: "The form was filled, but auto-submit is off. Open the job and submit it yourself." };
    }

    const submitted = await submitApplication(page);
    if (submitted.applied) {
      const prefix = account.message ? `${account.message} ` : "";
      return { status: "applied", note: `${prefix}Application submitted. Confirmation seen on ${new URL(page.url()).hostname}.`, appliedAt: new Date().toISOString() };
    }
    await shot(page, job.id);
    return { status: "needs_action", note: submitted.problem ?? "The application did not reach a confirmation page." };
  } catch (error) {
    await shot(page, job.id);
    return { status: "failed", note: `Browser error: ${error instanceof Error ? error.message.slice(0, 300) : "unknown error"}` };
  } finally {
    await page.close().catch(() => undefined);
  }
}
