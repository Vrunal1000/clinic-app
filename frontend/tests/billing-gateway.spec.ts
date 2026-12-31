import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "../app/dashboard/billing/data/route";
import { currentUser } from "../lib/api";

vi.mock("server-only", () => ({}));
vi.mock("../lib/api", () => ({
  apiBase: "http://private.test/api/v1", currentUser: vi.fn(), ApiError: class extends Error {},
}));
const upstream = vi.fn<typeof fetch>();
const id = "a800bcff-886f-409f-b11c-0f869f9711de";
const key = "e2639e73-f8e9-441c-9542-f17a460e1668";
const revision = "be8b3097-9f85-44bd-9c8f-ed9ac65a2bf5";
const staff = { role: "staff" as const, establishment_id: key, email: "", full_name: "", id };
const host = "app.localhost:3000";
const patient = { patient_name: "सई", patient_phone: "" };
const bill = {
  ...patient, id, revision, number: 1, status: "finalized", total_paise: 110, lines: [],
  created_at: "2026-12-31T09:00:00Z", cancel_reason: null, replaces_bill_id: null,
};
const print = { action: "print", kind: "bill", record_id: key, format: "thermal" };
const download = `/api/v1/documents/${id}/download?ticket=abc.def.ghi`;

function send(data: unknown, headers: Record<string, string> = {}, query = "") {
  return POST(new NextRequest(`http://${host}/dashboard/billing/data${query}`, {
    method: "POST", headers: {
      host, origin: `http://${host}`, cookie: "clinic-session=staff", authorization: "ignore",
      "X-Billing-User": staff.id, "X-Billing-Clinic": staff.establishment_id,
      "Content-Type": "application/json", ...headers,
    }, body: typeof data === "string" ? data : JSON.stringify(data),
  }));
}

beforeEach(() => {
  vi.stubEnv("ROOT_DOMAIN", "localhost");
  vi.stubGlobal("fetch", upstream);
  vi.mocked(currentUser).mockResolvedValue(staff);
});
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("requires the staff host, exact origin and an authenticated clinic member", async () => {
  const cmd = { action: "rates" };
  expect((await send(cmd, { host: "elsewhere.localhost" })).status).toBe(403);
  expect((await send(cmd, { origin: "http://app.localhost" })).status).toBe(403);
  expect((await send(cmd, { origin: "" })).status).toBe(403);
  expect((await send(cmd, { cookie: "" })).status).toBe(401);
  vi.mocked(currentUser).mockResolvedValueOnce({ ...staff, role: "superadmin" });
  expect((await send(cmd)).status).toBe(403);
  vi.mocked(currentUser).mockResolvedValueOnce({ ...staff, establishment_id: null });
  expect((await send(cmd)).status).toBe(403);
  expect(upstream).not.toHaveBeenCalled();
});

it("checks entitlement on refocus with just the authenticated rates endpoint and no patient data", async () => {
  const check = { action: "check" };
  upstream.mockResolvedValueOnce(Response.json({ items: [], next_cursor: null }));
  const result = await send(check);
  expect(result.status).toBe(204);
  expect(result.headers.get("cache-control")).toContain("no-store");
  expect(await result.text()).toBe("");
  expect(upstream).toHaveBeenCalledTimes(1);
  const [url, init] = upstream.mock.calls[0];
  expect(url).toBe("http://private.test/api/v1/billing/rates?limit=1");
  expect(init).toMatchObject({ method: "GET", cache: "no-store", redirect: "error" });
  expect(init?.body).toBeUndefined();
  expect(Object.fromEntries(new Headers(init?.headers))).toEqual({ authorization: "Bearer staff" });
});

it("fails closed on plan downgrade, malformed rates, or an unavailable entitlement check", async () => {
  const check = { action: "check" };
  upstream.mockResolvedValueOnce(Response.json({ error: "private" }, { status: 402 }))
    .mockResolvedValueOnce(Response.json({ unexpected: "private" }))
    .mockRejectedValueOnce(new Error("offline"));
  const denied = await send(check);
  expect(denied.status).toBe(402);
  expect(await denied.text()).not.toContain("private");
  expect((await send(check)).ok).toBe(false);
  expect((await send(check)).ok).toBe(false);
});

it("checks both workspace IDs on refocus, reads, writes and downloads without forwarding stale data", async () => {
  const check = { action: "check" };
  for (const cmd of [check, { action: "list", collection: "estimates" }, { action: "createBill", ...patient },
    { action: "issue", id, revision }, { action: "finalize", id, key, revision }, print, { action: "poll", id }]) {
    for (const changed of [{ id: key }, { establishment_id: id }]) {
      vi.mocked(currentUser).mockResolvedValueOnce({ ...staff, ...changed });
      const response = await send(cmd);
      expect(response.status).toBe(403);
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(await response.text()).not.toContain(patient.patient_name);
    }
  }
  expect((await send(check, { "X-Billing-User": "" })).status).toBe(403);
  expect((await send(check, { "X-Billing-Clinic": "" })).status).toBe(403);
  expect(upstream).not.toHaveBeenCalled();
});

it("rejects unlisted paths, fields, methods, malformed amounts and invalid job parameters", async () => {
  const line = { kind: "tariff", tariff_item_id: key, quantity: 1, unit_price_paise: 123 };
  for (const cmd of [
    { action: "list", collection: "../users" }, { action: "rates", cursor: "?limit=500" },
    { action: "open", id: `${id}/issue`, collection: "bills" }, { action: "createBill", ...patient, tenant_id: key },
    { action: "createBill", ...patient, patient_phone: "7".repeat(31) },
    { action: "edit", id, ...patient, patient_name: "A\0B" }, { action: "cancel", id, reason: "a" },
    { action: "estimateLine", id, quantity: 1, unit_price_paise: 1, description: "a".repeat(201) },
    { action: "createEstimate", ...patient, reason: "  " }, { action: "finalize", id, key: "bad", revision },
    { action: "finalize", id, key }, { action: "issue", id }, { action: "issue", id, revision: `"${revision}"` },
    { action: "finalize", id, key, revision: "stale" }, { action: "rates", revision },
    { action: "cancel", id, reason: "" }, { action: "download", url: download },
    { ...print, kind: "poster_rates" }, { ...print, format: "a3" }, { ...print, ...patient },
    { action: "billLine", id, ...line, unit_price_paise: -1 }, { action: "billLine", id, ...line, quantity: "1" },
    { action: "billLine", id, ...line, quantity: 1.5 }, { action: "billLine", id, ...line, kind: "emergency" },
    { action: "decision", id, decision: "approved", method: "verbal", name: "A", relation: "self" },
  ]) expect((await send(cmd)).status).toBe(422);
  expect((await send(print, {}, "?redirect=https://elsewhere.test")).status).toBe(400);
  expect((await send(print, { "content-type": "text/plain" })).status).toBe(415);
  expect((await send(" ".repeat(65536))).status).toBe(413);
  expect(upstream).not.toHaveBeenCalled();
});

it("translates each staff draft command to its exact path and body without patient query strings", async () => {
  const estimate = { ...bill, status: "draft", reason: "Additional care" };
  const amounts = { quantity: 3, unit_price_paise: 1030 };
  const listed = { ...amounts, kind: "tariff", tariff_item_id: key };
  const additional = { ...amounts, kind: "additional", estimate_line_id: key };
  const emergency = { ...amounts, kind: "emergency", description: "Care", emergency_reason: "Immediate" };
  const proposed = { ...amounts, description: "Extra care", tariff_item_id: key };
  const page = { items: [], next_cursor: null };
  for (const [cmd, method, path, body, response] of [
    [{ action: "rates", cursor: key }, "GET", `/billing/rates?limit=100&cursor=${key}`, undefined, page],
    [{ action: "list", collection: "estimates" }, "GET", "/estimates?limit=100", undefined, page],
    [{ action: "open", collection: "bills", id }, "GET", `/bills/${id}`, undefined, bill],
    [{ action: "createBill", ...patient }, "POST", "/bills", patient, bill],
    [{ action: "createEstimate", ...patient, reason: "Care" }, "POST", "/estimates", { ...patient, reason: "Care" }, estimate],
    [{ action: "edit", id, ...patient }, "PATCH", `/bills/${id}`, patient, bill],
    [{ action: "billLine", id, ...listed }, "POST", `/bills/${id}/lines`, listed, bill],
    [{ action: "billLine", id, ...additional }, "POST", `/bills/${id}/lines`, additional, bill],
    [{ action: "billLine", id, ...emergency }, "POST", `/bills/${id}/lines`, emergency, bill],
    [{ action: "estimateLine", id, ...proposed }, "POST", `/estimates/${id}/lines`, proposed, estimate],
    [{ action: "remove", id, collection: "estimates", line_id: key }, "DELETE", `/estimates/${id}/lines/${key}`, undefined, estimate],
    [{ action: "issue", id, revision }, "POST", `/estimates/${id}/issue`, undefined, estimate],
  ] as const) {
    upstream.mockResolvedValueOnce(Response.json(response));
    expect((await send(cmd)).ok).toBe(true);
    const [url, init] = upstream.mock.calls.at(-1)!;
    expect(url).toBe("http://private.test/api/v1" + path);
    expect(init?.method).toBe(method);
    expect(init?.body && JSON.parse(String(init.body))).toEqual(body);
    expect(new Headers(init?.headers).get("x-draft-revision")).toBe(cmd.action === "issue" ? revision : null);
  }
});

it("forwards only known recoverable billing error codes", async () => {
  for (const code of ["ESTIMATE_EXCEEDED", "private"]) {
    upstream.mockResolvedValueOnce(Response.json({ error: { code, message: "private" } }, { status: 422 }));
    const response = await send({ action: "finalize", id, key, revision });
    expect(response.status).toBe(422);
    const data = await response.json();
    expect(data.code).toBe(code === "private" ? undefined : code);
    expect(JSON.stringify(data)).not.toContain("private");
  }
});

it("uses the cookie session, no-store and the supplied finalization key, hiding unrelated fields", async () => {
  upstream.mockResolvedValueOnce(Response.json({ ...bill, internal: "private" }));
  const response = await send({ action: "finalize", id, key, revision });
  expect(await response.json()).toEqual(bill);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const [url, init] = upstream.mock.calls[0];
  expect(url).toBe(`http://private.test/api/v1/bills/${id}/finalize`);
  expect(init).toMatchObject({ method: "POST", redirect: "error", cache: "no-store" });
  expect(Object.fromEntries(new Headers(init?.headers))).toEqual({
    authorization: "Bearer staff", "idempotency-key": key, "x-draft-revision": revision,
  });
  expect(init?.body).toBeUndefined();
});

it("allows staff decisions but reserves cancellation and reissue for managers", async () => {
  const decision = { decision: "declined", name: "A", relation: "self", method: "signed_screen" };
  upstream.mockResolvedValueOnce(Response.json({ ...bill, reason: "X", status: "declined" }));
  expect((await send({ action: "decision", id, ...decision })).ok).toBe(true);
  expect(upstream.mock.calls[0][0]).toBe(`http://private.test/api/v1/estimates/${id}/decision`);
  expect(JSON.parse(String(upstream.mock.calls[0][1]?.body))).toEqual(decision);
  const cancel = { action: "cancel", id, reason: "Correction" };
  const reissue = { action: "reissue", id };
  expect((await send(cancel)).status).toBe(403);
  expect((await send(reissue)).status).toBe(403);
  expect(upstream).toHaveBeenCalledTimes(1);
  vi.mocked(currentUser).mockResolvedValueOnce({ ...staff, role: "clinic_admin" });
  upstream.mockResolvedValueOnce(Response.json({ ...bill, status: "cancelled", cancel_reason: "Correction" }));
  expect((await send(cancel)).ok).toBe(true);
  vi.mocked(currentUser).mockResolvedValueOnce({ ...staff, role: "clinic_owner" });
  upstream.mockResolvedValueOnce(Response.json({ ...bill, id: key, status: "draft", replaces_bill_id: id }));
  expect((await send(reissue)).ok).toBe(true);
  expect(upstream.mock.calls[2][0]).toBe(`http://private.test/api/v1/bills/${id}/reissue`);
});

it("queues only a record reference, polls, then fetches the exact authenticated PDF server-side", async () => {
  upstream.mockResolvedValueOnce(Response.json({ id, status: "queued" }, { status: 202 }))
    .mockResolvedValueOnce(Response.json({ id, status: "ready", download_url: download }))
    .mockResolvedValueOnce(new Response("%PDF-1.7", { headers: { "Content-Type": "application/pdf" } }));
  expect(await (await send(print)).json()).toEqual({ id, status: "queued" });
  const pdf = await send({ action: "poll", id });
  expect(await pdf.text()).toBe("%PDF-1.7");
  expect(pdf.headers.get("content-disposition")).toMatch(/^attachment/);
  expect(pdf.headers.get("cache-control")).toContain("no-store");
  expect(upstream.mock.calls.map(([url]) => url)).toEqual([
    "http://private.test/api/v1/documents", `http://private.test/api/v1/documents/${id}`,
    "http://private.test" + download,
  ]);
  expect(JSON.parse(String(upstream.mock.calls[0][1]?.body))).toEqual({ kind: "bill", record_id: key, format: "thermal" });
  for (const [, init] of upstream.mock.calls) {
    expect(init).toMatchObject({ redirect: "error", cache: "no-store" });
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer staff");
  }
});

it("never follows mismatched, external or malformed download URLs or echoes upstream failures", async () => {
  for (const url of [
    `https://other.test${download}`, download.replace(id, key), download.split("?")[0],
    `${download}&ticket=extra`, `${download}#fragment`, `${download}%0a`, `${download}/../path`,
  ]) {
    upstream.mockResolvedValueOnce(Response.json({ id, status: "ready", download_url: url }));
    expect((await send(print)).ok).toBe(false);
    expect(upstream).toHaveBeenCalledTimes(1);
    upstream.mockClear();
  }
  upstream.mockResolvedValueOnce(Response.json({ id: key, status: "ready", download_url: download.replace(id, key) }));
  expect((await send({ action: "poll", id })).ok).toBe(false);
  expect(upstream).toHaveBeenCalledTimes(1);
  upstream.mockResolvedValueOnce(Response.json({ error: { message: "private patient details" } }, { status: 409 }));
  const failure = await send(print);
  expect(failure.status).toBe(409);
  expect(await failure.text()).not.toContain("private");
});
