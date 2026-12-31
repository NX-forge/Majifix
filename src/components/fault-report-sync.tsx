"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { listOfflineFaultSubmissions, resumeOfflineFaultSubmissions, type OfflineFaultSubmission } from "@/lib/offline-drafts";
import { syncPendingFaultReports } from "@/lib/fault-report-sync";

type BackgroundSyncRegistration = ServiceWorkerRegistration & {
  sync?: { register(tag: string): Promise<void> };
};

export function FaultReportSync({ owner }: { owner: string }) {
  const [records, setRecords] = useState<OfflineFaultSubmission[]>([]);
  const [running, setRunning] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [deviceOnline, setDeviceOnline] = useState(true);
  const [lastSyncCheckAt, setLastSyncCheckAt] = useState<number | null>(null);
  const [message, setMessage] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const runningRef = useRef(false);

  const registerBackgroundSync = useCallback(async () => {
    if (!("serviceWorker" in navigator)) return;
    try {
      const registration = await navigator.serviceWorker.ready as BackgroundSyncRegistration;
      await registration.sync?.register(`fault-reports:${owner}`);
    } catch {
      // Foreground events and the retry timer remain the fallback when Background Sync is unavailable.
    }
  }, [owner]);

  const refresh = useCallback(async () => {
    const current = await listOfflineFaultSubmissions(owner);
    setRecords(current);
    setLoaded(true);
    setLoadFailed(false);
    const attempts = current.flatMap((record) => record.lastAttemptAt ? [record.lastAttemptAt] : []);
    if (attempts.length) setLastSyncCheckAt(Math.max(...attempts));
    return current;
  }, [owner]);

  const sync = useCallback(async (manual = false) => {
    if (runningRef.current) return;
    runningRef.current = true;
    setRunning(true);
    try {
      const updated = await syncPendingFaultReports(owner);
      const synced = updated.filter((record) => record.state === "SYNCED");
      setRecords(updated);
      setLoaded(true);
      setLoadFailed(false);
      setLastSyncCheckAt(Date.now());
      window.dispatchEvent(new Event("fault-reports-synced"));
      if (synced.length && manual) setMessage(`Sync complete. ${synced.length} report(s) have server references.`);
      else if (manual) setMessage("Sync checked. Reports that need another attempt remain queued.");
      if (updated.some((record) => record.state === "PENDING")) await registerBackgroundSync();
    } catch (error) {
      setLoaded(true);
      setLoadFailed(true);
      setMessage(error instanceof Error ? error.message : "The offline queue could not be checked.");
    } finally {
      runningRef.current = false;
      setRunning(false);
    }
  }, [owner, registerBackgroundSync]);

  useEffect(() => {
    let active = true;
    const updateDeviceOnline = () => setDeviceOnline(navigator.onLine);
    const requestSync = () => { void sync(); };
    const onVisibility = () => { if (document.visibilityState === "visible") requestSync(); };
    const onWorkerMessage = (event: MessageEvent) => {
      if (event.data?.type === "fault-report-sync-complete") requestSync();
    };
    const onQueued = () => {
      void registerBackgroundSync();
      requestSync();
    };

    updateDeviceOnline();
    window.addEventListener("online", updateDeviceOnline);
    window.addEventListener("offline", updateDeviceOnline);

    void (async () => {
      if ("serviceWorker" in navigator) {
        try { await navigator.serviceWorker.register("/service-worker.js", { scope: "/", updateViaCache: "none" }); } catch { /* Foreground fallback still works. */ }
        navigator.serviceWorker.addEventListener("message", onWorkerMessage);
      }
      try {
        const resumed = await resumeOfflineFaultSubmissions(owner);
        const initial = await refresh();
        if (!active) return;
        if (resumed > 0) setMessage(`${resumed} report(s) resumed after signing in to this account.`);
        if (initial.some((record) => record.state === "PENDING")) await registerBackgroundSync();
        requestSync();
      } catch (error) {
        if (active) {
          setLoaded(true);
          setLoadFailed(true);
          setMessage(error instanceof Error ? error.message : "The offline queue could not be loaded.");
        }
      }
    })();

    window.addEventListener("online", requestSync);
    window.addEventListener("focus", requestSync);
    window.addEventListener("fault-reports-queued", onQueued);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      active = false;
      if (timer.current) clearTimeout(timer.current);
      window.removeEventListener("online", requestSync);
      window.removeEventListener("online", updateDeviceOnline);
      window.removeEventListener("offline", updateDeviceOnline);
      window.removeEventListener("focus", requestSync);
      window.removeEventListener("fault-reports-queued", onQueued);
      document.removeEventListener("visibilitychange", onVisibility);
      if ("serviceWorker" in navigator) navigator.serviceWorker.removeEventListener("message", onWorkerMessage);
    };
  }, [owner, refresh, registerBackgroundSync, sync]);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    const next = records.filter((record) => record.state === "PENDING" && record.nextAttemptAt !== undefined)
      .reduce<number | null>((earliest, record) => earliest === null || record.nextAttemptAt! < earliest ? record.nextAttemptAt! : earliest, null);
    if (next !== null) timer.current = setTimeout(() => void sync(), Math.max(0, next - Date.now()));
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [records, sync]);

  const synced = records.filter((record) => record.state === "SYNCED").slice(0, 3);
  const waiting = records.filter((record) => record.state === "PENDING" || record.state === "SYNCING").length;
  const attention = records.filter((record) => record.state === "FAILED" || record.state === "NEEDS_AUTH").length;
  return (
    <section className="notice" aria-label="Offline report synchronisation" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 16 }}>
      <span role="status" aria-live="polite" style={{ display: "grid", gap: 3 }}>
        <strong>{!loaded ? "Checking local report queue…" : loadFailed ? "Local report queue could not be checked." : running ? "Synchronising fault reports…" : waiting ? `${waiting} report(s) waiting for submission.` : attention ? `${attention} report(s) need attention.` : "No reports are waiting for submission."}</strong>
        <span className="muted">{deviceOnline ? "Network available; the server is checked during synchronisation." : "Offline; reports stay saved on this device until connectivity returns."}</span>
        {lastSyncCheckAt && <span className="muted">Last sync check: {new Date(lastSyncCheckAt).toLocaleString()}.</span>}
        {synced.length > 0 && <span className="muted">Recently submitted: {synced.map((record) => record.serverReference).filter(Boolean).join(", ")}.</span>}
        {message && <span>{message}</span>}
      </span>
      <button type="button" className="btn btn-secondary" disabled={!loaded || loadFailed || running} onClick={() => void sync(true)}>
        {running ? "Synchronising…" : "Synchronise reports"}
      </button>
    </section>
  );
}
