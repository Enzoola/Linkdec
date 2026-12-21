import { NextResponse } from "next/server";
import { agentCloudConfigured } from "@/lib/agent/auth";
import { createClient } from "@/lib/supabase/server";

export async function POST(request: Request) {
  if (agentCloudConfigured()) {
    try {
      const supabase = await createClient();
      await supabase.auth.signOut();
    } catch {
      // Signing out locally is still safe if the auth service is unavailable.
    }
  }
  return NextResponse.redirect(new URL("/", request.url), { status: 303 });
}
