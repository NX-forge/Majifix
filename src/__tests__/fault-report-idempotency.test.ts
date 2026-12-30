import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createFaultReport } from "@/lib/fault-report-service";

const actor = { id: "reporter-1", email: "reporter@example.test", role: "COMMUNITY" };
const submissionId = "9e488845-dcee-4da6-833d-a481a82f06da";
const original = { id: "fault-1", reference: "MF-2026-ORIGINAL1", reporterId: actor.id };

function databaseStub(overrides: Record<string, unknown> = {}) {
  const database = {
    faultReport: { findUnique: vi.fn() },
    waterPoint: { findFirst: vi.fn() },
    $transaction: vi.fn(),
    ...overrides,
  };
  return database as unknown as PrismaClient;
}

describe("fault report idempotency", () => {
  it("returns the original reference before validation or rate limiting on a retry", async () => {
    const findUnique = vi.fn().mockResolvedValue(original);
    const database = databaseStub({ faultReport: { findUnique } });

    const result = await createFaultReport({ actor, formData: new FormData(), clientSubmissionId: submissionId, database });

    expect(result).toEqual({ kind: "already-created", id: original.id, reference: original.reference });
    expect(findUnique).toHaveBeenCalledTimes(1);
  });

  it("recovers the original report after a concurrent unique-key race", async () => {
    const findUnique = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(original);
    const findPoint = vi.fn().mockResolvedValue({ id: "point-1" });
    const transaction = vi.fn().mockRejectedValue({ code: "P2002" });
    const database = databaseStub({
      faultReport: { findUnique },
      waterPoint: { findFirst: findPoint },
      $transaction: transaction,
    });
    const formData = new FormData();
    formData.set("waterPointId", "point-1");
    formData.set("category", "PUMP_FAILURE");
    formData.set("description", "Synthetic retry that collides with a concurrent commit.");
    formData.set("peopleAffected", "20");
    formData.set("downtimeHours", "3");
    formData.set("alternativeWaterAvailable", "true");

    const result = await createFaultReport({ actor, formData, clientSubmissionId: submissionId, database });

    expect(result).toEqual({ kind: "already-created", id: original.id, reference: original.reference });
    expect(transaction).toHaveBeenCalledOnce();
    expect(findUnique).toHaveBeenCalledTimes(2);
  });

  it("rejects an invalid key before accessing storage", async () => {
    const findUnique = vi.fn();
    const database = databaseStub({ faultReport: { findUnique } });

    const result = await createFaultReport({ actor, formData: new FormData(), clientSubmissionId: "not-a-uuid", database });

    expect(result).toEqual({ kind: "invalid-submission-id" });
    expect(findUnique).not.toHaveBeenCalled();
  });

  it("rechecks current operator assignment before report creation", async () => {
    const findUnique = vi.fn().mockResolvedValue(null);
    const findPoint = vi.fn().mockResolvedValue(null);
    const transaction = vi.fn();
    const database = databaseStub({ faultReport: { findUnique }, waterPoint: { findFirst: findPoint }, $transaction: transaction });
    const formData = new FormData();
    formData.set("waterPointId", "point-no-longer-assigned");
    formData.set("category", "PUMP_FAILURE");
    formData.set("description", "A queued report after the operator assignment changed.");
    formData.set("peopleAffected", "10");
    formData.set("downtimeHours", "2");
    formData.set("allServiceInterrupted", "false");
    formData.set("alternativeWaterAvailable", "true");

    const result = await createFaultReport({
      actor: { id: "operator-1", email: "operator@example.test", role: "OPERATOR" },
      formData,
      clientSubmissionId: submissionId,
      database,
    });

    expect(result).toEqual({ kind: "missing" });
    expect(findPoint).toHaveBeenCalledWith({ where: { id: "point-no-longer-assigned", operatorId: "operator-1" }, select: { id: true } });
    expect(transaction).not.toHaveBeenCalled();
  });

  it("does not create a second evidence attachment when the report response is retried", async () => {
    const point = { id: "point-1", operatorId: null, servesSchool: false, servesHealthFacility: false, status: "OPERATIONAL" };
    const evidenceCreate = vi.fn().mockResolvedValue({ id: "evidence-1" });
    const originalReport = { id: "fault-1", reference: "MF-2026-ORIGINAL1", reporterId: actor.id };
    const tx = {
      waterPoint: { findFirst: vi.fn().mockResolvedValue(point), update: vi.fn() },
      faultReport: {
        findUnique: vi.fn().mockResolvedValue(null),
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: originalReport.id, reference: originalReport.reference }),
        findMany: vi.fn().mockResolvedValue([]),
      },
      faultSubmissionWindow: {
        upsert: vi.fn().mockResolvedValue({}),
        updateMany: vi.fn().mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 }),
      },
      faultEvidence: { create: evidenceCreate },
      waterPointStatusChange: { create: vi.fn() },
      auditLog: { create: vi.fn() },
    };
    const findUnique = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(originalReport);
    const transaction = vi.fn(async (work: (value: typeof tx) => Promise<unknown>) => work(tx));
    const database = databaseStub({ faultReport: { findUnique }, waterPoint: { findFirst: vi.fn().mockResolvedValue(point) }, $transaction: transaction });
    const formData = new FormData();
    formData.set("waterPointId", point.id);
    formData.set("category", "PUMP_FAILURE");
    formData.set("description", "The attached PDF is part of an offline report retry.");
    formData.set("peopleAffected", "12");
    formData.set("downtimeHours", "2");
    formData.set("allServiceInterrupted", "false");
    formData.set("alternativeWaterAvailable", "true");
    formData.set("evidence", new File(["%PDF-1.7 evidence"], "report.pdf", { type: "application/pdf" }));

    const first = await createFaultReport({ actor, formData, clientSubmissionId: submissionId, database });
    const retry = await createFaultReport({ actor, formData, clientSubmissionId: submissionId, database });

    expect(first).toEqual({ kind: "created", id: originalReport.id, reference: originalReport.reference });
    expect(retry).toEqual({ kind: "already-created", id: originalReport.id, reference: originalReport.reference });
    expect(evidenceCreate).toHaveBeenCalledOnce();
    expect(transaction).toHaveBeenCalledOnce();
  });
});
