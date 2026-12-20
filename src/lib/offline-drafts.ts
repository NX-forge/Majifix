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
  fields: OfflineFaultFields;
  evidence?: OfflineFaultEvidence;
};

const DATABASE = "majifix-offline-drafts";
const STORE = "fault-reports";
const OWNER_INDEX = "owner";
const DATABASE_VERSION = 2;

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
          });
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
  operation: (store: IDBObjectStore, transaction: IDBTransaction, resolve: (value: T) => void, reject: (error: unknown) => void) => void,
): Promise<T> {
  return openDatabase().then((database) => new Promise<T>((resolve, reject) => {
    let transaction: IDBTransaction;
    let result: T;
    let hasResult = false;
    let operationError: unknown;
    try {
      transaction = database.transaction(STORE, mode);
      operation(transaction.objectStore(STORE), transaction, (value) => {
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
    fields: input.fields,
    ...(input.evidence ? { evidence: input.evidence } : {}),
  };
  await runTransaction<void>("readwrite", (store, _transaction, resolve) => {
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
  return runTransaction<OfflineFaultDraft | null>("readwrite", (store, _transaction, resolve, reject) => {
    const request = store.get(input.id);
    request.onsuccess = () => {
      const existing = request.result as OfflineFaultDraft | undefined;
      if (!existing || existing.owner !== input.owner) {
        resolve(null);
        return;
      }
      const updated: OfflineFaultDraft = {
        ...existing,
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
  return runTransaction<OfflineFaultDraft | null>("readonly", (store, _transaction, resolve, reject) => {
    const request = store.get(id);
    request.onsuccess = () => {
      const draft = request.result as OfflineFaultDraft | undefined;
      resolve(draft?.owner === owner ? draft : null);
    };
    request.onerror = () => reject(request.error);
  });
}

export async function listOfflineFaultDrafts(owner: string): Promise<OfflineFaultDraft[]> {
  return runTransaction<OfflineFaultDraft[]>("readonly", (store, _transaction, resolve, reject) => {
    const request = store.index(OWNER_INDEX).getAll(owner);
    request.onsuccess = () => resolve((request.result as OfflineFaultDraft[]).sort((a, b) => b.updatedAt - a.updatedAt));
    request.onerror = () => reject(request.error);
  });
}

export async function removeOfflineFaultDraft(id: string, owner: string): Promise<boolean> {
  return runTransaction<boolean>("readwrite", (store, _transaction, resolve, reject) => {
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
