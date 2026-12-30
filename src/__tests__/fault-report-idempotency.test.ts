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
});
