export type OfflineFaultDraft = {
  id: string;
  owner: string;
  savedAt: number;
  fields: Record<string, string | boolean>;
  evidence?: { name: string; type: string; blob: Blob };
};

const DATABASE = "majifix-offline-drafts";
const STORE = "fault-reports";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open offline storage."));
  });
}

export async function saveOfflineFaultDraft(draft: OfflineFaultDraft): Promise<void> {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE, "readwrite");
    transaction.objectStore(STORE).put(draft);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Could not save offline draft."));
    transaction.onabort = () => reject(transaction.error ?? new Error("Offline draft storage is unavailable."));
  });
  database.close();
}

export async function loadOfflineFaultDraft(owner: string): Promise<OfflineFaultDraft | null> {
  const database = await openDatabase();
  const draft = await new Promise<OfflineFaultDraft | null>((resolve, reject) => {
    const request = database.transaction(STORE, "readonly").objectStore(STORE).get(owner);
    request.onsuccess = () => resolve((request.result as OfflineFaultDraft | undefined) ?? null);
    request.onerror = () => reject(request.error ?? new Error("Could not read offline draft."));
  });
  database.close();
  return draft;
}

export async function removeOfflineFaultDraft(owner: string): Promise<void> {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE, "readwrite");
    transaction.objectStore(STORE).delete(owner);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Could not remove offline draft."));
  });
  database.close();
}
