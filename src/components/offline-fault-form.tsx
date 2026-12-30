"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  createOfflineFaultDraft,
  getOfflineFaultDraft,
  listOfflineFaultDrafts,
  OfflineDraftStorageError,
  removeOfflineFaultDraft,
  listOfflineFaultSubmissions,
  queueOfflineFaultSubmission,
  retryOfflineFaultSubmission,
  removeOfflineFaultSubmission,
  saveOfflineFaultDraft,
  type OfflineFaultDraft,
  type OfflineFaultEvidence,
  type OfflineFaultFields,
  type OfflineFaultSubmission,
} from "@/lib/offline-drafts";
import { faultReportSchema } from "@/lib/validators";
import { validateFaultEvidence } from "@/lib/fault-evidence";
import Link from "next/link";

const FIELD_NAMES = [
  "waterPointId",
  "category",
  "peopleAffected",
  "downtimeHours",
  "description",
  "allServiceInterrupted",
  "alternativeWaterAvailable",
] as const;

function errorMessage(error: unknown): string {
  if (error instanceof OfflineDraftStorageError && error.reason === "quota") return "Device storage is full. Free some space and try saving again.";
  if (error instanceof Error) return error.message;
  return "Offline draft storage is unavailable. Your changes may not have been saved.";
}

function formatSavedAt(value: number): string {
  return new Date(value).toLocaleString();
}

const submissionStatusLabels: Record<OfflineFaultSubmission["state"], string> = {
  PENDING: "Pending · Waiting for submission",
  SYNCING: "Syncing · Submitting report",
  SYNCED: "Synced · Successfully submitted",
  FAILED: "Failed · Submission needs attention",
  NEEDS_AUTH: "Needs sign-in · Sign in to continue synchronisation",
};

export function OfflineFaultForm({ owner, action, children }: { owner: string; action: (data: FormData) => void | Promise<void>; children: ReactNode }) {
  const formRef = useRef<HTMLFormElement>(null);
  const activeDraftId = useRef<string | null>(null);
  const saveChain = useRef<Promise<void>>(Promise.resolve());
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirty = useRef(false);
  const [online, setOnline] = useState(true);
  const [message, setMessage] = useState("");
  const [drafts, setDrafts] = useState<OfflineFaultDraft[]>([]);
  const [submissions, setSubmissions] = useState<OfflineFaultSubmission[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function refreshDrafts() {
    const saved = await listOfflineFaultDrafts(owner);
    setDrafts(saved);
    return saved;
  }

  async function refreshSubmissions() {
    const queued = await listOfflineFaultSubmissions(owner);
    setSubmissions(queued);
    return queued;
  }

  function applyDraft(draft: OfflineFaultDraft) {
    const form = formRef.current;
    if (!form) return;
    for (const [name, value] of Object.entries(draft.fields)) {
      const control = form.elements.namedItem(name);
      if (control instanceof HTMLInputElement && control.type === "checkbox") control.checked = value === true;
      else if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement || control instanceof HTMLSelectElement) control.value = String(value);
    }
    const evidenceInput = form.elements.namedItem("evidence");
    if (evidenceInput instanceof HTMLInputElement) {
      evidenceInput.value = "";
      if (draft.evidence) {
        try {
          const transfer = new DataTransfer();
          transfer.items.add(new File([draft.evidence.blob], draft.evidence.name, { type: draft.evidence.type, lastModified: draft.evidence.lastModified }));
          evidenceInput.files = transfer.files;
        } catch {
          setMessage("Draft fields were restored. This browser could not restore the saved evidence file input; the stored file is still saved on this device.");
        }
      }
    }
    activeDraftId.current = draft.id;
    setSelectedId(draft.id);
    dirty.current = false;
    setMessage(`Draft restored. Last saved ${formatSavedAt(draft.updatedAt)}.`);
  }

  async function loadDraft(id: string) {
    try {
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
      if (dirty.current) await saveDraft();
      await saveChain.current;
      const draft = await getOfflineFaultDraft(id, owner);
      if (!draft) {
        await refreshDrafts();
        setMessage("That draft is no longer available on this device.");
        return;
      }
      applyDraft(draft);
    } catch (error) {
      setMessage(errorMessage(error));
    }
  }

  function readFields(): OfflineFaultFields {
    const form = formRef.current;
    if (!form) return {};
    const data = new FormData(form);
    const fields: OfflineFaultFields = {};
    for (const name of FIELD_NAMES) {
      const control = form.elements.namedItem(name);
      fields[name] = control instanceof HTMLInputElement && control.type === "checkbox"
        ? control.checked
        : String(data.get(name) ?? "");
    }
    return fields;
  }

  function readEvidence(): OfflineFaultEvidence | undefined {
    const value = new FormData(formRef.current ?? undefined).get("evidence");
    if (!(value instanceof File) || value.size === 0) return undefined;
    return { name: value.name, type: value.type, lastModified: value.lastModified, blob: value };
  }

  function saveDraft(evidenceOverride?: OfflineFaultEvidence | null): Promise<void> {
    const fields = readFields();
    const evidence = evidenceOverride === undefined ? readEvidence() : evidenceOverride;
    setSaving(true);
    const operation = saveChain.current.then(async () => {
      let draft: OfflineFaultDraft | null;
      if (activeDraftId.current) {
        draft = await saveOfflineFaultDraft({ id: activeDraftId.current, owner, fields, evidence });
      } else {
        draft = await createOfflineFaultDraft({ owner, fields, evidence: evidence ?? undefined });
      }
      if (!draft) throw new Error("This draft is no longer available. Start a new draft and try again.");
      activeDraftId.current = draft.id;
      setSelectedId(draft.id);
      dirty.current = false;
      await refreshDrafts();
      setMessage(`Draft saved on this device at ${formatSavedAt(draft.updatedAt)}.`);
    }).catch((error: unknown) => {
      setMessage(errorMessage(error));
      throw error;
    }).finally(() => setSaving(false));
    saveChain.current = operation.catch(() => undefined);
    return operation;
  }

  function scheduleSave() {
    dirty.current = true;
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    debounceTimer.current = setTimeout(() => {
      void saveDraft().catch(() => undefined);
    }, 250);
  }

  async function startNewDraft() {
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    try {
      if (dirty.current) await saveDraft();
      await saveChain.current;
      formRef.current?.reset();
      activeDraftId.current = null;
      setSelectedId(null);
      dirty.current = false;
      setMessage("New draft started. Your other drafts remain saved on this device.");
    } catch {
      // Keep the current form and draft selected when persistence fails.
    }
  }

  async function deleteDraft(id: string) {
    try {
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
      await saveChain.current;
      const deleted = await removeOfflineFaultDraft(id, owner);
      if (!deleted) {
        setMessage("That draft is no longer available on this device.");
        return;
      }
      const wasOpen = activeDraftId.current === id;
      const remaining = await refreshDrafts();
      if (wasOpen) {
        if (remaining[0]) applyDraft(remaining[0]);
        else {
          formRef.current?.reset();
          activeDraftId.current = null;
          setSelectedId(null);
          dirty.current = false;
        }
      }
      setMessage("Draft deleted from this device.");
    } catch (error) {
      setMessage(errorMessage(error));
    }
  }

  useEffect(() => {
    const updateOnline = () => setOnline(navigator.onLine);
    const updateSubmissions = () => { void listOfflineFaultSubmissions(owner).then(setSubmissions).catch((error: unknown) => setMessage(errorMessage(error))); };
    updateOnline();
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);
    window.addEventListener("fault-reports-synced", updateSubmissions);
    let active = true;
    void listOfflineFaultDrafts(owner).then((saved) => {
      if (!active) return;
      setDrafts(saved);
      if (saved[0]) applyDraft(saved[0]);
    }).catch((error: unknown) => {
      if (active) setMessage(errorMessage(error));
    });
    void listOfflineFaultSubmissions(owner).then((queued) => {
      if (active) setSubmissions(queued);
    }).catch((error: unknown) => {
      if (active) setMessage(errorMessage(error));
    });
    return () => {
      active = false;
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
      window.removeEventListener("fault-reports-synced", updateSubmissions);
    };
  }, [owner]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    if (!navigator.onLine) {
      event.preventDefault();
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
      try {
        const fields = readFields();
        const normalized = {
          ...fields,
          alternativeWaterAvailable: fields.alternativeWaterAvailable === true || fields.alternativeWaterAvailable === "true",
        };
        const validation = faultReportSchema.safeParse(normalized);
        if (!validation.success) {
          setMessage(validation.error.issues.map((issue) => issue.message).join(" "));
          return;
        }
        const file = new FormData(formRef.current ?? undefined).get("evidence");
        try {
          await validateFaultEvidence(file);
        } catch (error) {
          const code = error instanceof Error ? error.message : "";
          setMessage(code === "EVIDENCE_TOO_LARGE" ? "The evidence file must be 4 MB or smaller." : code === "EVIDENCE_EMPTY" ? "The selected evidence file is empty. Remove it or choose another file." : "Evidence must be a genuine JPEG, PNG, WebP or PDF file.");
          return;
        }
        await saveDraft();
        const draftId = activeDraftId.current;
        if (!draftId) throw new Error("Could not identify the saved report. Please try again.");
        const queued = await queueOfflineFaultSubmission({ draftId, owner, fields, evidence: readEvidence() ?? undefined });
        if (!queued) throw new Error("This draft is no longer available. Open it again and retry.");
        activeDraftId.current = null;
        setSelectedId(null);
        dirty.current = false;
        formRef.current?.reset();
        await Promise.all([refreshDrafts(), refreshSubmissions()]);
        window.dispatchEvent(new Event("fault-reports-queued"));
        setMessage("Report queued on this device. It will remain pending until it can be sent.");
      } catch (error) {
        setMessage(errorMessage(error));
      }
    }
  }

  async function requestManualRetry(id: string) {
    try {
      await retryOfflineFaultSubmission(id, owner);
      await refreshSubmissions();
      window.dispatchEvent(new Event("fault-reports-queued"));
      setMessage("Report returned to the pending queue. It will retry when the backend is reachable.");
    } catch (error) {
      setMessage(errorMessage(error));
    }
  }

  async function deleteQueuedSubmission(id: string) {
    if (!window.confirm("Delete this local queued report and its evidence? If it has not synced, it will not be submitted.")) return;
    try {
      const removed = await removeOfflineFaultSubmission(id, owner);
      await refreshSubmissions();
      setMessage(removed ? "Local queued report and evidence deleted." : "That report is currently processing or is no longer available.");
    } catch (error) {
      setMessage(errorMessage(error));
    }
  }


  return <>
    <section className="card" aria-label="Pending fault reports" style={{ marginBottom: 18 }}>
      <h2 style={{ margin: "0 0 4px" }}>Submission queue ({submissions.length})</h2>
      <p className="muted" style={{ margin: 0 }}>Queued reports are sent automatically when the backend is reachable. You can review their server reference here after sync.</p>
      {submissions.length > 0 && <ul style={{ listStyle: "none", padding: 0, margin: "14px 0 0", display: "grid", gap: 8 }}>
        {submissions.map((submission) => <li key={submission.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", borderTop: "1px solid var(--line)", paddingTop: 10 }}>
          <span style={{ display: "grid", gap: 4 }}>
            <strong>{String(submission.fields.category || "New report").replaceAll("_", " ")}</strong>
            <span className="pill">{submissionStatusLabels[submission.state]}</span>
            <span className="muted">
              {submission.serverReference && <>Server reference: <strong>{submission.serverReference}</strong> · </>}
              {submission.state === "SYNCED" ? `Submitted ${formatSavedAt(submission.updatedAt)}` : submission.lastAttemptAt ? `Last sync attempt ${formatSavedAt(submission.lastAttemptAt)}` : "No server attempt yet"}
              {submission.evidence ? ` · Evidence: ${submission.evidence.name} (${submission.evidenceState.toLowerCase()})` : ""}
            </span>
            {submission.lastError && <span className="muted">{submission.lastError}</span>}
            {submission.state === "NEEDS_AUTH" && <span className="muted">This report stays on this device. Sign in to the account that created it; syncing will resume after sign-in.</span>}
          </span>
          <span style={{ display: "flex", gap: 8 }}>
            {submission.state === "FAILED"
              ? <button type="button" className="btn btn-secondary" onClick={() => void requestManualRetry(submission.id)}>Retry submission</button>
              : submission.state === "NEEDS_AUTH"
                ? <Link className="btn btn-secondary" href="/login">Sign in to resume</Link>
              : null}
            {submission.state !== "SYNCING" && <button type="button" className="btn btn-secondary" onClick={() => void deleteQueuedSubmission(submission.id)}>Delete local copy</button>}
          </span>
        </li>)}
      </ul>}
    </section>
    <section className="card" aria-label="Saved fault report drafts" style={{ marginBottom: 18 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <div>
          <h2 style={{ margin: "0 0 4px" }}>Saved drafts ({drafts.length})</h2>
          <p className="muted" style={{ margin: 0 }}>Drafts are stored on this device and remain available offline.</p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={() => void startNewDraft()}>Start a new draft</button>
      </div>
      {drafts.length > 0 && <ul style={{ listStyle: "none", padding: 0, margin: "14px 0 0", display: "grid", gap: 8 }}>
        {drafts.map((draft) => <li key={draft.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", borderTop: "1px solid var(--line)", paddingTop: 10 }}>
          <span>
            <strong>{String(draft.fields.category || "New report").replaceAll("_", " ")}</strong>
            <span className="muted"> · {draft.evidence ? `Evidence: ${draft.evidence.name} · ` : ""}Updated {formatSavedAt(draft.updatedAt)}</span>
          </span>
          <span style={{ display: "flex", gap: 8 }}>
            {selectedId === draft.id ? <span className="pill">Open</span> : <button type="button" className="btn btn-secondary" onClick={() => void loadDraft(draft.id)}>Open draft</button>}
            <button type="button" className="btn btn-secondary" onClick={() => void deleteDraft(draft.id)}>Delete</button>
          </span>
        </li>)}
      </ul>}
    </section>

    <div className="notice" role="status" aria-live="polite">
      {online ? "Network available. Drafts save on this device; server submission is shown only after confirmation." : "Offline. Drafts save on this device and submitted reports wait in the queue."}
      {saving && <span> Saving…</span>}
      {message && <span> {message}</span>}
      {selectedId && <button type="button" className="btn btn-secondary" style={{ marginInlineStart: 10 }} onClick={() => void deleteDraft(selectedId)}>Delete open draft</button>}
    </div>
    <form ref={formRef} action={action} onSubmit={handleSubmit} onChange={scheduleSave} className="card">
      {children}
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, marginTop: 18, flexWrap: "wrap" }}>
        {selectedId && <button type="button" className="btn btn-secondary" onClick={() => {
          const input = formRef.current?.elements.namedItem("evidence");
          if (input instanceof HTMLInputElement) input.value = "";
          if (debounceTimer.current) clearTimeout(debounceTimer.current);
          void saveDraft(null).then(() => setMessage("Evidence removed from this draft."));
        }}>Remove saved evidence</button>}
        <span className="muted" style={{ alignSelf: "center" }}>{selectedId ? "This draft is saved locally as you edit." : "Editing a new draft; it will be saved as you edit."}</span>
        <button className="btn btn-primary" type="submit">Submit fault report</button>
      </div>
    </form>
  </>;
}
