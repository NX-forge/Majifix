import {
  claimOfflineFaultSubmission,
  completeOfflineFaultSubmission,
  listOfflineFaultSubmissions,
  releaseOfflineFaultSubmission,
  type OfflineFaultSubmission,
} from "@/lib/offline-drafts";

const RETRY_DELAYS_MS = [30_000, 60_000, 120_000, 300_000, 900_000, 3_600_000] as const;
const REQUEST_TIMEOUT_MS = 30_000;
const activeSyncs = new Map<string, Promise<OfflineFaultSubmission[]>>();

export function retryDelayMs(attemptCount: number, random = Math.random): number {
  const index = Math.min(Math.max(attemptCount - 1, 0), RETRY_DELAYS_MS.length - 1);
  const target = RETRY_DELAYS_MS[index];
  return Math.min(RETRY_DELAYS_MS.at(-1)!, Math.round(target * (0.8 + random() * 0.4)));
}

export function classifySyncResponse(status: number, bodyStatus?: string): "success" | "auth" | "retry" | "permanent" {
  if ((status === 200 && bodyStatus === "already-submitted") || (status === 201 && bodyStatus === "submitted")) return "success";
  if (status === 401 || status === 403 || bodyStatus === "account-mismatch") return "auth";
  if (status === 408 || status === 425 || status === 429 || status >= 500) return "retry";
  return "permanent";
}

export function parseRetryAfter(value: string | null, now = Date.now()): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return now + seconds * 1000;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(now, date) : null;
}

function submissionFormData(submission: OfflineFaultSubmission): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(submission.fields)) {
    data.set(key, typeof value === "boolean" ? (value ? "on" : "false") : value);
  }
  if (submission.evidence) data.set("evidence", submission.evidence.blob, submission.evidence.name);
  data.set("clientSubmissionId", submission.clientSubmissionId);
  data.set("expectedReporterId", submission.owner);
  return data;
}

type SyncResponse = { status?: string; reportId?: string; reference?: string; message?: string };

async function submitClaimed(owner: string, submission: OfflineFaultSubmission): Promise<void> {
  const now = Date.now();
  try {
    const response = await fetch("/api/fault-reports/sync", {
      method: "POST",
      body: submissionFormData(submission),
      credentials: "same-origin",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: "no-store",
    });
    let body: SyncResponse = {};
    try { body = await response.json() as SyncResponse; } catch { /* A non-JSON response is classified by its HTTP status below. */ }

    const classification = classifySyncResponse(response.status, body.status);
    if (classification === "success" && body.reportId && body.reference) {
      await completeOfflineFaultSubmission({ id: submission.id, owner, leaseId: submission.leaseId!, reportId: body.reportId, reference: body.reference });
      return;
    }

    const message = body.message ?? `Server returned HTTP ${response.status}.`;
    if (classification === "auth") {
      await releaseOfflineFaultSubmission({ id: submission.id, owner, leaseId: submission.leaseId!, state: "NEEDS_AUTH", error: message });
      return;
    }
    if (classification === "retry") {
      const nextAttemptAt = parseRetryAfter(response.headers.get("retry-after"), now) ?? now + retryDelayMs(submission.attemptCount);
      await releaseOfflineFaultSubmission({ id: submission.id, owner, leaseId: submission.leaseId!, state: "PENDING", error: message, nextAttemptAt });
      return;
    }
    await releaseOfflineFaultSubmission({ id: submission.id, owner, leaseId: submission.leaseId!, state: "FAILED", error: message });
  } catch (error) {
    const message = error instanceof Error && error.name === "TimeoutError"
      ? "The server did not respond before the request timed out."
      : "The server could not be reached. The report will be retried.";
    await releaseOfflineFaultSubmission({
      id: submission.id,
      owner,
      leaseId: submission.leaseId!,
      state: "PENDING",
      error: message,
      nextAttemptAt: now + retryDelayMs(submission.attemptCount),
    });
  }
}

async function processOwnerQueue(owner: string): Promise<OfflineFaultSubmission[]> {
  const queued = await listOfflineFaultSubmissions(owner);
  const due = queued.filter((record) => record.state === "PENDING" && (record.nextAttemptAt ?? 0) <= Date.now());
  for (const record of due) {
    try {
      const claimed = await claimOfflineFaultSubmission(record.id, owner);
      if (claimed) await submitClaimed(owner, claimed);
    } catch {
      // A report-level storage or request failure must not block independent queue entries.
    }
  }
  return listOfflineFaultSubmissions(owner);
}

/** Run due local reports through the authenticated, idempotent server workflow. */
export function syncPendingFaultReports(owner: string): Promise<OfflineFaultSubmission[]> {
  const existing = activeSyncs.get(owner);
  if (existing) return existing;
  const operation = processOwnerQueue(owner).finally(() => activeSyncs.delete(owner));
  activeSyncs.set(owner, operation);
  return operation;
}
