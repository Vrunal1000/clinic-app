import { base, pageSize, type Job, type Overview } from "./review";

export class ImportProblem extends Error {
  constructor(message: string, readonly status = 0, readonly requestId?: string) {
    super(message);
  }
}

export function problem(error: unknown) {
  return error instanceof ImportProblem
    ? error
    : new ImportProblem("Couldn’t confirm the latest status. Check your connection and refresh before trying again.");
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(base + path, {
    cache: "no-store", mode: "same-origin", redirect: "error",
    signal: AbortSignal.timeout(60_000), ...init,
  });
  if (!response.ok) {
    const detail = (await response.json().catch(() => null))?.error;
    const message = detail?.code === "AI_NOT_CONFIGURED"
      ? "AI processing is unavailable. Upload a spreadsheet with English, Marathi and Hindi names."
      : detail?.message || "The request failed. Refresh and try again.";
    throw new ImportProblem(message, response.status, detail?.request_id);
  }
  return response.status === 204 ? undefined as T : response.json();
}

export function overview() {
  return request<Overview>("");
}

export function getJob(id: string, offset: number) {
  return request<Job>(`/${encodeURIComponent(id)}?offset=${offset}&limit=${pageSize}`);
}

export function upload(file: File, key: string) {
  const body = new FormData();
  body.set("file", file);
  return request<{ job_id: string; status: string }>("", {
    method: "POST", body, headers: { "Idempotency-Key": key },
  });
}

export function send<T = unknown>(path: string, method: "POST" | "PATCH", payload: object) {
  return request<T>(path, {
    method, body: JSON.stringify(payload), headers: { "Content-Type": "application/json" },
  });
}
