"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiError, type DocGroup } from "@/lib/api";
import { DocumentsPanel } from "@/components/DocumentsPanel";
import { Chat } from "@/components/Chat";

export default function Home() {
  const router = useRouter();
  const [email, setEmail] = useState<string | null>(null);
  const [docs, setDocs] = useState<DocGroup[]>([]);
  const [refreshKey, setRefreshKey] = useState(0);

  const loadDocs = useCallback(async () => {
    try {
      const r = await api<{ documents: DocGroup[] }>("/documents");
      setDocs(r.documents);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) router.replace("/login");
    }
  }, [router]);

  useEffect(() => {
    api<{ user: { email: string } }>("/auth/me")
      .then((r) => { setEmail(r.user.email); loadDocs(); })
      .catch(() => router.replace("/login"));
  }, [router, loadDocs]);

  // poll while any document is still being read
  useEffect(() => {
    if (!docs.some((d) => d.processing)) return;
    const t = setInterval(loadDocs, 2000);
    return () => clearInterval(t);
  }, [docs, loadDocs]);

  async function logout() {
    await api("/auth/logout", { method: "POST" });
    router.replace("/login");
  }

  if (!email) return <div className="flex h-full items-center justify-center text-slate-500">Loading…</div>;

  const onDocsChange = () => { loadDocs(); setRefreshKey((k) => k + 1); };

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center justify-between border-b border-slate-200 bg-white px-6 py-3">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 font-bold text-white">D</div>
          <span className="font-semibold">DocChat</span>
        </div>
        <div className="flex items-center gap-4 text-sm">
          <span className="hidden text-slate-500 sm:inline">{email}</span>
          <button onClick={logout} className="rounded-lg border border-slate-300 px-3 py-1.5 hover:bg-slate-100">Log out</button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className="border-b border-slate-200 bg-slate-50 md:w-80 md:border-r md:border-b-0 max-md:max-h-72">
          <DocumentsPanel docs={docs} onChange={onDocsChange} />
        </div>
        <div className="min-h-0 flex-1 bg-white">
          <Chat hasDocs={docs.some((d) => d.active)} refreshKey={refreshKey} />
        </div>
      </div>
    </div>
  );
}
