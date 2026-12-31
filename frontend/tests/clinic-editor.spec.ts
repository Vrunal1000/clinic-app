import { NextRequest } from "next/server";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DELETE, GET, PATCH, POST, PUT } from "../app/dashboard/clinic/data/[resource]/route";
import { localized, missing, updateTranslation } from "../app/dashboard/clinic/translations";
import { changes, loadDraft, type Rate } from "../app/dashboard/clinic/service";
import { Preview } from "../app/dashboard/clinic/fields";
import { Tariffs } from "../app/dashboard/clinic/tariffs";

vi.mock("server-only", () => ({}));
const network = vi.fn<typeof fetch>();
const staff = "app.localhost:3000";
const clinic = "11f7582c-f608-4b23-b720-a4504cc68616";
const id = "1a9a4cef-73ae-4619-9169-39b5148b29f4";
const owner = { role: "clinic_owner", establishment_id: clinic };

function call(method: "GET" | "PATCH" | "POST" | "PUT" | "DELETE", path: string,
  body?: BodyInit, headers: Record<string, string> = {}) {
  const request = new NextRequest(`http://${staff}/dashboard/clinic/data/${path}`, {
    method, body, headers: {
      host: staff, cookie: "clinic-session=owner-token", origin: `http://${staff}`,
      ...(typeof body === "string" && { "Content-Type": "application/json" }), ...headers,
    },
  });
  return { GET, PATCH, POST, PUT, DELETE }[method](request, {
    params: Promise.resolve({ resource: path.split("?")[0] }),
  });
}

beforeEach(() => {
  vi.stubEnv("ROOT_DOMAIN", "localhost");
  vi.stubGlobal("fetch", network);
});
afterEach(() => {
  network.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("checks the staff host, session and origin before using the owner API", async () => {
  expect((await call("GET", "profile", undefined, { host: "demo.localhost" })).status).toBe(403);
  expect((await call("GET", "certificate", undefined, { cookie: "" })).status).toBe(401);
  expect((await call("DELETE", "certificate", undefined, { origin: "" })).status).toBe(403);
  expect((await call("PATCH", "profile", "{}", { origin: "http://demo.localhost" })).status).toBe(403);
  expect(network).not.toHaveBeenCalled();
});

it.each(["clinic_admin", "staff", "superadmin"])("excludes %s even from reads", async (role) => {
  network.mockResolvedValueOnce(Response.json({ ...owner, role }));
  expect((await call("GET", "rates")).status).toBe(403);
  expect(network).toHaveBeenCalledTimes(1);
});

it("uses the session clinic and flags a legacy certificate without relaying its URL", async () => {
  network.mockResolvedValueOnce(Response.json(owner)).mockResolvedValueOnce(Response.json({
    name_en: "Clinic", certificate_file_url: "https://example.test/private.pdf",
  }));
  const response = await call("GET", "profile");
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.json()).toEqual({ name_en: "Clinic", legacyCertificate: true });
  const [url, init] = network.mock.calls[1];
  expect(url).toContain(`/api/v1/establishments/${clinic}`);
  expect(new Headers(init?.headers).get("authorization")).toBe("Bearer owner-token");
});

it("updates practitioner translations without rewriting council identifiers", async () => {
  const body = JSON.stringify({ translations: { mr: { full_name: "डॉ. काळे" } } });
  network.mockResolvedValueOnce(Response.json(owner)).mockResolvedValueOnce(Response.json({ id }));
  expect((await call("PATCH", `practitioners?id=${id}`, body)).ok).toBe(true);
  expect(network.mock.calls[1][0]).toContain(`/api/v1/practitioners/${id}`);
  expect(network.mock.calls[1][1]).toMatchObject({ method: "PATCH", body });
});

it("limits the editor to owner fields and known routes", async () => {
  network.mockImplementation(async () => Response.json(owner));
  for (const [path, data] of [
    ["profile", { certificate_file_url: "https://example.test/file" }],
    ["profile", { is_published: true }], [`rates?id=${id}`, { min_rate_inr: "0" }],
    ["practitioners?id=wrong", { is_active: false }], ["profile?id=other", { phone: "123" }],
  ] as const) {
    expect((await call("PATCH", path, JSON.stringify(data))).ok).toBe(false);
  }
  expect(network.mock.calls.every(([url]) => String(url).endsWith("/auth/me"))).toBe(true);
});

it("removes internal pricing bounds from rate lists and saved rows", async () => {
  const rate = { id, standard_rate_inr: "100.05", min_rate_inr: "10", max_rate_inr: "500" };
  network.mockResolvedValueOnce(Response.json(owner))
    .mockResolvedValueOnce(Response.json({ items: [rate], next_cursor: null }))
    .mockResolvedValueOnce(Response.json(owner)).mockResolvedValueOnce(Response.json(rate));
  const safe = { id, standard_rate_inr: "100.05" };
  expect(await (await call("GET", "rates")).json()).toEqual({ items: [safe], next_cursor: null });
  expect(await (await call("PATCH", `rates?id=${id}`, '{"name_hi":"जाँच"}')).json()).toEqual(safe);
  expect(network.mock.calls[3][0]).toContain(`/api/v1/tariff-items/${id}`);
});

it("publishes exactly the revision reviewed, preserving stale draft conflicts", async () => {
  network.mockResolvedValueOnce(Response.json(owner)).mockResolvedValueOnce(
    Response.json({ error: { message: "Draft changed" } }, { status: 409 }));
  const body = JSON.stringify({ draft_id: id, revision: 4 });
  const response = await call("POST", "publish", body);
  expect(response.status).toBe(409);
  expect(network.mock.calls[1][0]).toContain("/api/v1/tariff-versions/publish");
  expect(network.mock.calls[1][1]).toMatchObject({ method: "POST", body });
});

it("reviews the entire saved draft, not importer jobs, before allowing publication", async () => {
  const item: Rate = {
    id, version_id: id, is_active: true, code: "EX", category: "consultation", standard_rate_inr: "95.05",
    name_en: "Exam", name_mr: "तपासणी", name_hi: "", description_en: "", description_mr: "", description_hi: "",
  };
  const review = { draft_id: id, revision: 4, version: 3, live_version: 2, website_live: true,
    changes: [{ code: item.code, before: null, after: item }] };
  network.mockResolvedValueOnce(Response.json(owner)).mockResolvedValueOnce(Response.json({ ...review, jobs: [{}] }));
  expect(await (await call("GET", "review")).json()).toEqual(review);
  expect(network.mock.calls[1][0]).toContain("/api/v1/ai/parse-tariffs");
  const markup = renderToStaticMarkup(createElement(Tariffs, {
    items: [item], review, dirty: false, setDirty: vi.fn(), run: vi.fn(),
  }));
  expect(markup).toContain("Published: 2 · Draft 3");
  expect(markup).toContain("₹95.05");
  expect(markup).toContain("Missing service names: EX");
  expect(markup).toMatch(/<button[^>]+disabled[^>]*>Publish version 3/);
});

it("sends a single certificate file and supports removal", async () => {
  const data = new FormData();
  data.set("file", new File(["%PDF"], "registration.pdf", { type: "application/pdf" }));
  network.mockResolvedValueOnce(Response.json(owner)).mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(Response.json(owner)).mockResolvedValueOnce(new Response(null, { status: 204 }));
  expect((await call("PUT", "certificate", data)).ok).toBe(true);
  expect(network.mock.calls[1][0]).toContain("/api/v1/certificate");
  const init = network.mock.calls[1][1];
  expect(init?.method).toBe("PUT");
  expect((init?.body as FormData).get("file")).toMatchObject({ name: "registration.pdf" });
  expect((await call("DELETE", "certificate")).status).toBe(204);
  expect(network.mock.calls[3][1]?.method).toBe("DELETE");
});

it("loads a replaced registration’s re-upload status privately", async () => {
  const status = { content_type: null, needs_reupload: true };
  network.mockResolvedValueOnce(Response.json(owner)).mockResolvedValueOnce(Response.json(status));
  const result = await call("GET", "certificate");
  expect(await result.json()).toEqual(status);
  expect(result.headers.get("cache-control")).toContain("no-store");
  expect(network.mock.calls[1][0]).toContain("/api/v1/certificate");
});

it("rejects duplicate and oversized certificate files before sending them upstream", async () => {
  network.mockImplementation(async () => Response.json(owner));
  const files = new FormData();
  files.append("file", new File(["a"], "a.pdf"));
  files.append("file", new File(["b"], "b.pdf"));
  expect((await call("PUT", "certificate", files)).status).toBe(400);
  expect((await call("PUT", "certificate", files, { "content-length": "12000000" })).status).toBe(413);
  expect(network.mock.calls.every(([url]) => String(url).endsWith("/auth/me"))).toBe(true);
});

it("previews partial translations with field-level fallback and reports only actual gaps", () => {
  const row = { address: "Pune", district: "", translations: { mr: { address: "पुणे" } } };
  expect(localized(row, "address", "mr")).toBe("पुणे");
  expect(localized(row, "address", "hi")).toBe("Pune");
  expect(missing(row, ["address", "district"], "hi")).toEqual(["address"]);
  const changed = updateTranslation(row, "address", "hi", "पुणे");
  expect(changed.translations).toEqual({ mr: { address: "पुणे" }, hi: { address: "पुणे" } });
  expect(localized(updateTranslation(changed, "address", "mr", ""), "address", "mr")).toBe("Pune");
  expect(row.translations.mr.address).toBe("पुणे");
});

it("keeps official name columns separate and uses English schedule slots when untranslated", () => {
  const row = { name_en: "Care", name_hi: "", name_mr: "", consultation_timings: [{ days: "Mon", hours: "10–12" }] };
  expect(updateTranslation(row, "name", "mr", "सेवा")).toEqual({ ...row, name_mr: "सेवा" });
  expect(localized(row, "consultation_timings", "mr")).toEqual(row.consultation_timings);
  expect(missing(row, ["name", "consultation_timings"], "mr")).toEqual(["name", "consultation_timings"]);
});

it("warns when only part of a schedule is translated or English text is missing", () => {
  const slot = { days: "Mon", hours: "10–12" };
  const row = { specialization: "", consultation_timings: [slot, slot],
    translations: { mr: { specialization: "उदाहरण", consultation_timings: [slot] } } };
  expect(missing(row, ["specialization"], "en")).toEqual(["specialization"]);
  expect(missing(row, ["consultation_timings"], "mr")).toEqual(["consultation_timings"]);
});

it("renders pending edits and English fallbacks together without changing the standard charge", () => {
  const saved = { name_en: "Exam", name_mr: "", description_en: "Includes report", standard_rate_inr: "95.05" };
  const edited = { ...saved, name_mr: "तपासणी" };
  expect(changes(saved, edited)).toEqual({ name_mr: "तपासणी" });
  const markup = renderToStaticMarkup(createElement(Preview, {
    row: edited, fields: { name: "Service", description: "Description" }, language: "mr",
  }));
  expect(markup).toContain("तपासणी");
  expect(markup).toContain("Includes report");
  expect(markup).toContain('lang="en"');
});

it("loads all draft pages and refuses rows from a previous version after publishing", async () => {
  const draft = { draft_id: id, revision: 1, changes: [] };
  network.mockImplementation(async (url) => {
    if (String(url).endsWith("review")) return Response.json(draft);
    const last = String(url).includes(`cursor=${id}`);
    return Response.json({ items: [{ id: last ? clinic : id, version_id: id }], next_cursor: last ? null : id });
  });
  expect((await loadDraft()).items.map((item) => item.id)).toEqual([id, clinic]);
  draft.draft_id = clinic;
  await expect(loadDraft()).rejects.toThrow(/refresh/i);
});
