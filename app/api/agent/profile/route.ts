import { NextResponse } from "next/server";
import { getAgentUser } from "@/lib/agent/auth";
import { profileProblems, sanitizeProfile } from "@/lib/agent/profile";
import { getProfile, saveProfile } from "@/lib/agent/store";

export async function PUT(request: Request) {
  const user = await getAgentUser();
  if (!user) return NextResponse.json({ error: "Sign in to use the job agent." }, { status: 401 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Send profile data as JSON." }, { status: 400 });
  }

  try {
    const existing = await getProfile(user.userId);
    const profile = sanitizeProfile(body, existing);
    await saveProfile(user.userId, profile);
    return NextResponse.json({ profile, problems: profileProblems(profile) });
  } catch (error) {
    return NextResponse.json(
      { error: "Could not save your profile. " + (error instanceof Error ? error.message : "") },
      { status: 500 },
    );
  }
}
