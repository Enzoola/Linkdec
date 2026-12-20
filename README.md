# ApplyPilot

ApplyPilot is a job-search agent. It finds jobs, vacancies and graduate trainee programmes from public job feeds, ranks them for your profile, and runs a browser worker that applies through employer forms using your details and credentials. It can also create an account when a site requires one, if you turn that option on.

The website manages your profile, résumé, saved logins, matches, queue and history. A separate worker runs a real Chromium browser to fill and submit forms. It does not bypass CAPTCHAs, guess sensitive answers or submit when required fields are missing.

> Automated applications can break some job-board or employer rules. The worker stops when a site blocks it. Check each site's terms, and submit blocked applications yourself.

## Access and modes

- **Cloud mode (public site):** needs all three Supabase settings. `/agent` and every `/api/agent/*` route require a Supabase login. Saved logins stay private to the signed-in user.
- **Local mode (single computer):** opens only on `localhost` / `127.0.0.1`, and needs a local access key. A public hostname or forwarded public host gets an **Agent locked** page, and all agent APIs return `401`.
- **No open local fallback:** if Supabase is missing on a public address, the agent stays locked.

## What is in this repo

| Piece | Where |
|---|---|
| Landing page and agent dashboard (`/agent`) | `app/page.tsx`, `app/agent/` |
| Local unlock page and API | `app/agent/AgentLock.tsx`, `app/api/agent/local-unlock/route.ts` |
| Local-lock logic | `lib/agent/local-access.ts` |
| Agent APIs (profile, résumé, logins, search, queue, retry) | `app/api/agent/` |
| Job feeds and match scoring | `lib/agent/job-feeds.ts`, `lib/agent/match.ts` |
| Stuck-job rules | `lib/agent/jobs.ts` |
| Storage layer (local folder or Supabase) | `lib/agent/store.ts` |
| Password encryption | `lib/agent/crypto.ts` |
| Browser worker | `worker/apply.ts`, `worker/browser.ts`, `worker/build.mjs` |
| Database tables, RLS and private résumé bucket | `supabase/schema.sql` |
| Original Linkdeck editor and public pages | `app/dashboard/`, `app/[username]/` (kept working) |

## Quick start: local mode

Local mode needs no Supabase account. Your data is saved in `.data/` on the machine that runs the app and the worker. Keep that folder private: it holds your profile, résumé and encrypted logins.

```bash
npm install
npx playwright install chromium
# On Linux, if Chromium reports missing system libraries:
npx playwright install-deps chromium

npm run dev -- --hostname 127.0.0.1 --port 3000
```

Open `http://localhost:3000/agent`:

1. The first visit creates a local access key at `.data/local-access.key`. Read it on that computer:
   ```bash
   cat .data/local-access.key
   ```
   Enter it on the lock page. You can also set your own key of at least 16 characters as `AGENT_LOCAL_KEY`.
2. Complete the Profile tab. You can press **Fill with sample data** to try it quickly, then edit it.
3. Upload a résumé. Most employer forms require one.
4. Press **Run first search** on the Matches tab.
5. Queue a job, or open the Applications tab and turn on **Apply automatically to good matches**.

Start the worker in another terminal, with the same `AGENT_DATA_DIR` (default `.data`):

```bash
npm run worker
```

`npm run worker` builds the worker and keeps it running. It checks for work every two minutes by default. `npm run worker:once` does one pass and exits. The worker does not need the browser unlock key; it reads the data folder directly. Run **one worker per user**.

Local mode is refused on public addresses. Do not bind it to `0.0.0.0` on an untrusted network. For a public deployment, use cloud mode.

Important: auto-apply is off by default. The worker applies to:

- jobs you queued by hand, and
- matched jobs at or above your minimum score, when auto-apply is on.

The default limits are 3 applications per worker pass and 20 per day per user. Change them with the environment variables below.

Local mode is one shared profile (`local`). The local access key protects the website and APIs, but anyone with that key can open that profile. Do not share the key.

## Quick start: cloud mode (Supabase + login)

1. Create a Supabase project.
2. Open **SQL Editor**, paste the whole of `supabase/schema.sql`, and run it. This adds the agent tables, row-level security and a private storage bucket named `agent-resumes`. If the bucket insert is blocked, create that private bucket by hand.
   - Existing Linkdeck project (the base tables already exist)? Do not re-run the whole file. Run only the part from `-- ================================================================ ApplyPilot` to the end.
   - Already ran the schema before crash recovery was added? Run this one line too:
     ```sql
     alter table public.agent_jobs add column if not exists applying_at timestamptz;
     ```
3. Open **Project Settings → API** and copy the project URL, the anon/publishable key and the service-role key.
4. Copy `.env.example` to `.env.local` and fill in:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `CREDENTIALS_ENCRYPTION_KEY` — generate with `openssl rand -base64 32`
5. In Supabase **Authentication → URL Configuration**, set the Site URL and add `/auth/callback` to the Redirect URLs (for example `https://your-site.example.com/auth/callback` and `http://localhost:3000/auth/callback`). The default sign-in page sends a magic link. On a changing preview host, add `https://*.your-preview-domain/**`.
6. Run the website and the worker with the same environment variables. Restart the website after you change a `NEXT_PUBLIC_*` value, because Next.js reads it at start.
   - If you run commands in Freebuff, save the four values as project secrets instead of a file. They reach new commands only, so restart the dev server after you save them.

```bash
npm run build
npm run start
# In another terminal, on the worker host:
npm run worker
```

Vercel can host the website, but not the long-running browser worker. Run the worker on a laptop, VPS or always-on worker host. It must have Chromium, access to the same Supabase project, and the same `CREDENTIALS_ENCRYPTION_KEY` so it can read saved logins.

In cloud mode, `/agent` requires sign-in. API routes check the signed-in user before using the service-role key. The browser never receives the service-role key. All agent tables have row-level security enabled and no client grants.

## How the agent works

### 1. It searches public feeds

The search calls four keyless feeds in parallel:

- **Jobicy** — remote jobs, last 7 days
- **Arbeitnow** — mostly Europe and remote roles
- **Remotive** — remote jobs, 24-hour delay
- **Remote OK** — remote jobs

It removes duplicate company/title pairs and keeps the most direct source. Each listing keeps a link back to its source. Feeds have different refresh limits, so the agent reuses recent results instead of calling them on every search. If a feed request fails, the agent releases that feed's cache slot so the next search can retry; one failure does not block the feed for hours.

Optional: `JOBICY_API_KEY` makes Jobicy return direct employer application links when a wallet balance is available. Without a key, Jobicy listing pages show a Cloudflare human check, so the worker marks those jobs **Needs you**.

### 2. It ranks matches

Each listing gets a 0–100 score from:

- desired job titles and title words,
- skills found in the title, tags or description,
- graduate/trainee programme or early-career signals,
- years of experience against senior titles,
- work mode (remote, hybrid, on-site),
- location fit for your city, country or region,
- small bonuses for salary or description data.

The score is a shortlist aid, not a guarantee that you qualify. Read the job description before applying. Raise your minimum score to be stricter.

### 3. It applies with the worker

For each queued or auto-selected job, the worker:

1. Opens the listing and follows the application link to the employer or applicant-tracking system.
2. Detects a saved login for that hostname (or its parent domain) and signs in.
3. If account creation is enabled and no login exists, opens the sign-up form, fills your name/email, generates a 20-character password, creates the account and saves the encrypted login.
   - The generated login is saved **before** the account is created. If encrypted storage fails, the worker stops and creates no account.
   - If a CAPTCHA or email verification stops sign-up, the generated login stays in Logins so you can reveal it and finish.
4. Uploads your résumé.
5. Fills fields from your profile: name, email, phone, country, location, education, summary, skills, cover letter, years of experience, availability, salary expectation, and your Yes/No answers for work authorization, sponsorship and relocation.
6. Ticks only privacy/terms/consent checkboxes. It skips demographics, marketing and talent-pool checkboxes.
7. Stops before submit if a required field is still invalid, if a human check is visible, or if a CAPTCHA frame is shown.
8. Submits and looks for a confirmation message. If no confirmation appears, it marks the job **Needs you** instead of retrying and risking a duplicate.

### 4. It recovers from worker crashes

While the worker applies, the job status is **Applying** and the job stores a start time. The worker sends a heartbeat every minute while it works, so a slow form does not look like a crash.

- A live application cannot be retried from the UI or API.
- If the worker stops sending heartbeats for 5 minutes, or an application runs for more than 15 minutes, the job becomes retryable. **Retry application** appears on the job.
- When a worker starts again, any job left in **Applying** moves to **Needs you** with a note. It is **not** retried automatically, because the previous attempt may already have submitted.
- **Retry application** queues the job again. Check the employer site first: if the earlier attempt submitted, retrying can send a second application. The UI asks for confirmation for interrupted or failed attempts.

To avoid two workers claiming the same job, run one worker per user.

Status meanings:

| Status | Meaning |
|---|---|
| Matched | Ranked and waiting. Auto-apply may pick it if it is at or above your minimum score. |
| Queued | You asked the worker to apply. It will be attempted even below your minimum score. |
| Applying | The worker is working on it now. Becomes retryable when the worker is offline or the attempt times out. |
| Applied | A confirmation message was seen after submit. |
| Needs you | The site needs a person: CAPTCHA, email verification, missing required answer, unsupported form, no confirmation, or an interrupted worker attempt. Read the note and retry or submit it yourself. |
| Failed | A browser or page error stopped the attempt. Check the note and the employer site, then press **Retry application**. |
| Skipped | You removed it from the queue. |

## Saved logins

Open the Logins tab to save an email and password for an employer site or applicant-tracking domain. The worker matches exact hostnames first, then parent domains, so a login saved for `greenhouse.io` also works on `boards.greenhouse.io`.

- Passwords are encrypted with AES-256-GCM before storage.
- The key comes from `CREDENTIALS_ENCRYPTION_KEY` in cloud mode. In local mode a random key is kept in `.data/secret.key`.
- The agent API never returns passwords except when the signed-in, unlocked user presses **Reveal**.
- Generated passwords for worker-created accounts appear in the same list.
- Passwords are never written to logs or activity messages.

## Environment variables

| Variable | Needed? | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Cloud mode | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Cloud mode | Browser/server auth key for magic-link sign-in |
| `SUPABASE_SERVICE_ROLE_KEY` | Cloud mode + worker | Server-only database and storage access. Never expose this key. |
| `CREDENTIALS_ENCRYPTION_KEY` | Cloud mode | Long random secret for password encryption. Keep it stable or saved logins cannot be read. |
| `AGENT_LOCAL_KEY` | Optional local mode | Overrides the generated local access key. At least 16 characters. |
| `JOBICY_API_KEY` | Optional | Jobicy direct employer links (paid per new link, with a wallet). |
| `AGENT_DATA_DIR` | Optional | Local data folder. Default: `.data`. The website and worker must use the same value. |
| `AGENT_WORKER_INTERVAL_MS` | Optional | Time between worker passes. Default: 120000. |
| `AGENT_SEARCH_INTERVAL_MS` | Optional | Time between automatic feed searches. Default: 6 hours. |
| `AGENT_MAX_APPLICATIONS_PER_RUN` | Optional | Applications per worker pass, per user. Default: 3. |
| `AGENT_DAILY_APPLICATION_LIMIT` | Optional | Applications per UTC day, per user. Default: 20. |
| `AGENT_HEADLESS` | Optional | Set to `false` to watch a visible browser on the worker host. Default: headless. |
| `AGENT_ALLOW_PRIVATE_URLS` | Optional | Set to `true` only for test forms on localhost or a private network. By default the worker blocks private and local network addresses. |

Cloud mode turns on only when the two `NEXT_PUBLIC_SUPABASE_*` variables and `SUPABASE_SERVICE_ROLE_KEY` are all present. Without them, the site can use local mode only on localhost with the local access key.

## Scripts and checks

| Command | What it does |
|---|---|
| `npm run dev` | Start the Next.js dev server |
| `npm run build` | Production build |
| `npm run start` | Start the production server |
| `npm run typecheck` | TypeScript check |
| `npm run worker` | Build the worker, then run it continuously |
| `npm run worker:once` | Build and run one worker pass |
| `npm run worker:build` | Build `.worker-build/apply.mjs` only |

The worker is bundled with esbuild (`keepNames: false`) so helper functions injected by some TypeScript runners do not break `page.evaluate` inside the browser.

## Known limits

- **No live employer test suite.** The worker was tested against local mock forms: a direct application form, an account-gated form, and crash recovery. Real applicant-tracking systems vary and change their markup. Expect some sites to end in **Needs you**.
- **Honeypot and anti-bot checks.** The worker uses a normal Chromium browser with no stealth patches, proxies or CAPTCHA solving. Sites that require sign-in with Google/LinkedIn, multi-step Workday flows, custom dropdowns or unusual forms may need you.
- **Email verification.** If an account needs an email link or code, the worker stops and saves the generated login. Verify the email, then press **Retry application** on that job.
- **Retrying can duplicate.** The worker never retries a failed or interrupted application by itself. A person must press Retry. Check the employer site first.
- **One worker per user.** Two workers running for the same profile can race on the same queued job.
- **Feed coverage.** Graduate schemes on employer career sites are only found when those employers post to one of the four feeds. Results depend on the feeds' current inventory and rate limits.
- **No key rotation.** Changing `CREDENTIALS_ENCRYPTION_KEY` makes existing saved logins unreadable. Changing the local access key ends local browser sessions. Save logins again after a credential key rotation.
- **Stated answers are yours.** Work authorization, sponsorship, relocation, salary and consent answers come from your profile. Keep them true and current.
- **Private network links are blocked.** A job link that points to localhost or a private IP fails with a safety note. This is on purpose. Use `AGENT_ALLOW_PRIVATE_URLS=true` only for local tests.
- **Keep `.data` private.** In local mode it holds your profile, résumé, browser profile, encryption key and local access key.
- **Original Linkdeck pages.** The old editor at `/dashboard` and public pages at `/[username]` are still present, but the home page and `/agent` now serve ApplyPilot.
