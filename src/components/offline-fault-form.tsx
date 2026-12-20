"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  createOfflineFaultDraft,
  getOfflineFaultDraft,
  listOfflineFaultDrafts,
  OfflineDraftStorageError,
  removeOfflineFaultDraft,
  saveOfflineFaultDraft,
  type OfflineFaultDraft,
  type OfflineFaultEvidence,
  type OfflineFaultFields,
} from "@/lib/offline-drafts";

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

export function OfflineFaultForm({ owner, action, children }: { owner: string; action: (data: FormData) => void | Promise<void>; children: ReactNode }) {
  const formRef = useRef<HTMLFormElement>(null);
  const activeDraftId = useRef<string | null>(null);
  const saveChain = useRef<Promise<void>>(Promise.resolve());
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirty = useRef(false);
  const [online, setOnline] = useState(true);
  const [message, setMessage] = useState("");
  const [drafts, setDrafts] = useState<OfflineFaultDraft[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function refreshDrafts() {
    const saved = await listOfflineFaultDrafts(owner);
    setDrafts(saved);
    return saved;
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
    updateOnline();
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);
    let active = true;
    void listOfflineFaultDrafts(owner).then((saved) => {
      if (!active) return;
      setDrafts(saved);
      if (saved[0]) applyDraft(saved[0]);
    }).catch((error: unknown) => {
      if (active) setMessage(errorMessage(error));
    });
    return () => {
      active = false;
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
    };
  }, [owner]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    if (!navigator.onLine) {
      event.preventDefault();
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
      try {
        await saveDraft();
        setMessage("Draft saved on this device. Reconnect and submit it when you are ready.");
      } catch {
        // saveDraft provides a specific storage error in the status message.
      }
    }
  }

  return <>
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
      {online ? "Online. Changes to the open draft are saved on this device." : "Offline. Changes to the open draft are saved on this device."}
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
