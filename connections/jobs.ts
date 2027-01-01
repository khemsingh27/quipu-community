import { generateStringId } from "../core/id";

// Tiny in-memory tracker for long-running restore operations — same
// ephemeral-Map shape as this module's own `live` connections map in
// live.ts (no persistence needed; a job that outlives the process
// isn't meaningfully "running" anyway). Lets ui/connections/DatabaseImportDialog.tsx
// poll GET /connections/:id/restore/:jobId for real progress instead of a
// bare spinner, per the "show clear progress" requirement.
//
// `total: 0` is a deliberate sentinel for "indeterminate" (used for MySQL
// restores, where the native `mysql` client gives no clean per-statement
// signal to count) — callers should render a spinner, not a 0/0 bar.

export interface RestoreJob {
  id: string;
  status: "running" | "done" | "error";
  done: number;
  total: number;
  message?: string;
  startedAt: number;
}

const jobs = new Map<string, RestoreJob>();

const JOB_TTL_MS = 10 * 60_000;

export function createJob(total: number): RestoreJob {
  const job: RestoreJob = { id: generateStringId(), status: "running", done: 0, total, startedAt: Date.now() };
  jobs.set(job.id, job);
  return job;
}

export function updateJob(id: string, patch: Partial<Omit<RestoreJob, "id" | "startedAt">>): void {
  const job = jobs.get(id);
  if (!job) return;
  Object.assign(job, patch);
}

export function getJob(id: string): RestoreJob | undefined {
  return jobs.get(id);
}

// Best-effort sweep of old finished jobs, not on every call.
const gc = setInterval(() => {
  const now = Date.now();
  for (const [id, job] of jobs) {
    if (job.status !== "running" && now - job.startedAt > JOB_TTL_MS) jobs.delete(id);
  }
}, 60_000);
gc.unref();
