import type { PrismaClient, UserRole } from "@/generated/prisma/client";
import { canSubmitFault } from "@/lib/fault-access";
import { validateFaultEvidence } from "@/lib/fault-evidence";
import { calculatePriority } from "@/lib/priority";
import { deriveWaterPointStatusFromActiveFaults } from "@/lib/water-point-policy";
import { faultReportSchema } from "@/lib/validators";

export type FaultReportActor = { id: string; email: string; role: UserRole | string };

export type FaultReportCreationResult =
  | { kind: "created" | "already-created"; id: string; reference: string }
  | { kind: "duplicate"; id: string; reference: string }
  | { kind: "missing" | "rate-limited" | "forbidden" | "invalid" | "invalid-submission-id" | "evidence-too-large" | "evidence-empty" | "unsupported-evidence" | "idempotency-conflict" };

function formString(formData: FormData, key: string) {
  return String(formData.get(key) ?? "");
}

function formBool(formData: FormData, key: string) {
  return formData.get(key) === "on" || formData.get(key) === "true";
}

function makeReference() {
  return `MF-${new Date().getFullYear()}-${crypto.randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`;
}

function isUniqueConstraintError(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "P2002";
}

async function findSubmission(database: PrismaClient, submissionId: string) {
  return database.faultReport.findUnique({
    where: { clientSubmissionId: submissionId },
    select: { id: true, reference: true, reporterId: true },
  });
}

/** Shared creation workflow for the form action and authenticated sync endpoint. */
export async function createFaultReport(input: {
  actor: FaultReportActor;
  formData: FormData;
  clientSubmissionId?: string | null;
  database?: PrismaClient;
}): Promise<FaultReportCreationResult> {
  const database = input.database ?? (await import("@/lib/prisma")).prisma;
  const { actor, formData, clientSubmissionId = null } = input;
  if (!canSubmitFault(actor.role)) return { kind: "forbidden" };

  if (clientSubmissionId !== null) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientSubmissionId)) {
      return { kind: "invalid-submission-id" };
    }
    const existing = await findSubmission(database, clientSubmissionId);
    if (existing) {
      return existing.reporterId === actor.id
        ? { kind: "already-created", id: existing.id, reference: existing.reference }
        : { kind: "idempotency-conflict" };
    }
  }

  const parsed = faultReportSchema.safeParse({
    waterPointId: formString(formData, "waterPointId"),
    category: formString(formData, "category"),
    description: formString(formData, "description"),
    peopleAffected: formString(formData, "peopleAffected"),
    downtimeHours: formString(formData, "downtimeHours"),
    allServiceInterrupted: formBool(formData, "allServiceInterrupted"),
    alternativeWaterAvailable: formBool(formData, "alternativeWaterAvailable"),
  });
  if (!parsed.success) return { kind: "invalid" };

  let evidence;
  try {
    evidence = await validateFaultEvidence(formData.get("evidence"));
  } catch (error) {
    const reason = error instanceof Error ? error.message : "INVALID_EVIDENCE";
    if (reason === "EVIDENCE_TOO_LARGE") return { kind: "evidence-too-large" };
    if (reason === "EVIDENCE_EMPTY") return { kind: "evidence-empty" };
    return { kind: "unsupported-evidence" };
  }

  const pointWhere = {
    id: parsed.data.waterPointId,
    ...(actor.role === "OPERATOR" ? { operatorId: actor.id } : {}),
  };
  const point = await database.waterPoint.findFirst({ where: pointWhere, select: { id: true } });
  if (!point) return { kind: "missing" };

  try {
    return await database.$transaction(async (tx) => {
      const currentPoint = await tx.waterPoint.findFirst({ where: pointWhere });
      if (!currentPoint) return { kind: "missing" } as const;

      // Recheck after entering the transaction so a retry after a concurrent commit returns the original report.
      if (clientSubmissionId) {
        const existing = await tx.faultReport.findUnique({
          where: { clientSubmissionId },
          select: { id: true, reference: true, reporterId: true },
        });
        if (existing) {
          return existing.reporterId === actor.id
            ? { kind: "already-created", id: existing.id, reference: existing.reference } as const
            : { kind: "idempotency-conflict" } as const;
        }
      }

      const priority = calculatePriority({
        peopleAffected: parsed.data.peopleAffected,
        downtimeHours: parsed.data.downtimeHours,
        servesSchool: currentPoint.servesSchool,
        servesHealthFacility: currentPoint.servesHealthFacility,
        alternativeWaterAvailable: parsed.data.alternativeWaterAvailable,
        allServiceInterrupted: parsed.data.allServiceInterrupted,
      });

      const duplicate = await tx.faultReport.findFirst({
        where: {
          reporterId: actor.id,
          waterPointId: currentPoint.id,
          category: parsed.data.category,
          status: { notIn: ["RESTORED", "REJECTED", "CANCELLED"] },
          createdAt: { gte: new Date(Date.now() - 30 * 60 * 1000) },
        },
        orderBy: { createdAt: "desc" },
        select: { id: true, reference: true },
      });
      if (duplicate) return { kind: "duplicate", id: duplicate.id, reference: duplicate.reference } as const;

      // Preserve the existing transactional per-user fixed-window limit.
      const now = new Date();
      const windowCutoff = new Date(now.getTime() - 60 * 60 * 1000);
      await tx.faultSubmissionWindow.upsert({
        where: { userId: actor.id },
        create: { userId: actor.id, windowStartedAt: now, count: 0 },
        update: { updatedAt: now },
      });
      await tx.faultSubmissionWindow.updateMany({
        where: { userId: actor.id, windowStartedAt: { lt: windowCutoff } },
        data: { windowStartedAt: now, count: 0 },
      });
      const throttleUpdate = await tx.faultSubmissionWindow.updateMany({
        where: { userId: actor.id, windowStartedAt: { gte: windowCutoff }, count: { lt: 10 } },
        data: { count: { increment: 1 } },
      });
      if (throttleUpdate.count !== 1) return { kind: "rate-limited" } as const;

      const created = await tx.faultReport.create({
        data: {
          ...parsed.data,
          clientSubmissionId,
          reference: makeReference(),
          reporterId: actor.id,
          priority: priority.level,
          priorityScore: priority.score,
          priorityFactors: priority.factors,
          updates: { create: { authorId: actor.id, status: "REPORTED", notes: "Fault report submitted." } },
        },
        select: { id: true, reference: true },
      });

      if (evidence) {
        await tx.faultEvidence.create({
          data: {
            faultReportId: created.id,
            uploadedById: actor.id,
            originalName: evidence.originalName,
            mimeType: evidence.mimeType,
            sizeBytes: evidence.sizeBytes,
            data: Buffer.from(evidence.data),
          },
        });
      }

      const activeFaults = await tx.faultReport.findMany({
        where: { waterPointId: currentPoint.id, status: { notIn: ["RESTORED", "REJECTED", "CANCELLED"] } },
        select: { allServiceInterrupted: true },
      });
      const nextStatus = deriveWaterPointStatusFromActiveFaults(activeFaults);
      if (nextStatus && currentPoint.status !== nextStatus) {
        await tx.waterPoint.update({ where: { id: currentPoint.id }, data: { status: nextStatus } });
        await tx.waterPointStatusChange.create({
          data: {
            waterPointId: currentPoint.id,
            previousStatus: currentPoint.status,
            newStatus: nextStatus,
            reason: `Automatically recalculated after fault report ${created.reference}.`,
            changedById: actor.id,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          actorEmail: actor.email,
          action: "FAULT_REPORTED",
          entityType: "FaultReport",
          entityId: created.id,
          metadata: { reference: created.reference, priority: priority.level, priorityScore: priority.score, evidenceAttached: Boolean(evidence) },
        },
      });
      return { kind: "created", id: created.id, reference: created.reference } as const;
    });
  } catch (error) {
    if (clientSubmissionId && isUniqueConstraintError(error)) {
      const existing = await findSubmission(database, clientSubmissionId);
      if (existing?.reporterId === actor.id) {
        return { kind: "already-created", id: existing.id, reference: existing.reference };
      }
    }
    throw error;
  }
}
