export type OfflineFaultFields = Record<string, string | boolean>;

export type OfflineFaultEvidence = {
  name: string;
  type: string;
  lastModified: number;
  blob: Blob;
};

export type OfflineFaultDraft = {
  id: string;
  owner: string;
  createdAt: number;
  updatedAt: number;
  state: "DRAFT";
  fields: OfflineFaultFields;
  evidence?: OfflineFaultEvidence;
};

export type OfflineFaultSubmissionState = "PENDING" | "SYNCING" | "SYNCED" | "FAILED" | "NEEDS_AUTH";
export type OfflineFaultEvidenceState = "NONE" | "PENDING" | "UPLOADING" | "UPLOADED";
export type OfflineFaultSubmission = Omit<OfflineFaultDraft, "state"> & {
  clientSubmissionId: string;
  state: OfflineFaultSubmissionState;
  evidenceState: OfflineFaultEvidenceState;
  attemptCount: number;
  lastAttemptAt: number | null;
  lastError?: string;
  nextAttemptAt?: number;
  serverReference?: string;
  serverReportId?: string;
  leaseId?: string;
  leaseExpiresAt?: number;
};

const DATABASE = "majifix-offline-drafts";
const STORE = "fault-reports";
const OWNER_INDEX = "owner";
const SUBMISSION_STORE = "fault-submissions";
const STATE_INDEX = "state";
const DATABASE_VERSION = 4;
const PROCESSING_LEASE_MS = 2 * 60 * 1000;

export class OfflineDraftStorageError extends Error {
  readonly reason: "unavailable" | "quota" | "blocked" | "unknown";

  constructor(message: string, reason: OfflineDraftStorageError["reason"], options?: ErrorOptions) {
    super(message, options);
    this.name = "OfflineDraftStorageError";
    this.reason = reason;
  }
}

export function normalizeOfflineDraftStorageError(error: unknown, fallback: string): OfflineDraftStorageError {
  if (error instanceof OfflineDraftStorageError) return error;
  const name = error instanceof DOMException ? error.name : "";
  if (name === "QuotaExceededError") return new OfflineDraftStorageError("Device storage is full. Free some space and try again.", "quota", { cause: error });
  if (name === "SecurityError" || typeof indexedDB === "undefined") {
    return new OfflineDraftStorageError("Offline storage is unavailable in this browser.", "unavailable", { cause: error });
  }
  return new OfflineDraftStorageError(fallback, "unknown", { cause: error });
}

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new OfflineDraftStorageError("Offline storage is unavailable in this browser.", "unavailable"));
  }

  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DATABASE, DATABASE_VERSION);
    } catch (error) {
      reject(normalizeOfflineDraftStorageError(error, "Could not open offline storage."));
      return;
    }

    request.onupgradeneeded = () => {
      const database = request.result;
      const transaction = request.transaction;
      if (!transaction) return;

      const store = database.objectStoreNames.contains(STORE)
        ? transaction.objectStore(STORE)
        : database.createObjectStore(STORE, { keyPath: "id" });
      if (!store.indexNames.contains(OWNER_INDEX)) store.createIndex(OWNER_INDEX, "owner", { unique: false });

      const submissions = database.objectStoreNames.contains(SUBMISSION_STORE)
        ? transaction.objectStore(SUBMISSION_STORE)
        : database.createObjectStore(SUBMISSION_STORE, { keyPath: "id" });
      if (!submissions.indexNames.contains(OWNER_INDEX)) submissions.createIndex(OWNER_INDEX, "owner", { unique: false });
      if (!submissions.indexNames.contains(STATE_INDEX)) submissions.createIndex(STATE_INDEX, "state", { unique: false });

      // Keep existing one-per-account drafts, giving them stable IDs and timestamps.
      const cursorRequest = store.openCursor();
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (!cursor) return;
        const value = cursor.value as Partial<OfflineFaultDraft> & { savedAt?: number };
        const timestamp = value.updatedAt ?? value.savedAt ?? Date.now();
        const owner = value.owner ?? String(value.id ?? "");
        const legacy = !value.createdAt || !value.updatedAt || value.id === owner;
        if (legacy) {
          cursor.update({
            ...value,
            id: crypto.randomUUID(),
            owner,
            createdAt: value.createdAt ?? timestamp,
            updatedAt: timestamp,
            state: "DRAFT",
          });
        } else if (value.state !== "DRAFT") {
          cursor.update({ ...value, state: "DRAFT" });
        }
        cursor.continue();
      };

      const submissionCursor = submissions.openCursor();
      submissionCursor.onsuccess = () => {
        const cursor = submissionCursor.result;
        if (!cursor) return;
        const record = cursor.value as Partial<OfflineFaultSubmission>;
        if (!record.evidenceState) {
          const evidenceState: OfflineFaultEvidenceState = !record.evidence
            ? "NONE"
            : record.state === "SYNCED" ? "UPLOADED" : "PENDING";
          cursor.update({ ...record, evidenceState });
        }
        cursor.continue();
      };
    };

    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () => reject(normalizeOfflineDraftStorageError(request.error, "Could not open offline storage."));
    request.onblocked = () => reject(new OfflineDraftStorageError("Offline storage is busy in another tab. Close other MajiFix tabs and try again.", "blocked"));
  });
}

function runTransaction<T>(
  mode: IDBTransactionMode,
  operation: (stores: Record<string, IDBObjectStore>, transaction: IDBTransaction, resolve: (value: T) => void, reject: (error: unknown) => void) => void,
  storeNames: string[] = [STORE],
): Promise<T> {
  return openDatabase().then((database) => new Promise<T>((resolve, reject) => {
    let transaction: IDBTransaction;
    let result: T;
    let hasResult = false;
    let operationError: unknown;
    try {
      transaction = database.transaction(storeNames, mode);
      const stores = Object.fromEntries(storeNames.map((name) => [name, transaction.objectStore(name)]));
      operation(stores, transaction, (value) => {
        result = value;
        hasResult = true;
      }, (error) => {
        operationError = error;
        try { transaction.abort(); } catch { /* The transaction may already be aborting. */ }
      });
    } catch (error) {
      database.close();
      reject(normalizeOfflineDraftStorageError(error, "Offline storage is unavailable."));
      return;
    }
    transaction.onerror = () => { operationError ??= transaction.error; };
    transaction.onabort = () => {
      database.close();
      reject(normalizeOfflineDraftStorageError(operationError ?? transaction.error, "Offline storage could not complete the change."));
    };
    transaction.oncomplete = () => {
      database.close();
      if (operationError) reject(normalizeOfflineDraftStorageError(operationError, "Offline storage could not complete the change."));
      else if (hasResult) resolve(result);
      else reject(new OfflineDraftStorageError("Offline storage completed without confirming the change.", "unknown"));
    };
  }));
}

export async function createOfflineFaultDraft(input: {
  owner: string;
  fields: OfflineFaultFields;
  evidence?: OfflineFaultEvidence;
}): Promise<OfflineFaultDraft> {
  const now = Date.now();
  const draft: OfflineFaultDraft = {
    id: crypto.randomUUID(),
    owner: input.owner,
    createdAt: now,
    updatedAt: now,
    state: "DRAFT",
    fields: input.fields,
    ...(input.evidence ? { evidence: input.evidence } : {}),
  };
  await runTransaction<void>("readwrite", (stores, _transaction, resolve) => {
    const store = stores[STORE];
    const request = store.add(draft);
    request.onsuccess = () => resolve();
  });
  return draft;
}

export async function saveOfflineFaultDraft(input: {
  id: string;
  owner: string;
  fields: OfflineFaultFields;
  /** Omit to retain current evidence; pass null only when explicitly clearing it. */
  evidence?: OfflineFaultEvidence | null;
}): Promise<OfflineFaultDraft | null> {
  return runTransaction<OfflineFaultDraft | null>("readwrite", (stores, _transaction, resolve, reject) => {
    const store = stores[STORE];
    const request = store.get(input.id);
    request.onsuccess = () => {
      const existing = request.result as OfflineFaultDraft | undefined;
      if (!existing || existing.owner !== input.owner) {
        resolve(null);
        return;
      }
      const updated: OfflineFaultDraft = {
        ...existing,
        state: "DRAFT",
        fields: input.fields,
        updatedAt: Date.now(),
        ...(input.evidence === undefined
          ? (existing.evidence ? { evidence: existing.evidence } : {})
          : input.evidence ? { evidence: input.evidence } : { evidence: undefined }),
      };
      const put = store.put(updated);
      put.onsuccess = () => resolve(updated);
      put.onerror = () => reject(put.error);
    };
    request.onerror = () => reject(request.error);
  });
}

export async function getOfflineFaultDraft(id: string, owner: string): Promise<OfflineFaultDraft | null> {
  return runTransaction<OfflineFaultDraft | null>("readonly", (stores, _transaction, resolve, reject) => {
    const store = stores[STORE];
    const request = store.get(id);
    request.onsuccess = () => {
      const draft = request.result as OfflineFaultDraft | undefined;
      resolve(draft?.owner === owner ? draft : null);
    };
    request.onerror = () => reject(request.error);
  });
}

export async function listOfflineFaultDrafts(owner: string): Promise<OfflineFaultDraft[]> {
  return runTransaction<OfflineFaultDraft[]>("readonly", (stores, _transaction, resolve, reject) => {
    const store = stores[STORE];
    const request = store.index(OWNER_INDEX).getAll(owner);
    request.onsuccess = () => resolve((request.result as OfflineFaultDraft[]).sort((a, b) => b.updatedAt - a.updatedAt));
    request.onerror = () => reject(request.error);
  });
}

export async function removeOfflineFaultDraft(id: string, owner: string): Promise<boolean> {
  return runTransaction<boolean>("readwrite", (stores, _transaction, resolve, reject) => {
    const store = stores[STORE];
    const request = store.get(id);
    request.onsuccess = () => {
      const draft = request.result as OfflineFaultDraft | undefined;
      if (!draft || draft.owner !== owner) {
        resolve(false);
        return;
      }
      const deletion = store.delete(id);
      deletion.onsuccess = () => resolve(true);
      deletion.onerror = () => reject(deletion.error);
    };
    request.onerror = () => reject(request.error);
  });
}

/** Atomically moves a saved draft into the persistent outbox. */
export async function queueOfflineFaultSubmission(input: {
  draftId: string;
  owner: string;
  fields: OfflineFaultFields;
  evidence?: OfflineFaultEvidence | null;
}): Promise<OfflineFaultSubmission | null> {
  return runTransaction<OfflineFaultSubmission | null>("readwrite", (stores, _transaction, resolve, reject) => {
    const drafts = stores[STORE];
    const submissions = stores[SUBMISSION_STORE];
    const request = drafts.get(input.draftId);
    request.onsuccess = () => {
      const draft = request.result as OfflineFaultDraft | undefined;
      if (!draft || draft.owner !== input.owner) return resolve(null);
      const now = Date.now();
      const submission: OfflineFaultSubmission = {
        ...draft,
        fields: input.fields,
        evidence: input.evidence === undefined ? draft.evidence : input.evidence ?? undefined,
        updatedAt: now,
        clientSubmissionId: crypto.randomUUID(),
        state: "PENDING",
        evidenceState: draft.evidence || input.evidence ? "PENDING" : "NONE",
        attemptCount: 0,
        lastAttemptAt: null,
      };
      const add = submissions.add(submission);
      add.onsuccess = () => {
        const deletion = drafts.delete(draft.id);
        deletion.onsuccess = () => resolve(submission);
        deletion.onerror = () => reject(deletion.error);
      };
      add.onerror = () => reject(add.error);
    };
    request.onerror = () => reject(request.error);
  }, [STORE, SUBMISSION_STORE]);
}

export async function getOfflineFaultSubmission(id: string, owner: string): Promise<OfflineFaultSubmission | null> {
  return runTransaction<OfflineFaultSubmission | null>("readonly", (stores, _transaction, resolve, reject) => {
    const request = stores[SUBMISSION_STORE].get(id);
    request.onsuccess = () => {
      const submission = request.result as OfflineFaultSubmission | undefined;
      resolve(submission?.owner === owner ? submission : null);
    };
    request.onerror = () => reject(request.error);
  }, [SUBMISSION_STORE]);
}

/** Expired claims are returned to PENDING so a crash never strands a submission. */
export async function listOfflineFaultSubmissions(owner: string): Promise<OfflineFaultSubmission[]> {
  return runTransaction<OfflineFaultSubmission[]>("readwrite", (stores, _transaction, resolve, reject) => {
    const index = stores[SUBMISSION_STORE].index(OWNER_INDEX);
    const request = index.getAll(owner);
    request.onsuccess = () => {
      const now = Date.now();
      const records = request.result as OfflineFaultSubmission[];
      const recovered = records.map((record) => record.state === "SYNCING" && (record.leaseExpiresAt ?? 0) <= now
        ? { ...record, state: "PENDING" as const, evidenceState: record.evidence ? "PENDING" as const : "NONE" as const, leaseId: undefined, leaseExpiresAt: undefined, lastError: "Previous processing was interrupted; ready to retry.", nextAttemptAt: now }
        : record);
      for (const record of recovered) if (record.state === "PENDING" && records.find((item) => item.id === record.id)?.state === "SYNCING") stores[SUBMISSION_STORE].put(record);
      resolve(recovered.sort((a, b) => b.updatedAt - a.updatedAt));
    };
    request.onerror = () => reject(request.error);
  }, [SUBMISSION_STORE]);
}

export async function claimOfflineFaultSubmission(id: string, owner: string): Promise<OfflineFaultSubmission | null> {
  return runTransaction<OfflineFaultSubmission | null>("readwrite", (stores, _transaction, resolve, reject) => {
    const store = stores[SUBMISSION_STORE];
    const request = store.get(id);
    request.onsuccess = () => {
      const record = request.result as OfflineFaultSubmission | undefined;
      if (!record || record.owner !== owner || record.state !== "PENDING" || (record.nextAttemptAt ?? 0) > Date.now()) return resolve(null);
      const now = Date.now();
      const claimed: OfflineFaultSubmission = { ...record, state: "SYNCING", evidenceState: record.evidence ? "UPLOADING" : "NONE", attemptCount: record.attemptCount + 1, lastAttemptAt: now, updatedAt: now, leaseId: crypto.randomUUID(), leaseExpiresAt: now + PROCESSING_LEASE_MS };
      const put = store.put(claimed);
      put.onsuccess = () => resolve(claimed);
      put.onerror = () => reject(put.error);
    };
    request.onerror = () => reject(request.error);
  }, [SUBMISSION_STORE]);
}

export async function completeOfflineFaultSubmission(input: { id: string; owner: string; leaseId: string; reportId: string; reference: string }): Promise<boolean> {
  return runTransaction<boolean>("readwrite", (stores, _transaction, resolve, reject) => {
    const store = stores[SUBMISSION_STORE];
    const request = store.get(input.id);
    request.onsuccess = () => {
      const record = request.result as OfflineFaultSubmission | undefined;
      if (!record || record.owner !== input.owner || record.state !== "SYNCING" || record.leaseId !== input.leaseId) return resolve(false);
      const updated: OfflineFaultSubmission = {
        ...record,
        state: "SYNCED",
        evidenceState: record.evidence ? "UPLOADED" : "NONE",
        serverReportId: input.reportId,
        serverReference: input.reference,
        updatedAt: Date.now(),
        leaseId: undefined,
        leaseExpiresAt: undefined,
        nextAttemptAt: undefined,
        lastError: undefined,
      };
      const put = store.put(updated);
      put.onsuccess = () => resolve(true);
      put.onerror = () => reject(put.error);
    };
    request.onerror = () => reject(request.error);
  }, [SUBMISSION_STORE]);
}

export async function releaseOfflineFaultSubmission(input: { id: string; owner: string; leaseId: string; state: "PENDING" | "FAILED" | "NEEDS_AUTH"; error?: string; nextAttemptAt?: number }): Promise<boolean> {
  return runTransaction<boolean>("readwrite", (stores, _transaction, resolve, reject) => {
    const store = stores[SUBMISSION_STORE];
    const request = store.get(input.id);
    request.onsuccess = () => {
      const record = request.result as OfflineFaultSubmission | undefined;
      if (!record || record.owner !== input.owner || record.state !== "SYNCING" || record.leaseId !== input.leaseId) return resolve(false);
      const updated = { ...record, state: input.state, evidenceState: record.evidence ? "PENDING" : "NONE", updatedAt: Date.now(), leaseId: undefined, leaseExpiresAt: undefined, nextAttemptAt: input.nextAttemptAt, ...(input.error ? { lastError: input.error } : {}) };
      const put = store.put(updated);
      put.onsuccess = () => resolve(true);
      put.onerror = () => reject(put.error);
    };
    request.onerror = () => reject(request.error);
  }, [SUBMISSION_STORE]);
}

/** Resume reports blocked by an expired session only when that same account is authenticated again. */
export async function resumeOfflineFaultSubmissions(owner: string): Promise<number> {
  return runTransaction<number>("readwrite", (stores, _transaction, resolve, reject) => {
    const store = stores[SUBMISSION_STORE];
    const request = store.index(OWNER_INDEX).getAll(owner);
    request.onsuccess = () => {
      const needsAuth = (request.result as OfflineFaultSubmission[]).filter((record) => record.state === "NEEDS_AUTH");
      const now = Date.now();
      for (const record of needsAuth) {
        store.put({ ...record, state: "PENDING", evidenceState: record.evidence ? "PENDING" : "NONE", nextAttemptAt: now, lastError: undefined, updatedAt: now });
      }
      resolve(needsAuth.length);
    };
    request.onerror = () => reject(request.error);
  }, [SUBMISSION_STORE]);
}

export async function retryOfflineFaultSubmission(id: string, owner: string): Promise<boolean> {
  return runTransaction<boolean>("readwrite", (stores, _transaction, resolve, reject) => {
    const store = stores[SUBMISSION_STORE];
    const request = store.get(id);
    request.onsuccess = () => {
      const record = request.result as OfflineFaultSubmission | undefined;
      if (!record || record.owner !== owner || (record.state !== "FAILED" && record.state !== "NEEDS_AUTH")) return resolve(false);
      const put = store.put({ ...record, state: "PENDING", updatedAt: Date.now(), nextAttemptAt: Date.now(), lastError: undefined });
      put.onsuccess = () => resolve(true);
      put.onerror = () => reject(put.error);
    };
    request.onerror = () => reject(request.error);
  }, [SUBMISSION_STORE]);
}

export async function removeOfflineFaultSubmission(id: string, owner: string): Promise<boolean> {
  return runTransaction<boolean>("readwrite", (stores, _transaction, resolve, reject) => {
    const store = stores[SUBMISSION_STORE];
    const request = store.get(id);
    request.onsuccess = () => {
      const record = request.result as OfflineFaultSubmission | undefined;
      if (!record || record.owner !== owner || record.state === "SYNCING") return resolve(false);
      const deletion = store.delete(id);
      deletion.onsuccess = () => resolve(true);
      deletion.onerror = () => reject(deletion.error);
    };
    request.onerror = () => reject(request.error);
  }, [SUBMISSION_STORE]);
}
