"use client";

import { useState } from "react";
import Link from "next/link";

export function AgentLock({
  mode,
  problem,
}: {
  mode: "public" | "unlock" | "error";
  problem?: string;
}) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/agent/local-unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Could not unlock local mode.");
        return;
      }
      window.location.reload();
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="ap-center">
      <div className="card" style={{ maxWidth: 540, width: "100%" }}>
        <Link className="ap-back" href="/">← Back to ApplyPilot</Link>
        <h1>Agent locked</h1>

        {mode === "public" && (
          <>
            <p>This public address cannot open the job agent in local mode.</p>
            <p className="note" role="status">
              Sign in with Supabase to use the agent on a public site. The site owner must add the Supabase settings
              first.
            </p>
            <p className="ap-small">
              For local use, open <code>http://localhost:3000</code> on the computer that runs ApplyPilot.
            </p>
          </>
        )}

        {mode === "error" && (
          <>
            <p>Local mode is locked because its access key is not usable.</p>
            <p className="note" role="alert">{problem || "Check the local access key settings on the server."}</p>
          </>
        )}

        {mode === "unlock" && (
          <>
            <p>Local mode opens only on this computer. Enter the local access key to continue.</p>
            <form onSubmit={submit} style={{ display: "grid", gap: 12 }}>
              <label className="field">
                <span>Local access key</span>
                <input
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  required
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                />
              </label>
              <button className="b primary big" type="submit" disabled={busy}>
                {busy ? "Unlocking…" : "Unlock local mode"}
              </button>
              {error && <p className="err" role="alert">{error}</p>}
            </form>
            <p className="ap-small">
              On the computer running ApplyPilot, the key is in <code>.data/local-access.key</code> (or in the{" "}
              <code>AGENT_LOCAL_KEY</code> server setting).
            </p>
          </>
        )}
      </div>
    </main>
  );
}
