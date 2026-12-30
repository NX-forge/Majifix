import { revalidatePath } from "next/cache";
import type { UserRole } from "@/generated/prisma/client";
import { getSession } from "@/lib/auth-guard";
import { isAccountActive } from "@/lib/access-control";
import { canSubmitFault } from "@/lib/fault-access";
import { createFaultReport } from "@/lib/fault-report-service";
import { safelyNotifyFaultParticipants } from "@/lib/notifications/service";

function json(body: Record<string, unknown>, status: number) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/** Background Sync checks the cookie owner before it reads/sends an account's report payload. */
export async function GET() {
  const session = await getSession();
  if (!session?.user) return json({ status: "unauthenticated" }, 401);
  const user = session.user as typeof session.user & { accountStatus?: "PENDING" | "ACTIVE" | "SUSPENDED" };
  if (!isAccountActive(user.accountStatus)) return json({ status: "account-inactive" }, 403);
  return json({ status: "authenticated", userId: user.id }, 200);
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(request.url).origin) {
    return json({ status: "forbidden", message: "Requests must come from this application." }, 403);
  }

  const session = await getSession();
  if (!session?.user) return json({ status: "unauthenticated", message: "Sign in to submit this report." }, 401);

  const sessionUser = session.user as typeof session.user & {
    role?: UserRole;
    accountStatus?: "PENDING" | "ACTIVE" | "SUSPENDED";
  };
  if (!isAccountActive(sessionUser.accountStatus)) {
    return json({ status: "account-inactive", message: "This account cannot submit fault reports." }, 403);
  }

  const actor = {
    id: sessionUser.id,
    email: sessionUser.email,
    role: sessionUser.role ?? "COMMUNITY",
  };
  if (!canSubmitFault(actor.role)) return json({ status: "forbidden", message: "This account cannot submit fault reports." }, 403);

  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > 5 * 1024 * 1024) {
    return json({ status: "payload-too-large", message: "The report request exceeds the allowed size." }, 413);
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return json({ status: "invalid-request", message: "Send a valid multipart fault report." }, 400);
  }

  const expectedReporterId = formData.get("expectedReporterId");
  if (typeof expectedReporterId !== "string" || expectedReporterId !== actor.id) {
    return json({ status: "account-mismatch", message: "Sign in to the account that saved this report before synchronising it." }, 409);
  }

  const clientSubmissionId = formData.get("clientSubmissionId");
  if (typeof clientSubmissionId !== "string") {
    return json({ status: "invalid-submission-id", message: "A client submission UUID is required." }, 400);
  }

  try {
    const result = await createFaultReport({ actor, formData, clientSubmissionId });
    switch (result.kind) {
      case "created":
        await safelyNotifyFaultParticipants(result.id, {
          type: "FAULT_UPDATE",
          title: "Fault report received",
          message: "Your fault report has been received and is awaiting review.",
        });
        revalidatePath("/dashboard");
        revalidatePath("/faults");
        revalidatePath("/water-points");
        return json({ status: "submitted", reportId: result.id, reference: result.reference }, 201);
      case "already-created":
        revalidatePath("/dashboard");
        revalidatePath("/faults");
        revalidatePath("/water-points");
        return json({ status: "already-submitted", reportId: result.id, reference: result.reference }, 200);
      case "duplicate":
        return json({ status: "duplicate", reportId: result.id, reference: result.reference }, 409);
      case "rate-limited":
        return json({ status: "rate-limited", message: "The report submission limit has been reached." }, 429);
      case "missing":
        return json({ status: "water-point-unavailable", message: "The selected water point is unavailable in your access scope." }, 404);
      case "invalid":
        return json({ status: "invalid-report", message: "Check the report details and try again." }, 400);
      case "evidence-too-large":
        return json({ status: "evidence-too-large", message: "Evidence must be 4 MB or smaller." }, 413);
      case "evidence-empty":
        return json({ status: "evidence-empty", message: "The selected evidence file is empty." }, 422);
      case "unsupported-evidence":
        return json({ status: "unsupported-evidence", message: "Evidence must be a genuine JPEG, PNG, WebP or PDF file." }, 422);
      case "invalid-submission-id":
        return json({ status: "invalid-submission-id", message: "A valid client submission UUID is required." }, 400);
      case "forbidden":
      case "idempotency-conflict":
        return json({ status: "forbidden", message: "This request cannot be completed for the current account." }, 403);
    }
  } catch (error) {
    const rawCode = typeof error === "object" && error !== null && "code" in error ? error.code : null;
    const errorCode = typeof rawCode === "string" && /^[A-Z][0-9]{4}$/.test(rawCode) ? rawCode : "unknown";
    console.error("MajiFix fault-report sync request failed.", { errorCode });
    return json({ status: "server-error", message: "The report could not be submitted. Retry with the same client submission UUID." }, 500);
  }
}
