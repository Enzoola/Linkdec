import { NextResponse } from "next/server";
import { agentCloudConfigured } from "@/lib/agent/auth";
import {
  checkLocalAccessKey,
  getLocalAccessKey,
  isLoopbackRequest,
  localSessionCookie,
} from "@/lib/agent/local-access";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (agentCloudConfigured()) {
    return NextResponse.json({ error: "Local mode is off while Supabase cloud mode is on." }, { status: 403 });
  }
  if (!(await isLoopbackRequest())) {
    return NextResponse.json({ error: "Local mode can only be unlocked from localhost." }, { status: 403 });
  }

  const state = getLocalAccessKey();
  if (!state.key) {
    return NextResponse.json({ error: state.problem }, { status: 403 });
  }

  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Send the local access key as JSON." }, { status: 400 });
  }
  const input = typeof body?.key === "string" ? body.key.trim() : "";
  if (!input) {
    return NextResponse.json({ error: "Enter the local access key." }, { status: 400 });
  }
  if (!checkLocalAccessKey(input)) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    return NextResponse.json({ error: "Wrong local access key." }, { status: 401 });
  }

  const session = localSessionCookie(state.key);
  const res = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  res.cookies.set(session.name, session.value, session.options);
  return res;
}
