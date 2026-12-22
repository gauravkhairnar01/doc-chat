"use client";

import { useEffect, useRef, useState } from "react";
import { api, type Source, type Turn } from "@/lib/api";

/** Render "[1]" markers as small clickable badges that open the matching source. */
function AnswerText({ text, onCite }: { text: string; onCite: (n: number) => void }) {
  const parts = text.split(/(\[\d+\])/g);
  return (
    <p className="whitespace-pre-wrap leading-relaxed">
      {parts.map((p, i) => {
        const m = p.match(/^\[(\d+)\]$/);
        if (!m) return <span key={i}>{p}</span>;
        return (
          <button key={i} onClick={() => onCite(Number(m[1]))} className="mx-0.5 rounded bg-slate-200 px-1.5 py-0.5 align-baseline text-xs font-semibold text-slate-700 hover:bg-slate-900 hover:text-white">
            {m[1]}
          </button>
        );
      })}
    </p>
  );
}

function SourceCard({ s, highlight }: { s: Source; highlight: boolean }) {
  return (
    <div id={`src-${s.n}`} className={`rounded-lg border p-3 text-sm transition ${highlight ? "border-slate-900 bg-slate-50" : "border-slate-200 bg-white"}`}>
      <p className="mb-1 text-xs font-semibold text-slate-600">
        [{s.n}] {s.filename} · v{s.version}{s.page ? ` · page ${s.page}` : ""}
      </p>
      <p className="max-h-40 overflow-y-auto font-mono text-xs whitespace-pre-wrap text-slate-700">{s.excerpt}</p>
    </div>
  );
}

function TurnView({ t }: { t: Turn }) {
  const [shown, setShown] = useState(false);
  const [active, setActive] = useState<number | null>(null);
  return (
    <div className="space-y-3">
      <div className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-sm bg-slate-900 px-4 py-2.5 text-white">{t.question}</div>
      <div className={`max-w-[95%] rounded-2xl rounded-bl-sm border px-4 py-3 ${t.found ? "border-slate-200 bg-white" : "border-amber-200 bg-amber-50"}`}>
        {t.pending ? (
          <p className="animate-pulse text-slate-500">Searching your documents…</p>
        ) : (
          <>
            <AnswerText text={t.answer} onCite={(n) => { setShown(true); setActive(n); }} />
            {t.sources.length > 0 && (
              <div className="mt-3">
                <button onClick={() => setShown(!shown)} className="text-xs font-medium text-slate-600 underline">
                  {shown ? "Hide" : "Show"} {t.sources.length} source{t.sources.length > 1 ? "s" : ""}
                </button>
                {shown && <div className="mt-2 space-y-2">{t.sources.map((s) => <SourceCard key={s.n} s={s} highlight={active === s.n} />)}</div>}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function Chat({ hasDocs, refreshKey }: { hasDocs: boolean; refreshKey: number }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);

  // reload history when documents change (deleting a document removes answers that used it)
  useEffect(() => {
    api<{ turns: Turn[] }>("/chat/history").then((r) => setTurns(r.turns)).catch(() => {});
  }, [refreshKey]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [turns]);

  async function ask(e: React.FormEvent) {
    e.preventDefault();
    const q = question.trim();
    if (!q || busy) return;
    setError("");
    setBusy(true);
    setQuestion("");
    const temp: Turn = { id: "pending", question: q, answer: "", found: true, sources: [], created_at: "", pending: true };
    setTurns((t) => [...t, temp]);
    try {
      const turn = await api<Turn>("/chat", { method: "POST", body: JSON.stringify({ question: q }) });
      setTurns((t) => [...t.filter((x) => x.id !== "pending"), turn]);
    } catch (err: any) {
      setTurns((t) => t.filter((x) => x.id !== "pending"));
      setQuestion(q);
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function clear() {
    if (!window.confirm("Clear your chat history?")) return;
    await api("/chat/history", { method: "DELETE" });
    setTurns([]);
  }

  return (
    <section className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-slate-200 px-6 py-3">
        <h2 className="font-semibold">Ask your documents</h2>
        {turns.length > 0 && <button onClick={clear} className="text-xs text-slate-500 hover:text-slate-900">Clear history</button>}
      </div>

      <div className="flex-1 overflow-y-auto px-6 py-6">
        <div className="mx-auto max-w-3xl space-y-6">
          {!turns.length && (
            <div className="mt-16 text-center text-slate-500">
              <p className="text-lg font-medium text-slate-700">{hasDocs ? "Ask anything about your documents" : "Start by uploading a document"}</p>
              <p className="mt-2 text-sm">Every answer links to the exact passage it came from. If the answer isn't in your documents, it will say so instead of guessing.</p>
            </div>
          )}
          {turns.map((t) => <TurnView key={t.id} t={t} />)}
          <div ref={bottom} />
        </div>
      </div>

      <form onSubmit={ask} className="border-t border-slate-200 bg-white px-6 py-4">
        <div className="mx-auto flex max-w-3xl gap-2">
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            disabled={!hasDocs}
            placeholder={hasDocs ? "e.g. What is the notice period in the vendor contract?" : "Upload a document to start"}
            className="flex-1 rounded-lg border border-slate-300 px-4 py-2.5 outline-none focus:border-slate-900 focus:ring-1 focus:ring-slate-900 disabled:bg-slate-100"
          />
          <button disabled={!hasDocs || busy || !question.trim()} className="rounded-lg bg-slate-900 px-5 font-medium text-white hover:bg-slate-700 disabled:opacity-50">
            Ask
          </button>
        </div>
        {error && <p className="mx-auto mt-2 max-w-3xl text-sm text-red-600">{error}</p>}
      </form>
    </section>
  );
}
