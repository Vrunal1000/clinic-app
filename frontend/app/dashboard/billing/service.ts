import { createContext, useContext } from "react";
import { correction, corrections, job, type Change, type Collection, type Command, type Detail, type Rate, type Summary } from "./contract";

export class BillingError extends Error {}
export class StaleDraftError extends BillingError {}

export type Scope = { userId: string; clinicId: string };
export type Phase = "active" | "checking" | "expired" | "plan-required";
export type Page<T> = { items: T[]; next_cursor: string | null };
export type Paper = "a4" | "thermal";

export const planRequired = "Billing requires the Practice or Hospital plan. Ask your clinic owner about access.";
const failures: Record<number, string> = {
  401: "Your session expired. Sign in again from the dashboard.",
  402: planRequired,
  403: "Access denied. Ask your clinic owner to check your role.",
  404: "This record is no longer available. Refresh the list.",
  409: "Couldn’t apply this change. Refresh and check the record, current rates and any consent limits.",
  413: "The form is too long. Shorten the text and try again.",
  422: "Check the required fields, quantities and price limits, then try again.",
  429: "Too many requests. Wait a moment and try again.",
};

// Each mounted workspace has its own request lifetime. Refocus never revives an old request.
export function createBillingClient(scope: Scope, setPhase: (phase: Phase) => void) {
  let lifetime = new AbortController();
  let phase: Phase = "active";
  const pending = new Map<string, string>();

  function pause() {
    if (phase === "expired" || phase === "plan-required") return;
    lifetime.abort();
    phase = "checking";
    setPhase(phase);
  }

  function expire(status?: number) {
    lifetime.abort();
    pending.clear();
    phase = status === 402 ? "plan-required" : "expired";
    setPhase(phase);
  }

  function send(cmd: Command, signal: AbortSignal) {
    return fetch("/dashboard/billing/data", {
      method: "POST", headers: {
        "Content-Type": "application/json", "X-Billing-User": scope.userId, "X-Billing-Clinic": scope.clinicId,
      }, body: JSON.stringify(cmd), cache: "no-store", redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(40_000)]),
    });
  }

  async function verify() {
    pause();
    if (phase !== "checking") return;
    lifetime = new AbortController();
    const { signal } = lifetime;
    const response = await send({ action: "check" }, signal).catch(() => null);
    if (signal.aborted) return;
    if (response?.status !== 204) return expire(response?.status);
    phase = "active";
    setPhase(phase);
  }

  async function request<T>(cmd: Command, consume: (response: Response) => Promise<T>, signal = lifetime.signal) {
    if (phase !== "active") throw new BillingError("Check your session before continuing.");
    signal.throwIfAborted();
    const response = await send(cmd, signal);
    signal.throwIfAborted();
    if (!response.ok) {
      if ([401, 402, 403].includes(response.status)) {
        expire(response.status);
        throw new BillingError(failures[response.status]);
      }
      const data = await response.json().catch(() => null);
      signal.throwIfAborted();
      const known = correction.safeParse(data?.code);
      if (response.status === 409 && (cmd.action === "finalize" || cmd.action === "issue")) {
        const message = known.data === "TARIFF_SUPERSEDED" ? corrections.TARIFF_SUPERSEDED : "This draft has changed.";
        throw new StaleDraftError(`${message} Refresh and review the saved items before continuing.`);
      }
      if (known.success) throw new BillingError(corrections[known.data]);
      throw new BillingError(failures[response.status] ||
        "Couldn’t reach billing. Check the latest record before trying again.");
    }
    const result = await consume(response);
    signal.throwIfAborted();
    return result;
  }

  function list(collection: Collection, cursor?: string): Promise<Page<Summary>> {
    return request({ action: "list", collection, cursor }, response => response.json());
  }

  function loadRates(cursor?: string): Promise<Page<Rate>> {
    return request({ action: "rates", cursor }, response => response.json());
  }

  function record(cmd: Change | Extract<Command, { action: "open" | "finalize" }>): Promise<Detail> {
    return request(cmd, response => response.json());
  }

  async function finalize(id: string, revision: string) {
    const draft = `${id}:${revision}`;
    const key = pending.get(draft) ?? crypto.randomUUID();
    pending.set(draft, key);
    const result = await record({ action: "finalize", id, revision, key });
    pending.delete(draft);
    return result;
  }

  async function patientPdf(kind: "bill" | "estimate", record_id: string, format: Paper, cancel?: AbortSignal) {
    const signal = cancel ? AbortSignal.any([lifetime.signal, cancel]) : lifetime.signal;
    let cmd: Command = { action: "print", kind, record_id, format };
    for (let attempt = 0; attempt < 30; attempt++) {
      const result: Blob | ReturnType<typeof job.parse> = await request(cmd, async response => {
        if (response.headers.get("content-type") === "application/pdf") return response.blob();
        return job.parse(await response.json());
      }, signal);
      if (result instanceof Blob) return result;
      if (result.status !== "queued") throw new BillingError("PDF generation failed. Request another copy.");
      await new Promise(resolve => setTimeout(resolve, 1500));
      cmd = { action: "poll", id: result.id };
    }
    throw new BillingError("The PDF is still processing. Request it again in a moment.");
  }

  return { pause, verify, list, loadRates, record, finalize, patientPdf };
}

export const BillingContext = createContext<ReturnType<typeof createBillingClient> | null>(null);
export function useBilling() {
  const client = useContext(BillingContext);
  if (!client) throw new Error("Missing billing workspace");
  return client;
}

export function savePdf(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
