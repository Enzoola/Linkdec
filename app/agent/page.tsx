import { redirect } from "next/navigation";
import { agentCloudConfigured, getAgentUser } from "@/lib/agent/auth";
import { getLocalAccessStatus } from "@/lib/agent/local-access";
import { AgentApp } from "./AgentApp";
import { AgentLock } from "./AgentLock";

export const metadata = { title: "Agent · ApplyPilot" };
export const dynamic = "force-dynamic";

export default async function AgentPage() {
  if (agentCloudConfigured()) {
    const user = await getAgentUser();
    if (!user) redirect("/login?next=/agent");
    return <AgentApp />;
  }

  const status = await getLocalAccessStatus();
  if (!status.loopback) return <AgentLock mode="public" />;
  if (!status.keyConfigured) return <AgentLock mode="error" problem={status.problem} />;
  if (!status.unlocked) return <AgentLock mode="unlock" />;
  return <AgentApp />;
}
