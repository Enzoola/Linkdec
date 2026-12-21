import { NextResponse } from "next/server";
import { getAgentUser } from "@/lib/agent/auth";
import { isWorkerOnline } from "@/lib/agent/jobs";
import { getProfile, getWorkerLastSeen, listCredentials, listJobs, listRuns, storageMode } from "@/lib/agent/store";
import type { AgentState } from "@/lib/agent/types";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getAgentUser();
  if (!user) return NextResponse.json({ error: "Sign in to use the job agent." }, { status: 401 });

  try {
    const [profile, jobs, runs, credentials, lastSeen] = await Promise.all([
      getProfile(user.userId),
      listJobs(user.userId, 800),
      listRuns(user.userId),
      listCredentials(user.userId),
      getWorkerLastSeen(user.userId),
    ]);
    const online = isWorkerOnline(lastSeen);
    const state: AgentState = {
      mode: storageMode(),
      userEmail: user.email,
      profile,
      jobs,
      runs,
      credentials,
      worker: { online, lastSeen },
    };
    return NextResponse.json({ state }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return NextResponse.json(
      { error: "Could not load agent data. Check the database setup. " + (error instanceof Error ? error.message : "") },
      { status: 500 },
    );
  }
}
