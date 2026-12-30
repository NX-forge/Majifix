/* Fault-report Background Sync. Foreground sync remains the fallback. */
const DATABASE = "majifix-offline-drafts";
const SUBMISSION_STORE = "fault-submissions";
const RETRY_DELAYS = [30000, 60000, 120000, 300000, 900000, 3600000];
const LEASE_MS = 120000;

self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 4);
    request.onupgradeneeded = () => {
      const database = request.result;
      const transaction = request.transaction;
      if (!transaction || !database.objectStoreNames.contains(SUBMISSION_STORE)) return;
      const store = transaction.objectStore(SUBMISSION_STORE);
      const cursorRequest = store.openCursor();
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (!cursor) return;
        const record = cursor.value;
        if (!record.evidenceState) {
          cursor.update({ ...record, evidenceState: !record.evidence ? "NONE" : record.state === "SYNCED" ? "UPLOADED" : "PENDING" });
        }
        cursor.continue();
      };
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function completeTransaction(database, storeName, mode, action) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, mode);
    const store = transaction.objectStore(storeName);
    let result;
    action(store, (value) => { result = value; });
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

async function recordsFor(owner) {
  const database = await openDatabase();
  try {
    return await completeTransaction(database, SUBMISSION_STORE, "readonly", (store, done) => {
      const request = store.index("owner").getAll(owner);
      request.onsuccess = () => done(request.result);
      request.onerror = () => { throw request.error; };
    });
  } finally { database.close(); }
}

async function markNeedsAuth(owner) {
  const database = await openDatabase();
  try {
    return await completeTransaction(database, SUBMISSION_STORE, "readwrite", (store, done) => {
      const request = store.index("owner").getAll(owner);
      request.onsuccess = () => {
        const now = Date.now();
        const blocked = request.result.filter((record) => record.state === "PENDING" || (record.state === "SYNCING" && (record.leaseExpiresAt || 0) <= now));
        for (const record of blocked) store.put({ ...record, state: "NEEDS_AUTH", evidenceState: record.evidence ? "PENDING" : "NONE", leaseId: undefined, leaseExpiresAt: undefined, lastError: "Sign in again to resume this report.", updatedAt: now });
        done(blocked.length);
      };
    });
  } finally { database.close(); }
}

async function claim(id, owner) {
  const database = await openDatabase();
  try {
    return await completeTransaction(database, SUBMISSION_STORE, "readwrite", (store, done) => {
      const request = store.get(id);
      request.onsuccess = () => {
        const record = request.result;
        if (!record || record.owner !== owner || record.state !== "PENDING" || (record.nextAttemptAt || 0) > Date.now()) return done(null);
        const now = Date.now();
        const leaseId = crypto.randomUUID();
        const updated = { ...record, state: "SYNCING", evidenceState: record.evidence ? "UPLOADING" : "NONE", attemptCount: record.attemptCount + 1, lastAttemptAt: now, updatedAt: now, leaseId, leaseExpiresAt: now + LEASE_MS };
        const put = store.put(updated);
        put.onsuccess = () => done(updated);
      };
    });
  } finally { database.close(); }
}

async function saveClaimed(claimed, owner, update) {
  const database = await openDatabase();
  try {
    return await completeTransaction(database, SUBMISSION_STORE, "readwrite", (store, done) => {
      const request = store.get(claimed.id);
      request.onsuccess = () => {
        const record = request.result;
        if (!record || record.owner !== owner || record.state !== "SYNCING" || record.leaseId !== claimed.leaseId) return done(false);
        store.put({ ...record, ...update, updatedAt: Date.now(), leaseId: undefined, leaseExpiresAt: undefined });
        done(true);
      };
    });
  } finally { database.close(); }
}

function retryAfter(value, now) {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return now + seconds * 1000;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(now, date) : null;
}

async function submit(owner, record) {
  const now = Date.now();
  try {
    const data = new FormData();
    for (const [key, value] of Object.entries(record.fields)) data.set(key, typeof value === "boolean" ? (value ? "on" : "false") : value);
    if (record.evidence) data.set("evidence", record.evidence.blob, record.evidence.name);
    data.set("clientSubmissionId", record.clientSubmissionId);
    data.set("expectedReporterId", owner);
    const response = await fetch("/api/fault-reports/sync", { method: "POST", body: data, credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(30000) });
    let body = {};
    try { body = await response.json(); } catch { /* Classify a non-JSON response by status. */ }

    if (response.ok && (body.status === "submitted" || body.status === "already-submitted") && body.reportId && body.reference) {
      await saveClaimed(record, owner, { state: "SYNCED", evidenceState: record.evidence ? "UPLOADED" : "NONE", serverReportId: body.reportId, serverReference: body.reference, nextAttemptAt: undefined, lastError: undefined });
      return;
    }
    const message = body.message || `Server returned HTTP ${response.status}.`;
    if (response.status === 401 || response.status === 403 || body.status === "account-mismatch") {
      await saveClaimed(record, owner, { state: "NEEDS_AUTH", evidenceState: record.evidence ? "PENDING" : "NONE", lastError: message, nextAttemptAt: undefined });
      return;
    }
    if (response.status === 408 || response.status === 425 || response.status === 429 || response.status >= 500) {
      const delay = Math.min(3600000, Math.round(RETRY_DELAYS[Math.min(record.attemptCount - 1, RETRY_DELAYS.length - 1)] * (0.8 + Math.random() * 0.4)));
      const target = retryAfter(response.headers.get("retry-after"), now) || now + delay;
      await saveClaimed(record, owner, { state: "PENDING", evidenceState: record.evidence ? "PENDING" : "NONE", lastError: message, nextAttemptAt: target });
      return;
    }
    await saveClaimed(record, owner, { state: "FAILED", evidenceState: record.evidence ? "PENDING" : "NONE", lastError: message, nextAttemptAt: undefined });
  } catch {
    const delay = Math.min(3600000, Math.round(RETRY_DELAYS[Math.min(record.attemptCount - 1, RETRY_DELAYS.length - 1)] * (0.8 + Math.random() * 0.4)));
    await saveClaimed(record, owner, { state: "PENDING", evidenceState: record.evidence ? "PENDING" : "NONE", lastError: "The server could not be reached. The report will be retried.", nextAttemptAt: now + delay });
  }
}

async function synchronize(owner) {
  let sessionResponse;
  try {
    sessionResponse = await fetch("/api/fault-reports/sync", { method: "GET", credentials: "same-origin", cache: "no-store" });
  } catch {
    return;
  }
  let session = {};
  try { session = await sessionResponse.json(); } catch { return; }
  if (sessionResponse.status === 401 || session.status === "account-inactive") {
    await markNeedsAuth(owner);
    const signedOutClients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of signedOutClients) client.postMessage({ type: "fault-report-sync-complete" });
    return;
  }
  // A pending tag from another account must never send that account's payload with the current cookie.
  if (!sessionResponse.ok || session.userId !== owner) return;

  const records = await recordsFor(owner);
  const now = Date.now();
  const expired = records.filter((record) => record.state === "SYNCING" && (record.leaseExpiresAt || 0) <= now);
  for (const record of expired) await saveClaimed(record, owner, { state: "PENDING", evidenceState: record.evidence ? "PENDING" : "NONE", nextAttemptAt: now, lastError: "Previous processing was interrupted; ready to retry." });

  const expiredIds = new Set(expired.map((record) => record.id));
  const pending = records.filter((record) => (record.state === "PENDING" && (record.nextAttemptAt || 0) <= now) || expiredIds.has(record.id));
  for (const record of pending) {
    try {
      const claimed = await claim(record.id, owner);
      if (claimed) await submit(owner, claimed);
    } catch {
      // Keep processing independent records when one IndexedDB item fails.
    }
  }
  const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const client of clients) client.postMessage({ type: "fault-report-sync-complete" });
}

self.addEventListener("sync", (event) => {
  if (typeof event.tag !== "string" || !event.tag.startsWith("fault-reports:")) return;
  const owner = event.tag.slice("fault-reports:".length);
  if (!owner) return;
  event.waitUntil(synchronize(owner));
});
