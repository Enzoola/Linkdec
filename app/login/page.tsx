import Link from "next/link";
import { agentCloudConfigured } from "@/lib/agent/auth";
import { LoginForm } from "./LoginForm";

export const metadata = { title: "Log in · ApplyPilot" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const target = next && /^\/(agent|dashboard)(\/|$)/.test(next) && !next.startsWith("//") ? next : "/agent";
  const configured = agentCloudConfigured();
  return (
    <main className="card">
      <Link className="ap-back" href="/">← Back to ApplyPilot</Link>
      <h1>Log in or sign up</h1>
      {configured ? (
        <>
          <p>Enter your email and we will send you a one-time link. New here? That link creates your account.</p>
          <LoginForm next={target} />
        </>
      ) : (
        <>
          <p className="note" role="status">
            This copy runs in local mode. Local mode is locked to this computer and needs the local access key from{" "}
            <code>.data/local-access.key</code> on the server.
          </p>
          <p className="ap-small">For a public site, add your Supabase settings so people can sign in.</p>
          <Link className="b primary big" href="/agent">Open the agent</Link>
        </>
      )}
    </main>
  );
}
