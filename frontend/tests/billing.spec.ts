import { afterEach, expect, it, vi } from "vitest";
import { createBillingClient, StaleDraftError } from "../app/dashboard/billing/service";
import { inr, paise, eligible, type Summary } from "../app/dashboard/billing/contract";

const id = "a800bcff-886f-409f-b11c-0f869f9711de";
const other = "e2639e73-f8e9-441c-9542-f17a460e1668";
const revision = "be8b3097-9f85-44bd-9c8f-ed9ac65a2bf5";
const scope = { userId: id, clinicId: other };
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("converts rupees without floating point rounding, rejecting unsafe values", () => {
  expect(paise("0.29")).toBe(29);
  expect(paise("123.4")).toBe(12340);
  expect(paise("0")).toBe(0);
  expect(inr(123456789)).toBe("₹12,34,567.89");
  expect(inr(Number.MAX_SAFE_INTEGER)).toBe("₹9,00,71,99,25,47,409.91");
  for (const invalid of ["", "-1", "0.001", "1.", "2e1", "0x11", "90071992547409.92"]) {
    expect(paise(invalid)).toBeNull();
  }
});

it("only offers consented estimates for the selected patient", () => {
  const patient = { patient_name: "सई", patient_phone: "9876543210" };
  const estimate: Summary = {
    id, revision, ...patient, number: 1, status: "consented", created_at: "2026-12-31", total_paise: 40,
  };
  expect(eligible(patient, estimate)).toBe(true);
  expect(eligible(patient, { ...estimate, status: "declined" })).toBe(false);
  expect(eligible(patient, { ...estimate, status: "issued" })).toBe(false);
  expect(eligible(patient, { ...estimate, patient_phone: "" })).toBe(false);
  expect(eligible(patient, { ...estimate, patient_name: "Other" })).toBe(false);
});

it("retains a separate finalization key per bill and reviewed revision across ambiguous retries", async () => {
  const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error("offline"));
  vi.stubGlobal("fetch", fetcher);
  const { finalize } = createBillingClient(scope, vi.fn());
  for (const bill of [id, other, id]) await expect(finalize(bill, revision)).rejects.toThrow();
  await expect(finalize(id, other)).rejects.toThrow();
  const [first, second, retry, changed] = fetcher.mock.calls.map(([url, init]) => {
    expect(url).toBe("/dashboard/billing/data");
    expect(init).toMatchObject({ method: "POST", cache: "no-store", redirect: "error" });
    return JSON.parse(String(init?.body));
  });
  expect(first).toEqual({ action: "finalize", id, revision, key: expect.stringMatching(/^[\da-f-]{36}$/) });
  expect(retry).toEqual(first);
  expect(second.key).not.toBe(first.key);
  expect(changed.key).not.toBe(first.key);
});

it("requires a fresh review after a stale draft conflict rather than automatically retrying", async () => {
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ code: "DOCUMENT_LOCKED" }, { status: 409 }));
  vi.stubGlobal("fetch", fetcher);
  const client = createBillingClient(scope, vi.fn());
  await expect(client.record({ action: "issue", id, revision })).rejects.toThrow(StaleDraftError);
  await expect(client.finalize(id, revision)).rejects.toThrow(/draft has changed.*refresh/i);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("drops late patient data, masks on blur and permanently locks a switched session on refocus", async () => {
  let complete!: (value: Response) => void;
  const fetcher = vi.fn<typeof fetch>()
    .mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  vi.stubGlobal("fetch", fetcher);
  const phase = vi.fn();
  const client = createBillingClient(scope, phase);
  const reply = client.list("bills");
  client.pause();
  expect(phase).toHaveBeenLastCalledWith("checking");
  expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
  await client.verify();
  expect(phase).toHaveBeenLastCalledWith("expired");
  complete(Response.json({ items: [{ patient_name: "Private" }] }));
  await expect(reply).rejects.toThrow();
  await expect(client.record({ action: "createBill", patient_name: "Private", patient_phone: "" })).rejects.toThrow();
  await client.verify();
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toEqual({ action: "check" });
});

it("ignores an obsolete refocus success, even if the transport ignores abort", async () => {
  let finish!: (value: Response) => void;
  const fetcher = vi.fn<typeof fetch>()
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(new Response(null, { status: 401 }));
  vi.stubGlobal("fetch", fetcher);
  const phase = vi.fn();
  const client = createBillingClient(scope, phase);
  const old = client.verify();
  client.pause();
  await client.verify();
  finish(new Response(null, { status: 204 }));
  await old;
  expect(phase).toHaveBeenLastCalledWith("expired");
  expect(phase).not.toHaveBeenCalledWith("active");
});

it("discards PDF bytes still arriving after a different request invalidates the workspace", async () => {
  let finish!: (blob: Blob) => void;
  const pdf = new Response(null, { headers: { "content-type": "application/pdf" } });
  const reading = vi.spyOn(pdf, "blob").mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  vi.stubGlobal("fetch", vi.fn<typeof fetch>()
    .mockResolvedValueOnce(pdf)
    .mockResolvedValueOnce(new Response(null, { status: 403 })));
  const client = createBillingClient(scope, vi.fn());
  const download = client.patientPdf("bill", id, "a4");
  await vi.waitFor(() => expect(reading).toHaveBeenCalled());
  await expect(client.loadRates()).rejects.toThrow();
  finish(new Blob(["private PDF"]));
  await expect(download).rejects.toThrow();
});

it("resumes only after a matching check and locks on an auth failure during a normal request", async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(new Response(null, { status: 401 }));
  vi.stubGlobal("fetch", fetcher);
  const phase = vi.fn();
  const client = createBillingClient(scope, phase);
  client.pause();
  await expect(client.loadRates()).rejects.toThrow();
  await client.verify();
  expect(phase).toHaveBeenLastCalledWith("active");
  await expect(client.list("estimates")).rejects.toThrow();
  expect(phase).toHaveBeenLastCalledWith("expired");
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it.each(["refocus", "request"])("clears billing and blocks late patient data after a 402 on %s", async mode => {
  let finish!: (response: Response) => void;
  const fetcher = vi.fn<typeof fetch>()
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(new Response(null, { status: 402 }));
  vi.stubGlobal("fetch", fetcher);
  const phase = vi.fn();
  const client = createBillingClient(scope, phase);
  const pending = client.list("bills");
  if (mode === "refocus") await client.verify();
  else await expect(client.loadRates()).rejects.toThrow(/Practice or Hospital/);
  expect(phase).toHaveBeenLastCalledWith("plan-required");
  expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
  finish(Response.json({ items: [{ patient_name: "Private" }] }));
  await expect(pending).rejects.toThrow();
  client.pause();
  await client.verify();
  await expect(client.list("bills")).rejects.toThrow();
  expect(phase).toHaveBeenLastCalledWith("plan-required");
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("polls queued jobs, stops on failure and accepts only a PDF", async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ status: "queued", id }))
    .mockResolvedValueOnce(new Response("%PDF-1.7", { headers: { "content-type": "application/pdf" } }))
    .mockResolvedValueOnce(Response.json({ status: "failed", id }))
    .mockResolvedValueOnce(new Response("<html>wrong</html>"));
  vi.stubGlobal("fetch", fetcher);
  const client = createBillingClient(scope, vi.fn());
  const download = () => client.patientPdf("estimate", other, "a4");
  const result = download();
  await vi.advanceTimersByTimeAsync(3000);
  expect(await (await result).text()).toEqual("%PDF-1.7");
  expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toEqual({ action: "poll", id });
  await expect(download()).rejects.toThrow();
  await expect(download()).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(4);
  for (const [, init] of fetcher.mock.calls) {
    const headers = new Headers(init?.headers);
    expect(headers.get("X-Billing-User")).toBe(scope.userId);
    expect(headers.get("X-Billing-Clinic")).toBe(scope.clinicId);
  }
});
