import { createClient } from "@/lib/supabase/server";
import { hasLocalSession, isLoopbackRequest } from "./local-access";

export function agentCloudConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY &&
      process.env.SUPABASE_SERVICE_ROLE_KEY,
  );
}

export async function getAgentUser(): Promise<{ userId: string; email: string | null } | null> {
  if (agentCloudConfigured()) {
    try {
      const supabase = await createClient();
      const { data, error } = await supabase.auth.getUser();
      if (error || !data.user) return null;
      return { userId: data.user.id, email: data.user.email ?? null };
    } catch {
      return null;
    }
  }

  // Local mode is never public: it must come from localhost with a valid local
  // access cookie. Public addresses cannot reach any agent API in local mode.
  if (!(await isLoopbackRequest())) return null;
  if (!(await hasLocalSession())) return null;
  return { userId: "local", email: null };
}

export function normalizeSite(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const raw = input.trim().toLowerCase();
  if (!raw || raw.length > 200 || /\s/.test(raw)) return null;
  try {
    const url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`);
    const host = url.hostname.replace(/^www\./, "").replace(/\.$/, "");
    if (!/^[a-z0-9.-]+$/.test(host) || !host.includes(".") || host.startsWith(".") || host.endsWith(".")) return null;
    return host;
  } catch {
    return null;
  }
}
