import { NextResponse } from "next/server";
import { getAgentUser } from "@/lib/agent/auth";
import { searchJobsForUser } from "@/lib/agent/engine";
import { profileProblems } from "@/lib/agent/profile";
import { getProfile } from "@/lib/agent/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST() {
  const user = await getAgentUser();
  if (!user) return NextResponse.json({ error: "Sign in to use the job agent." }, { status: 401 });

  try {
    const profile = await getProfile(user.userId);
    if (!profile) return NextResponse.json({ error: "Create your profile before searching." }, { status: 400 });
    const problems = profileProblems(profile);
    if (problems.length) {
      return NextResponse.json({ error: "Finish your profile first. " + problems.join(" "), problems }, { status: 400 });
    }
    const result = await searchJobsForUser(user.userId, profile);
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      { error: "Job search failed. " + (error instanceof Error ? error.message : "") },
      { status: 500 },
    );
  }
}
