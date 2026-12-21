import { NextResponse } from "next/server";
import { getAgentUser, normalizeSite } from "@/lib/agent/auth";
import { deleteCredential, getCredential, listCredentials, saveCredential } from "@/lib/agent/store";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await getAgentUser();
  if (!user) return NextResponse.json({ error: "Sign in to use the job agent." }, { status: 401 });
  try {
    const url = new URL(request.url);
    const reveal = url.searchParams.get("reveal");
    if (reveal) {
      const site = normalizeSite(reveal);
      if (!site) return NextResponse.json({ error: "Invalid website." }, { status: 400 });
      const cred = await getCredential(user.userId, site);
      if (!cred) return NextResponse.json({ error: "No saved login for that website." }, { status: 404 });
      return NextResponse.json(
        { site: cred.site, email: cred.email, password: cred.password },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }
    return NextResponse.json(
      { credentials: await listCredentials(user.userId) },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return NextResponse.json(
      { error: "Could not read saved logins. " + (error instanceof Error ? error.message : "") },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const user = await getAgentUser();
  if (!user) return NextResponse.json({ error: "Sign in to use the job agent." }, { status: 401 });

  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Send login data as JSON." }, { status: 400 });
  }

  const site = normalizeSite(body?.site);
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!site) return NextResponse.json({ error: "Enter a website domain, like boards.greenhouse.io." }, { status: 400 });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) {
    return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  }
  if (password.length < 8 || password.length > 200) {
    return NextResponse.json({ error: "Password must have at least 8 characters." }, { status: 400 });
  }

  try {
    await saveCredential(user.userId, { site, email, password });
    return NextResponse.json({ credentials: await listCredentials(user.userId) });
  } catch (error) {
    return NextResponse.json(
      { error: "Could not save the login. " + (error instanceof Error ? error.message : "") },
      { status: 500 },
    );
  }
}

export async function DELETE(request: Request) {
  const user = await getAgentUser();
  if (!user) return NextResponse.json({ error: "Sign in to use the job agent." }, { status: 401 });
  const site = normalizeSite(new URL(request.url).searchParams.get("site"));
  if (!site) return NextResponse.json({ error: "Invalid website." }, { status: 400 });
  try {
    await deleteCredential(user.userId, site);
    return NextResponse.json({ credentials: await listCredentials(user.userId) });
  } catch (error) {
    return NextResponse.json(
      { error: "Could not delete the login. " + (error instanceof Error ? error.message : "") },
      { status: 500 },
    );
  }
}
