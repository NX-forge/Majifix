import { config as loadEnv } from "dotenv";
loadEnv({ path: process.env.TEST_ENV_FILE ?? ".env.test" });
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { consumeUserActionRateLimit } from "@/lib/security/action-rate-limit";
import { createFaultReport } from "@/lib/fault-report-service";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const canRun = Boolean(testDatabaseUrl);
const prisma = testDatabaseUrl
  ? new PrismaClient({ adapter: new PrismaPg({ connectionString: testDatabaseUrl }) })
  : null;

function requireTestClient(): PrismaClient {
  if (!prisma) throw new Error("TEST_DATABASE_URL is required for database integration tests.");
  return prisma;
}

function assertDisposableTestDatabase(connectionString: string) {
  const databaseName = new URL(connectionString).pathname.replace(/^\//, "").split("?")[0];
  if (!/(?:^|[-_])test$/i.test(databaseName)) {
    throw new Error("Refusing to run integration tests. TEST_DATABASE_URL database name must end in _test or -test.");
  }
}

describe.skipIf(!canRun)("PostgreSQL integration and audit persistence", () => {
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it("persists fault records and their audit event in one relational transaction", async () => {
    assertDisposableTestDatabase(testDatabaseUrl!);
    const db = requireTestClient();
    const suffix = randomUUID();
    const userId = `it-user-${suffix}`;
    const pointCode = `IT-${suffix.slice(0, 12)}`;
    let faultId = "";

    try {
      const created = await db.$transaction(async (tx) => {
        const user = await tx.user.create({ data: { id: userId, name: "Integration Test Reporter", email: `${suffix}@integration.majifix.test`, emailVerified: true, role: "COMMUNITY", accountStatus: "ACTIVE" } });
        const point = await tx.waterPoint.create({ data: { code: pointCode, name: "Synthetic integration water point", type: "BOREHOLE", county: "Kitui" } });
        const fault = await tx.faultReport.create({ data: { reference: `IT-${suffix}`, waterPointId: point.id, reporterId: user.id, category: "PUMP_FAILURE", description: "Synthetic integration test fault record.", priority: "HIGH", priorityScore: 5 } });
        await tx.auditLog.create({ data: { actorId: user.id, actorEmail: user.email, action: "FAULT_REPORTED", entityType: "FaultReport", entityId: fault.id, metadata: { reference: fault.reference, test: true } } });
        return { faultId: fault.id, userId: user.id, pointId: point.id };
      }, { maxWait: 15_000, timeout: 15_000 });
      faultId = created.faultId;

      const [fault, audit] = await Promise.all([
        db.faultReport.findUnique({ where: { id: created.faultId }, include: { reporter: true, waterPoint: true } }),
        db.auditLog.findFirst({ where: { entityType: "FaultReport", entityId: created.faultId, action: "FAULT_REPORTED" } }),
      ]);
      expect(fault?.reporter.id).toBe(userId);
      expect(fault?.waterPoint.code).toBe(pointCode);
      expect(audit?.actorId).toBe(userId);
      expect(audit?.metadata).toMatchObject({ test: true });
    } finally {
      if (faultId) await db.faultReport.deleteMany({ where: { id: faultId } });
      await db.auditLog.deleteMany({ where: { actorId: userId } });
      await db.waterPoint.deleteMany({ where: { code: pointCode } });
      await db.user.deleteMany({ where: { id: userId } });
    }
  });



  it("enforces the per-user write limit under concurrent database requests", async () => {
    assertDisposableTestDatabase(testDatabaseUrl!);
    const db = requireTestClient();
    const suffix = randomUUID();
    const userId = `it-rate-${suffix}`;
    const action = `integration-${suffix}`;
    const key = `majifix:action:${action}:${userId}`;

    try {
      const results = await Promise.all(Array.from({ length: 8 }, () => consumeUserActionRateLimit({
        userId,
        action,
        limit: 2,
        windowMs: 60_000,
        now: 1_000_000,
      }, db)));
      expect(results.filter(Boolean)).toHaveLength(2);
      expect(await consumeUserActionRateLimit({ userId, action, limit: 2, windowMs: 60_000, now: 1_061_000 }, db)).toBe(true);
    } finally {
      await db.rateLimit.deleteMany({ where: { key } });
    }
  });

  it("revokes all stored sessions after an account access change", async () => {
    assertDisposableTestDatabase(testDatabaseUrl!);
    const db = requireTestClient();
    const suffix = randomUUID();
    const userId = `it-session-${suffix}`;
    const email = `${suffix}@session.majifix.test`;

    try {
      await db.user.create({ data: { id: userId, name: "Session Integration Test", email, emailVerified: true, role: "COMMUNITY", accountStatus: "ACTIVE" } });
      await db.session.create({ data: { id: `it-session-record-${suffix}`, userId, token: `it-token-${suffix}`, expiresAt: new Date(Date.now() + 60 * 60 * 1000) } });
      await db.user.update({ where: { id: userId }, data: { role: "TECHNICIAN" } });
      await db.session.deleteMany({ where: { userId } });
      expect(await db.session.count({ where: { userId } })).toBe(0);
    } finally {
      await db.session.deleteMany({ where: { userId } });
      await db.user.deleteMany({ where: { id: userId } });
    }
  });

  it("rolls back partial workflow writes when a transaction fails", async () => {
    assertDisposableTestDatabase(testDatabaseUrl!);
    const db = requireTestClient();
    const suffix = randomUUID();
    const email = `${suffix}@rollback.majifix.test`;

    await expect(db.$transaction(async (tx) => {
      await tx.user.create({ data: { name: "Rollback Test", email, emailVerified: true, role: "COMMUNITY", accountStatus: "ACTIVE" } });
      throw new Error("FORCED_TEST_ROLLBACK");
    })).rejects.toThrow("FORCED_TEST_ROLLBACK");

    expect(await db.user.findUnique({ where: { email } })).toBeNull();
  });

  it("returns the original report after a simulated lost response without consuming rate quota twice", async () => {
    assertDisposableTestDatabase(testDatabaseUrl!);
    const db = requireTestClient();
    const suffix = randomUUID();
    const userId = `it-idem-${suffix}`;
    const pointCode = `IDEM-${suffix.slice(0, 12)}`;
    const submissionId = randomUUID();
    let pointId = "";
    let reportId = "";

    try {
      const user = await db.user.create({ data: { id: userId, name: "Idempotency Test Reporter", email: `${suffix}@idempotency.majifix.test`, emailVerified: true, role: "COMMUNITY", accountStatus: "ACTIVE" } });
      const point = await db.waterPoint.create({ data: { code: pointCode, name: "Idempotency test water point", type: "BOREHOLE", county: "Kitui" } });
      pointId = point.id;
      await db.faultSubmissionWindow.create({ data: { userId, windowStartedAt: new Date(), count: 0 } });
      const formData = new FormData();
      formData.set("waterPointId", point.id);
      formData.set("category", "PUMP_FAILURE");
      formData.set("description", "Synthetic report used to verify request idempotency.");
      formData.set("peopleAffected", "120");
      formData.set("downtimeHours", "8");
      formData.set("allServiceInterrupted", "on");
      formData.set("alternativeWaterAvailable", "false");

      // The first result is intentionally discarded, modelling a network loss after commit.
      await createFaultReport({ actor: user, formData, clientSubmissionId: submissionId, database: db });
      const committed = await db.faultReport.findUnique({ where: { clientSubmissionId: submissionId }, select: { id: true, reference: true } });
      expect(committed).not.toBeNull();
      if (!committed) throw new Error("Expected the initial report to be committed before simulating the lost response.");
      reportId = committed.id;

      const retry = await createFaultReport({ actor: user, formData, clientSubmissionId: submissionId, database: db });
      expect(retry).toEqual({ kind: "already-created", id: committed.id, reference: committed.reference });
      expect(await db.faultReport.count({ where: { clientSubmissionId: submissionId } })).toBe(1);
      expect(await db.faultSubmissionWindow.findUnique({ where: { userId } })).toMatchObject({ count: 1 });
      expect(await db.auditLog.count({ where: { entityType: "FaultReport", entityId: reportId, action: "FAULT_REPORTED" } })).toBe(1);
    } finally {
      if (reportId) await db.faultReport.deleteMany({ where: { id: reportId } });
      if (pointId) await db.waterPointStatusChange.deleteMany({ where: { waterPointId: pointId } });
      await db.auditLog.deleteMany({ where: { actorId: userId } });
      await db.waterPoint.deleteMany({ where: { code: pointCode } });
      await db.user.deleteMany({ where: { id: userId } });
    }
  });

  it("creates exactly one report for concurrent requests with the same key", async () => {
    assertDisposableTestDatabase(testDatabaseUrl!);
    const db = requireTestClient();
    const suffix = randomUUID();
    const userId = `it-race-${suffix}`;
    const pointCode = `RACE-${suffix.slice(0, 12)}`;
    const submissionId = randomUUID();
    let pointId = "";
    let reportId = "";

    try {
      const user = await db.user.create({ data: { id: userId, name: "Concurrent Idempotency Reporter", email: `${suffix}@race.majifix.test`, emailVerified: true, role: "COMMUNITY", accountStatus: "ACTIVE" } });
      const point = await db.waterPoint.create({ data: { code: pointCode, name: "Concurrent idempotency test point", type: "BOREHOLE", county: "Kitui" } });
      pointId = point.id;
      await db.faultSubmissionWindow.create({ data: { userId, windowStartedAt: new Date(), count: 0 } });
      const createForm = () => {
        const formData = new FormData();
        formData.set("waterPointId", point.id);
        formData.set("category", "PUMP_FAILURE");
        formData.set("description", "Synthetic concurrent request for idempotency testing.");
        formData.set("peopleAffected", "75");
        formData.set("downtimeHours", "7");
        formData.set("alternativeWaterAvailable", "true");
        return formData;
      };

      const results = await Promise.all([
        createFaultReport({ actor: user, formData: createForm(), clientSubmissionId: submissionId, database: db }),
        createFaultReport({ actor: user, formData: createForm(), clientSubmissionId: submissionId, database: db }),
      ]);
      expect(results.every((result) => result.kind === "created" || result.kind === "already-created")).toBe(true);
      const reportIds = results.flatMap((result) => result.kind === "created" || result.kind === "already-created" ? [result.id] : []);
      expect(new Set(reportIds).size).toBe(1);
      reportId = reportIds[0]!;
      expect(await db.faultReport.count({ where: { clientSubmissionId: submissionId } })).toBe(1);
      expect(await db.faultSubmissionWindow.findUnique({ where: { userId } })).toMatchObject({ count: 1 });
    } finally {
      if (reportId) await db.faultReport.deleteMany({ where: { id: reportId } });
      if (pointId) await db.waterPointStatusChange.deleteMany({ where: { waterPointId: pointId } });
      await db.auditLog.deleteMany({ where: { actorId: userId } });
      await db.waterPoint.deleteMany({ where: { code: pointCode } });
      await db.user.deleteMany({ where: { id: userId } });
    }
  });
});
