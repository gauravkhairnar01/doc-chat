export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

export async function api<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const isForm = init.body instanceof FormData;
  const res = await fetch(`/api${path}`, {
    ...init,
    credentials: "same-origin",
    headers: { ...(init.body && !isForm ? { "Content-Type": "application/json" } : {}), ...init.headers },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error || "Request failed", res.status);
  return data as T;
}

export interface Source {
  n: number;
  documentId: string;
  filename: string;
  version: number;
  page: number | null;
  excerpt: string;
}

export interface Turn {
  id: string;
  question: string;
  answer: string;
  found: boolean;
  sources: Source[];
  created_at: string;
  pending?: boolean;
}

export interface DocVersion {
  id: string;
  filename: string;
  version: number;
  is_latest: boolean;
  status: "processing" | "ready" | "failed";
  error: string | null;
  pages: number | null;
  chunk_count: number;
  created_at: string;
}

export interface DocGroup {
  docKey: string;
  filename: string;
  active: DocVersion | null;
  processing: DocVersion | null;
  versions: DocVersion[];
}
