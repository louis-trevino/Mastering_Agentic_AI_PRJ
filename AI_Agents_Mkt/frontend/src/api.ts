import type {
  AppConfig,
  Competitor,
  ReportDetail,
  ReportSummary,
  ResearchRequest,
  RunSnapshot,
} from "./types";

// Dev server (npm run dev): the API runs separately on :8000. Production build: served by
// FastAPI itself, so the API is on the same origin. VITE_API_URL overrides both.
export const API_URL = (
  import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? "http://localhost:8000" : "")
).replace(/\/+$/, "");

/** An HTTP error from the API, with FastAPI's `detail` turned into a readable message. */
export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: init.body ? { "Content-Type": "application/json", ...init.headers } : init.headers,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError(`Cannot reach the API at ${API_URL}. Is the backend running?`, 0);
  }
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (typeof body.detail === "string") detail = body.detail;
      else if (Array.isArray(body.detail))
        detail = body.detail.map((d: { msg: string }) => d.msg.replace(/^Value error, /, "")).join("; ");
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(detail, res.status);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

const post = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });

export const api = {
  config: () => request<AppConfig>("/api/config"),

  startRun: (req: ResearchRequest) => request<RunSnapshot>("/api/runs", post(req)),
  getRun: (id: string) => request<RunSnapshot>(`/api/runs/${id}`),
  approveRun: (id: string, competitors: Competitor[]) =>
    request<RunSnapshot>(`/api/runs/${id}/approve`, post({ competitors })),
  cancelRun: (id: string) => request<void>(`/api/runs/${id}`, { method: "DELETE" }),
  eventsUrl: (id: string) => `${API_URL}/api/runs/${id}/events`,

  reports: () => request<ReportSummary[]>("/api/reports"),
  report: (id: string) => request<ReportDetail>(`/api/reports/${encodeURIComponent(id)}`),
  markdownUrl: (id: string) => `${API_URL}/api/reports/${encodeURIComponent(id)}/markdown`,

  clearCache: () => request<{ removed: number }>("/api/cache", { method: "DELETE" }),
};
