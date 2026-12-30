import { describe, expect, it } from "vitest";
import {
  createOfflineFaultDraft,
  getOfflineFaultDraft,
  listOfflineFaultDrafts,
  normalizeOfflineDraftStorageError,
  OfflineDraftStorageError,
  claimOfflineFaultSubmission,
  getOfflineFaultSubmission,
  listOfflineFaultSubmissions,
  queueOfflineFaultSubmission,
  releaseOfflineFaultSubmission,
  retryOfflineFaultSubmission,
  removeOfflineFaultSubmission,
  resumeOfflineFaultSubmissions,
  removeOfflineFaultDraft,
  saveOfflineFaultDraft,
} from "@/lib/offline-drafts";

describe("offline fault draft storage errors", () => {
  it("identifies quota exhaustion with a user-actionable error", () => {
    const error = normalizeOfflineDraftStorageError(new DOMException("Quota exceeded", "QuotaExceededError"), "Could not save.");
    expect(error).toMatchObject<Partial<OfflineDraftStorageError>>({
      name: "OfflineDraftStorageError",
      reason: "quota",
      message: "Device storage is full. Free some space and try again.",
    });
  });

  it("reports unavailable IndexedDB instead of pretending a draft was saved", async () => {
    expect(typeof indexedDB).toBe("undefined");
    const operations = [
      () => createOfflineFaultDraft({ owner: "account-1", fields: {} }),
      () => getOfflineFaultDraft("draft-1", "account-1"),
      () => listOfflineFaultDrafts("account-1"),
      () => saveOfflineFaultDraft({ id: "draft-1", owner: "account-1", fields: {} }),
      () => removeOfflineFaultDraft("draft-1", "account-1"),
      () => queueOfflineFaultSubmission({ draftId: "draft-1", owner: "account-1", fields: {} }),
      () => getOfflineFaultSubmission("report-1", "account-1"),
      () => listOfflineFaultSubmissions("account-1"),
      () => claimOfflineFaultSubmission("report-1", "account-1"),
      () => releaseOfflineFaultSubmission({ id: "report-1", owner: "account-1", leaseId: "lease", state: "FAILED" }),
      () => retryOfflineFaultSubmission("report-1", "account-1"),
      () => removeOfflineFaultSubmission("report-1", "account-1"),
      () => resumeOfflineFaultSubmissions("account-1"),
    ];

    for (const operation of operations) {
      await expect(operation()).rejects.toMatchObject<Partial<OfflineDraftStorageError>>({
        name: "OfflineDraftStorageError",
        reason: "unavailable",
      });
    }
  });
});
