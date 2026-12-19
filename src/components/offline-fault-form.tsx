"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { loadOfflineFaultDraft, removeOfflineFaultDraft, saveOfflineFaultDraft } from "@/lib/offline-drafts";

export function OfflineFaultForm({ owner, action, children }: { owner: string; action: (data: FormData) => void | Promise<void>; children: ReactNode }) {
  const formRef = useRef<HTMLFormElement>(null);
  const [online, setOnline] = useState(true);
  const [message, setMessage] = useState("");
  const [restored, setRestored] = useState(false);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    let active = true;
    loadOfflineFaultDraft(owner).then((draft) => {
      if (!active || !draft || !formRef.current) return;
      for (const [name, value] of Object.entries(draft.fields)) {
        const control = formRef.current.elements.namedItem(name);
        if (control instanceof HTMLInputElement && control.type === "checkbox") control.checked = value === true;
        else if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement || control instanceof HTMLSelectElement) control.value = String(value);
      }
      if (draft.evidence) {
        const input = formRef.current.elements.namedItem("evidence");
        if (input instanceof HTMLInputElement) {
          const transfer = new DataTransfer();
          transfer.items.add(new File([draft.evidence.blob], draft.evidence.name, { type: draft.evidence.type }));
          input.files = transfer.files;
        }
      }
      setMessage(`Saved draft restored from ${new Date(draft.savedAt).toLocaleString()}.`);
      setRestored(true);
    }).catch(() => setMessage("Offline draft storage is unavailable in this browser."));
    return () => { active = false; window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, [owner]);

  async function saveDraft() {
    const form = formRef.current;
    if (!form) return;
    const data = new FormData(form);
    const fields: Record<string, string | boolean> = {};
    for (const name of ["waterPointId", "category", "peopleAffected", "downtimeHours", "description", "allServiceInterrupted", "alternativeWaterAvailable"]) {
      const control = form.elements.namedItem(name);
      if (control instanceof HTMLInputElement && control.type === "checkbox") fields[name] = control.checked;
      else fields[name] = String(data.get(name) ?? "");
    }
    const file = data.get("evidence");
    const evidence = file instanceof File && file.size ? { name: file.name, type: file.type, blob: file } : undefined;
    await saveOfflineFaultDraft({ id: owner, owner, fields, evidence, savedAt: Date.now() });
    setMessage("Draft saved on this device. It will remain here until you submit or clear it.");
    setRestored(true);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    if (!navigator.onLine) {
      event.preventDefault();
      try { await saveDraft(); } catch { setMessage("Could not save this draft. Check available device storage and try again."); }
      return;
    }
    void removeOfflineFaultDraft(owner).catch(() => undefined);
  }

  return <>
    <div className="notice" role="status" aria-live="polite">
      {online ? "Online. Your draft is saved on this device while you work." : "Offline. Your report and optional evidence are saved on this device."}
      {message && <span> {message}</span>}
      {restored && <button type="button" className="btn btn-secondary" style={{ marginInlineStart: 10 }} onClick={async () => { await removeOfflineFaultDraft(owner); formRef.current?.reset(); setRestored(false); setMessage("Saved draft cleared."); }}>Clear saved draft</button>}
    </div>
    <form ref={formRef} action={action} onSubmit={handleSubmit} onChange={() => { void saveDraft().catch(() => setMessage("Could not save draft to this device.")); }} className="card">
      {children}
    </form>
  </>;
}
