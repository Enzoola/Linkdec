import path from "node:path";
import { NextResponse } from "next/server";
import { getAgentUser } from "@/lib/agent/auth";
import { profileProblems, sanitizeProfile } from "@/lib/agent/profile";
import { deleteResume, getProfile, readResumeForDownload, saveProfile, saveResume } from "@/lib/agent/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ALLOWED = new Set([".pdf", ".doc", ".docx", ".txt"]);
const MAX_BYTES = 4 * 1024 * 1024;

export async function POST(request: Request) {
  const user = await getAgentUser();
  if (!user) return NextResponse.json({ error: "Sign in to use the job agent." }, { status: 401 });

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Upload your résumé as a file." }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "Choose a résumé file." }, { status: 400 });
  if (file.size === 0) return NextResponse.json({ error: "The file is empty." }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: "The file must be 4 MB or smaller." }, { status: 400 });
  const ext = path.extname(file.name).toLowerCase();
  if (!ALLOWED.has(ext)) return NextResponse.json({ error: "Use a PDF, DOC, DOCX or TXT file." }, { status: 400 });

  try {
    const existing = await getProfile(user.userId);
    const profile = existing ?? sanitizeProfile({}, null);
    const data = Buffer.from(await file.arrayBuffer());
    const saved = await saveResume(user.userId, { name: file.name.slice(0, 160), ext, data });
    profile.resumeFileName = saved.name;
    profile.resumeStoragePath = saved.storagePath;
    profile.completed = profileProblems(profile).length === 0;
    await saveProfile(user.userId, profile);
    return NextResponse.json({ profile, problems: profileProblems(profile) });
  } catch (error) {
    return NextResponse.json(
      { error: "Could not save the résumé. " + (error instanceof Error ? error.message : "") },
      { status: 500 },
    );
  }
}

export async function DELETE() {
  const user = await getAgentUser();
  if (!user) return NextResponse.json({ error: "Sign in to use the job agent." }, { status: 401 });
  try {
    const profile = await getProfile(user.userId);
    if (!profile) return NextResponse.json({ profile: null, problems: [] });
    await deleteResume(user.userId, profile);
    profile.resumeFileName = "";
    profile.resumeStoragePath = "";
    profile.completed = profileProblems(profile).length === 0;
    await saveProfile(user.userId, profile);
    return NextResponse.json({ profile, problems: profileProblems(profile) });
  } catch (error) {
    return NextResponse.json(
      { error: "Could not remove the résumé. " + (error instanceof Error ? error.message : "") },
      { status: 500 },
    );
  }
}

export async function GET() {
  const user = await getAgentUser();
  if (!user) return NextResponse.json({ error: "Sign in to use the job agent." }, { status: 401 });
  try {
    const profile = await getProfile(user.userId);
    if (!profile) return NextResponse.json({ error: "No résumé saved." }, { status: 404 });
    const file = await readResumeForDownload(user.userId, profile);
    if (!file) return NextResponse.json({ error: "No résumé saved." }, { status: 404 });
    const safeName =
      file.name
        .replace(/[\\"\r\n;]/g, "_")
        .replace(/[^\x20-\x7e]/g, "_")
        .trim() || `resume${path.extname(file.name).toLowerCase()}`;
    return new Response(new Uint8Array(file.data), {
      headers: {
        "Content-Type": file.type,
        "Content-Disposition": `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: "Could not download the résumé. " + (error instanceof Error ? error.message : "") },
      { status: 500 },
    );
  }
}
