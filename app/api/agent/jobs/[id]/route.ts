import { NextResponse } from "next/server";
import { getAgentUser } from "@/lib/agent/auth";
import { isStuckApplying, isWorkerOnline } from "@/lib/agent/jobs";
import { addRun, getJob, getWorkerLastSeen, patchJob } from "@/lib/agent/store";
import type { AgentJob, JobStatus } from "@/lib/agent/types";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getAgentUser();
  if (!user) return NextResponse.json({ error: "Sign in to use the job agent." }, { status: 401 });

  const { id } = await context.params;
  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Send an action as JSON." }, { status: 400 });
  }
  const action = body?.action;
  if (!["queue", "skip", "reset", "retry"].includes(action)) {
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  }

  try {
    const job = await getJob(user.userId, id);
    if (!job) return NextResponse.json({ error: "Job not found." }, { status: 404 });

    const workerOnline = isWorkerOnline(await getWorkerLastSeen(user.userId));
    const stuck = job.status === "applying" && isStuckApplying(job, workerOnline);
    if (job.status === "applying" && !stuck) {
      return NextResponse.json({ error: "The worker is applying to this job now. Wait a few minutes." }, { status: 409 });
    }
    if (job.status === "applied") {
      return NextResponse.json(
        { error: action === "reset" ? "Applied jobs stay in your history." : "This job is already applied." },
        { status: 409 },
      );
    }

    let status: JobStatus;
    let note: string;
    let appliedAt = job.appliedAt;
    if (action === "queue") {
      status = "queued";
      note = "Waiting for the worker.";
    } else if (action === "skip") {
      status = "skipped";
      note = "Skipped by you.";
    } else if (action === "retry") {
      if (!["needs_action", "failed", "applying"].includes(job.status)) {
        return NextResponse.json({ error: "This job is not waiting for a retry." }, { status: 409 });
      }
      status = "queued";
      note = stuck
        ? "Retry requested after the worker stopped. Check the employer site before it submits again."
        : "Queued again by you.";
    } else {
      status = "matched";
      note = "";
      appliedAt = null;
    }

    const updated = await patchJob(user.userId, id, { status, note, appliedAt, applyingAt: null });
    if (action === "queue") {
      await addRun(user.userId, {
        kind: "queue",
        jobId: id,
        status: "info",
        message: `Queued: ${job.title} at ${job.company || "unknown company"}.`,
      });
    } else if (action === "retry") {
      await addRun(user.userId, {
        kind: "retry",
        jobId: id,
        status: "info",
        message: `Queued again: ${job.title} at ${job.company || "unknown company"}.${
          stuck ? " The last attempt was interrupted; check the employer site before it submits again." : ""
        }`,
      });
    }
    return NextResponse.json({ job: updated as AgentJob });
  } catch (error) {
    return NextResponse.json(
      { error: "Could not update the job. " + (error instanceof Error ? error.message : "") },
      { status: 500 },
    );
  }
}
