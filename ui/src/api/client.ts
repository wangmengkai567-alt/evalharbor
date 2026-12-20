export function apiBase(): string {
  const base = window.Config?.basename ?? "";
  return base.endsWith("/") ? base.slice(0, -1) : base;
}

export async function fetchJSON<T>(path: string, init?: RequestInit): Promise<T> {
  const url = `${apiBase()}${path.startsWith("/") ? path : `/${path}`}`;
  const headers = new Headers(init?.headers);
  headers.set("Accept", "application/json");
  const res = await fetch(url, { ...init, headers });
  return readJSON<T>(res);
}

export function sendJSON<T>(
  path: string, method: "POST" | "PUT" | "PATCH", body: unknown, extraHeaders?: HeadersInit,
): Promise<T> {
  const headers = new Headers(extraHeaders);
  headers.set("Content-Type", "application/json");
  return fetchJSON<T>(path, { method, headers, body: JSON.stringify(body) });
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly field?: string) {
    super(message);
  }
}

export async function readJSON<T>(res: Response): Promise<T> {
  const contentType = res.headers.get("Content-Type") ?? "";
  if (!res.ok && !contentType.startsWith("application/json")) {
    const text = contentType.startsWith("text/plain") ? (await res.text()).trim() : "";
    throw new ApiError(text || res.statusText, res.status, res.headers.get("X-Run-Field") ?? undefined);
  }
  const data = (await res.json()) as T & {
    error?: string;
    detail?: string | { loc: (string | number)[]; msg: string }[];
  };
  if (!res.ok) {
    const detail = Array.isArray(data.detail)
      ? data.detail.map(({ loc, msg }) => `${loc.slice(1).join(".")} · ${msg}`).join("。")
      : data.detail;
    const field = Array.isArray(data.detail) ? data.detail[0]?.loc[1] : undefined;
    throw new ApiError(data.error || detail || res.statusText, res.status, field == null ? undefined : String(field));
  }
  return data;
}
