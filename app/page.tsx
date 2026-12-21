import Link from "next/link";

const demoJobs = [
  { title: "Graduate Software Engineer", company: "Northstar Labs", source: "Jobicy", score: 92, status: "Queued", tone: "queued" },
  { title: "Data Analyst, Early Careers", company: "Kite Health", source: "Arbeitnow", score: 84, status: "Applied", tone: "applied" },
  { title: "Operations Trainee Programme", company: "Lagos Freight Co.", source: "Remotive", score: 78, status: "Needs you", tone: "needs" },
];

export default function Home() {
  return (
    <>
      <header className="wrap top ap-top">
        <Link className="brand" href="/">ApplyPilot</Link>
        <nav className="ap-nav" aria-label="Main">
          <a href="#how">How it works</a>
          <Link className="b primary" href="/agent">Open the agent</Link>
        </nav>
      </header>

      <main className="wrap ap-landing">
        <section className="ap-hero">
          <div className="ap-hero-copy">
            <p className="ap-eyebrow">Job search agent</p>
            <h1>Your job search, on autopilot.</h1>
            <p className="ap-lead">
              Find jobs, vacancies and graduate trainee programmes that fit your skills. Check the matches, or let
              the worker fill and submit applications for you.
            </p>
            <div className="cta">
              <Link className="b primary big" href="/agent">Start your search</Link>
              <a className="b big" href="#how">See how it works</a>
            </div>
            <ul className="ap-points">
              <li>Live listings from four job feeds</li>
              <li>Matches ranked by your skills and experience</li>
              <li>Saved logins are encrypted</li>
            </ul>
          </div>

          <div className="ap-demo" aria-label="Example agent results">
            <div className="ap-demo-bar">
              <span className="ap-demo-dots" aria-hidden="true"><i /><i /><i /></span>
              <span>Agent workspace</span>
              <span className="ap-demo-badge">Example</span>
            </div>
            <div className="ap-demo-head">
              <div>
                <p className="ap-demo-kicker">Today&apos;s matches</p>
                <p className="ap-demo-title">3 roles ready</p>
              </div>
              <div className="ap-ring" aria-hidden="true"><span>84</span><small>avg</small></div>
            </div>
            <ul className="ap-demo-list">
              {demoJobs.map((j) => (
                <li key={j.title} className="ap-demo-job">
                  <div className="ap-demo-score">{j.score}</div>
                  <div className="ap-demo-info">
                    <strong>{j.title}</strong>
                    <span>{j.company} · via {j.source}</span>
                  </div>
                  <span className={`ap-pill ap-pill-${j.tone}`}>{j.status}</span>
                </li>
              ))}
            </ul>
            <div className="ap-demo-foot">
              <span className="ap-live-dot" /> Worker ready
              <span className="ap-demo-sep">·</span>
              Daily limit on
            </div>
          </div>
        </section>

        <section id="how" className="ap-how">
          <p className="ap-eyebrow">How it works</p>
          <h2 className="ap-h2">Three steps from searching to submitted.</h2>
          <ol className="steps ap-steps">
            <li>
              <h3>Tell it who you are</h3>
              <p>Add your details, skills, desired roles, résumé and answers to common application questions.</p>
            </li>
            <li>
              <h3>It finds and ranks matches</h3>
              <p>Every listing is scored for title fit, skills, experience level, location and graduate programme type.</p>
            </li>
            <li>
              <h3>It applies where it can</h3>
              <p>The worker fills employer forms, uses your saved logins, and stops when a site needs you.</p>
            </li>
          </ol>
        </section>

        <section className="ap-split">
          <div className="ap-card ap-card-good">
            <h2 className="ap-h2-sm">What the worker does</h2>
            <ul className="ap-checks">
              <li>Opens employer and job-board listing pages</li>
              <li>Fills names, contact details, skills and cover letters from your profile</li>
              <li>Uploads your résumé</li>
              <li>Signs in to a saved employer account</li>
              <li>Creates an account only when you turn that option on</li>
              <li>Submits only after required fields pass checks</li>
              <li>Shows a clear reason when a job needs you</li>
            </ul>
          </div>
          <div className="ap-card ap-card-strict">
            <h2 className="ap-h2-sm">What it will not do</h2>
            <ul className="ap-checks ap-checks-no">
              <li>Bypass a CAPTCHA or human check</li>
              <li>Guess work authorization, sponsorship or demographic answers</li>
              <li>Submit when required fields are missing</li>
              <li>Keep retrying a failed application and send duplicates</li>
              <li>Store job-site passwords in plain text</li>
            </ul>
          </div>
        </section>

        <section className="ap-runner">
          <div>
            <p className="ap-eyebrow">The worker</p>
            <h2 className="ap-h2-sm">Runs on your machine or a small worker host.</h2>
            <p className="ap-runner-copy">
              The website manages your profile, matches and queue. A separate worker opens a real browser to apply.
              Start it with one command after you install the app.
            </p>
          </div>
          <pre className="ap-code" aria-label="Worker commands"><code>{`npm install
npx playwright install chromium
npm run worker`}</code></pre>
        </section>

        <section className="ap-final">
          <h2 className="ap-h2">Stop sending the same form twenty times.</h2>
          <p className="ap-lead ap-final-lead">Set up your profile once, then let the agent do the first pass.</p>
          <Link className="b primary big" href="/agent">Open the agent</Link>
        </section>
      </main>

      <footer className="wrap foot ap-foot">
        <span>ApplyPilot</span>
        <span>Private by design. You can turn auto-apply off at any time.</span>
      </footer>
    </>
  );
}
