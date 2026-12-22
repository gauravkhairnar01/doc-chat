"use client";

import { useRef, useState } from "react";
import { api, type DocGroup } from "@/lib/api";

const ACCEPT = ".pdf,.docx,.txt,.md,.csv";

function StatusBadge({ doc }: { doc: DocGroup }) {
  if (doc.processing) return <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">Reading v{doc.processing.version}…</span>;
  const latestFailed = doc.versions[0]?.status === "failed";
  if (latestFailed) return <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs text-red-700" title={doc.versions[0].error ?? ""}>Upload failed</span>;
  if (doc.active) return <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800">Ready</span>;
  return null;
}

export function DocumentsPanel({ docs, onChange }: { docs: DocGroup[]; onChange: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  async function upload(files: FileList | File[]) {
    setError("");
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        const fd = new FormData();
        fd.append("file", file);
        await api("/documents", { method: "POST", body: fd });
      }
      onChange();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setUploading(false);
      if (input.current) input.current.value = "";
    }
  }

  async function remove(doc: DocGroup) {
    const n = doc.versions.length;
    const ok = window.confirm(
      `Delete "${doc.filename}"${n > 1 ? ` and all ${n} versions` : ""}?\n\nIts text and any answers that used it will be permanently removed.`,
    );
    if (!ok) return;
    try {
      await api(`/documents/${encodeURIComponent(doc.docKey)}`, { method: "DELETE" });
      onChange();
    } catch (e: any) {
      setError(e.message);
    }
  }

  async function removeVersion(id: string) {
    if (!window.confirm("Delete this old version permanently?")) return;
    await api(`/documents/version/${id}`, { method: "DELETE" }).catch((e) => setError(e.message));
    onChange();
  }

  return (
    <aside className="flex h-full flex-col">
      <div
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); if (e.dataTransfer.files.length) upload(e.dataTransfer.files); }}
        onClick={() => input.current?.click()}
        className={`m-4 cursor-pointer rounded-xl border-2 border-dashed p-5 text-center transition ${dragging ? "border-slate-900 bg-slate-100" : "border-slate-300 hover:border-slate-400"}`}
      >
        <input ref={input} type="file" accept={ACCEPT} multiple hidden onChange={(e) => e.target.files && upload(e.target.files)} />
        <p className="text-sm font-medium">{uploading ? "Uploading…" : "Upload documents"}</p>
        <p className="mt-1 text-xs text-slate-500">PDF, DOCX, TXT, MD or CSV · drop here or click</p>
        <p className="mt-2 text-xs text-slate-400">Uploading a file with the same name adds a new version.</p>
      </div>
      {error && <p className="mx-4 mb-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}

      <div className="flex-1 overflow-y-auto px-4 pb-4">
        <h2 className="mb-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">Your documents ({docs.length})</h2>
        {!docs.length && <p className="text-sm text-slate-500">No documents yet. Only you can see what you upload.</p>}
        <ul className="space-y-2">
          {docs.map((d) => (
            <li key={d.docKey} className="rounded-lg border border-slate-200 bg-white p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium" title={d.filename}>{d.filename}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <StatusBadge doc={d} />
                    {d.active && <span>v{d.active.version}{d.active.pages ? ` · ${d.active.pages} pages` : ""}</span>}
                    {d.versions.length > 1 && (
                      <button onClick={() => setOpen(open === d.docKey ? null : d.docKey)} className="underline">
                        {d.versions.length} versions
                      </button>
                    )}
                  </div>
                </div>
                <button onClick={() => remove(d)} className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600" title="Delete document">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" /></svg>
                </button>
              </div>
              {d.versions[0]?.status === "failed" && <p className="mt-2 text-xs text-red-600">{d.versions[0].error}</p>}
              {open === d.docKey && (
                <ul className="mt-2 space-y-1 border-t border-slate-100 pt-2 text-xs">
                  {d.versions.map((v) => (
                    <li key={v.id} className="flex items-center justify-between">
                      <span className={v.is_latest ? "font-medium" : "text-slate-500"}>
                        v{v.version} · {new Date(v.created_at).toLocaleDateString()} {v.is_latest ? "· used for answers" : v.status === "ready" ? "· not used" : `· ${v.status}`}
                      </span>
                      {!v.is_latest && v.status !== "processing" && (
                        <button onClick={() => removeVersion(v.id)} className="text-slate-400 hover:text-red-600">delete</button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      </div>
    </aside>
  );
}
