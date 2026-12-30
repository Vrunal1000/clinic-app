import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET as dashboard, POST as upload } from "../app/api/ai/parse-and-translate-tariffs/route";
import { GET as job, PATCH as review } from "../app/api/ai/parse-and-translate-tariffs/[job_id]/route";
import { POST as apply } from "../app/api/ai/parse-and-translate-tariffs/[job_id]/apply/route";
import { GET as preview } from "../app/api/ai/parse-and-translate-tariffs/[job_id]/source/route";
import { POST as activate } from "../app/api/ai/parse-and-translate-tariffs/activate/route";
import { PATCH as admin } from "../app/api/ai/parse-and-translate-tariffs/admin/route";
import { GET as download, POST as poster } from "../app/api/ai/parse-and-translate-tariffs/poster/route";
import { POST as publish } from "../app/api/ai/parse-and-translate-tariffs/publish/route";
import config from "../next.config";

vi.mock("server-only", () => ({}));
const fetchMock = vi.fn<typeof fetch>();
const staff = "app.localhost:3000";
const base = `http://${staff}/api/ai/parse-and-translate-tariffs`;
const upstream = "/api/v1/ai/parse-tariffs";
const id = "2bc5a104-1225-4ecb-aca3-fb0e1447eaa9";
const ctx = { params: Promise.resolve({ job_id: id }) };
const draft = { draft_id: id, revision: 0 };
const row = {
  id, source_text: "CBC ₹120", source_page: null, code: "CBC", category: null,
  name_en: "CBC", name_hi: "CBC रक्त परीक्षण", name_mr: "CBC रक्त तपासणी", price_text: "120.00",
  flags: [], translated: ["hi", "mr"], approved: false, selected: true, action: "add", eligible: true,
};
const uploadHeaders = { "Idempotency-Key": id, "Content-Type": "multipart/form-data; boundary=file" };
const envelope = 11 * 1024 ** 2;

function request(path = "", method = "GET", body?: BodyInit, headers: Record<string, string> = {}) {
  return new NextRequest(base + path, {
    method, body, duplex: "half",
    headers: {
      host: staff, cookie: "other=x; clinic-session=staff-token", authorization: "Bearer untrusted",
      ...(method !== "GET" && { origin: `http://${staff}`, "Content-Type": "application/json" }),
      ...headers,
    },
  });
}

beforeEach(() => {
  vi.stubEnv("ROOT_DOMAIN", "localhost");
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("rejects wrong hosts, missing sessions and cross-origin reads or mutations before fetch", async () => {
  expect((await dashboard(request("", "GET", undefined, { host: "clinic.localhost" }))).status).toBe(403);
  expect((await dashboard(request("", "GET", undefined, { cookie: "" }))).status).toBe(401);
  expect((await dashboard(request("", "GET", undefined, { origin: "http://clinic.localhost" }))).status).toBe(403);
  for (const origin of ["", "null", "https://app.localhost:3000", "http://clinic.localhost"]) {
    expect((await activate(request("/activate", "POST", "{}", { origin }))).status).toBe(403);
  }
  vi.stubEnv("NODE_ENV", "production");
  expect((await dashboard(request())).status).toBe(401);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("rejects an invalid bearer cookie without forwarding it", async () => {
  const response = await dashboard(request("", "GET", undefined, { cookie: "clinic-session=bad%0Atoken" }));
  expect(response.status).toBe(401);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("accepts only bounded page numbers and private normalized JPEG previews", async () => {
  const page = (n: number) => preview(request(`/${id}/source?page=${n}`), ctx);
  expect((await page(11)).status).toBe(400);
  expect(fetchMock).not.toHaveBeenCalled();
  fetchMock.mockResolvedValueOnce(new Response("preview", { headers: { "Content-Type": "image/jpeg" } }));
  const response = await page(1);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.text()).toBe("preview");
  fetchMock.mockResolvedValueOnce(new Response("not a preview"));
  expect((await page(2)).status).toBe(502);
});

it("uses only the host session as a bearer and keeps responses private", async () => {
  vi.stubEnv("NODE_ENV", "production");
  fetchMock.mockResolvedValueOnce(Response.json(draft, { headers: { "set-cookie": "bad", "cache-control": "public" } }));
  const result = await dashboard(request("", "GET", undefined, { cookie: "__Host-clinic-session=trusted" }));
  expect(await result.json()).toEqual(draft);
  expect(result.headers.get("cache-control")).toBe("private, no-store");
  expect(result.headers.has("set-cookie")).toBe(false);
  const [url, options] = fetchMock.mock.calls[0];
  expect(String(url)).toMatch(/\/api\/v1\/ai\/parse-tariffs$/);
  expect(options).toMatchObject({ method: "GET", cache: "no-store", redirect: "error" });
  const headers = new Headers(options?.headers);
  expect(headers.get("authorization")).toBe("Bearer trusted");
  expect(headers.has("cookie")).toBe(false);
});

it("streams multipart data and the idempotency key, including the last byte of the envelope", async () => {
  expect(config.experimental?.proxyClientMaxBodySize).toBeGreaterThan(envelope);
  let received = 0;
  fetchMock.mockImplementationOnce(async (_, init) => {
    const bytes = await new Response(init?.body).arrayBuffer();
    received = bytes.byteLength;
    return Response.json({ job_id: id, status: "queued" }, { status: 202 });
  });
  const result = await upload(request("", "POST", new Uint8Array(envelope), uploadHeaders));
  expect(result.status).toBe(202);
  expect(received).toBe(envelope);
  expect(await result.json()).toEqual({ job_id: id, status: "queued" });
  const [url, init] = fetchMock.mock.calls[0];
  expect(String(url).endsWith(upstream)).toBe(true);
  expect(init).toMatchObject({ method: "POST", duplex: "half", body: expect.any(ReadableStream) });
  const headers = new Headers(init?.headers);
  expect(headers.get("content-type")).toBe(uploadHeaders["Content-Type"]);
  expect(headers.get("idempotency-key")).toBe(id);
});

it("rejects invalid upload metadata and advertised oversize before contacting the API", async () => {
  for (const key of ["", "invalid"]) {
    expect((await upload(request("", "POST", "body", { ...uploadHeaders, "Idempotency-Key": key }))).status).toBe(400);
  }
  for (const type of ["application/json", "multipart/form-data"]) {
    expect((await upload(request("", "POST", "body", { ...uploadHeaders, "Content-Type": type }))).status).toBe(415);
  }
  const large = request("", "POST", "body", { ...uploadHeaders, "content-length": String(envelope + 1) });
  expect((await upload(large)).status).toBe(413);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("preserves multipart framing and FastAPI's file-size error within the envelope", async () => {
  const form = new FormData();
  const size = 10 * 1024 ** 2 + 1;
  form.set("file", new Blob([new Uint8Array(size)]), "large.pdf");
  const error = { code: "FILE_TOO_LARGE", message: "Maximum file size is 10 MB.", request_id: "abc123" };
  let received: File | undefined;
  fetchMock.mockImplementationOnce(async (_, init) => {
    const body = await new Response(init?.body, { headers: init?.headers }).formData();
    received = body.get("file") as File;
    return Response.json({ error }, { status: 413 });
  });
  const response = await upload(new NextRequest(base, {
    method: "POST", body: form,
    headers: { host: staff, origin: `http://${staff}`, cookie: "clinic-session=staff-token", "idempotency-key": id },
  }));
  expect(received?.name).toBe("large.pdf");
  expect(received?.size).toBe(size);
  expect(response.status).toBe(413);
  expect(await response.json()).toEqual({ error });
});

it("stops chunked uploads exceeding the limit even without content-length", async () => {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(envelope));
      controller.enqueue(new Uint8Array(1));
      controller.close();
    },
  });
  fetchMock.mockImplementationOnce(async (_, init) => {
    await new Response(init?.body).arrayBuffer();
    return Response.json({});
  });
  const result = await upload(request("", "POST", stream, uploadHeaders));
  expect(result.status).toBe(413);
  expect(result.headers.get("cache-control")).toBe("private, no-store");
});

it("passes paged job metadata and validated rows, but drops private row fields", async () => {
  const data = { job_id: id, ...draft, counts: { selected: 51 }, rows: [row] };
  fetchMock.mockResolvedValueOnce(Response.json({ ...data, rows: [{ ...row, internal: "private" }] }));
  const result = await job(request(`/${id}?offset=50&limit=50`), ctx);
  expect(await result.json()).toEqual(data);
  expect(String(fetchMock.mock.calls[0][0]).endsWith(`${upstream}/${id}?offset=50&limit=50`)).toBe(true);
});

it("defaults to the first 50 rows and rejects a missing job body", async () => {
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
  expect((await job(request(`/${id}`), ctx)).status).toBe(502);
  expect(String(fetchMock.mock.calls[0][0]).endsWith(`${upstream}/${id}?offset=0&limit=50`)).toBe(true);
});

it.each([{ id: "bad" }, { price_text: 99 }, { flags: [42] }, { eligible: null }, { source_text: undefined }])(
  "rejects invalid job row %j without echoing the source", async (change) => {
    fetchMock.mockResolvedValueOnce(Response.json({ rows: [{ ...row, ...change }] }));
    const result = await job(request(`/${id}`), ctx);
    expect(result.status).toBe(502);
    expect(await result.text()).not.toContain(row.source_text);
  },
);

it("rejects malformed IDs, pagination, unexpected query keys and invalid poster versions", async () => {
  expect((await job(request("/bad"), { params: Promise.resolve({ job_id: "bad" }) })).status).toBe(400);
  for (const query of ["offset=-1", "limit=0", "limit=2&limit=1", "establishment=other"]) {
    expect((await job(request(`/${id}?${query}`), ctx)).status).toBe(400);
  }
  for (const query of ["", "?version=0", "?version=1.5", "?version=1&version=2"]) {
    expect((await download(request(`/poster${query}`))).status).toBe(400);
  }
  expect(fetchMock).not.toHaveBeenCalled();
});

it.each([
  ["PATCH", `/${id}`, review, { action: "approve", review_revision: 1 }, `${upstream}/${id}`],
  ["POST", `/${id}/apply`, apply, { ...draft, review_revision: 1 }, `${upstream}/${id}/apply`],
  ["POST", "/activate", activate, { version: 1 }, `${upstream}/activate`],
  ["POST", "/publish", publish, draft, "/api/v1/tariff-versions/publish"],
  ["PATCH", "/admin", admin, { email: "staff@example.test", enabled: true }, "/api/v1/tariff-admin"],
  ["POST", "/poster", poster, { version: 1, action: "retry" }, `${upstream}/poster`],
  ["POST", "/poster", poster, { version: 2, action: "displayed" }, `${upstream}/poster`],
] as const)("forwards %s %s as JSON to the correct API", async (method, path, handler, body, target) => {
  fetchMock.mockResolvedValueOnce(Response.json({ status: "ok" }));
  expect((await handler(request(path, method, JSON.stringify(body)), ctx)).status).toBe(200);
  const [url, init] = fetchMock.mock.calls[0];
  expect(String(url).endsWith(target)).toBe(true);
  expect(init?.method).toBe(method);
  expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
  expect(JSON.parse(String(init?.body))).toEqual(body);
});

it("bounds JSON and rejects unexpected mutation fields locally", async () => {
  expect((await activate(request("/activate", "POST", "{}", { "Content-Type": "text/plain" }))).status).toBe(415);
  expect((await review(request(`/${id}`, "PATCH", "x".repeat(2 ** 20)), ctx)).status).toBe(413);
  for (const body of ["{", "[]", "null", "{}", '{"enabled":true}']) {
    expect((await activate(request("/activate", "POST", body))).status).toBe(400);
  }
  expect((await poster(request("/poster", "POST", '{"version":1,"action":"publish"}'))).status).toBe(400);
  expect((await publish(request("/publish", "POST", "{}"))).status).toBe(400);
  expect((await admin(request("/admin", "PATCH", '{"email":"a@b.com","enabled":1}'))).status).toBe(400);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("serves only the requested PDF as a private download", async () => {
  fetchMock.mockResolvedValueOnce(new Response("%PDF-1.7", { headers: { "content-type": "application/pdf" } }))
    .mockResolvedValueOnce(new Response("<html>not a poster</html>"));
  const result = await download(request("/poster?version=2"));
  expect(String(fetchMock.mock.calls[0][0]).endsWith(`${upstream}/poster?version=2`)).toBe(true);
  expect(result.headers.get("content-type")).toBe("application/pdf");
  expect(result.headers.get("content-disposition")).toMatch(/^attachment;.*2\.pdf/);
  expect(result.headers.get("cache-control")).toBe("private, no-store");
  expect(await result.text()).toBe("%PDF-1.7");
  expect((await download(request("/poster?version=2"))).status).toBe(502);
});

it("rejects an oversized poster before streaming it to the browser", async () => {
  fetchMock.mockResolvedValueOnce(new Response("large", {
    headers: { "content-type": "application/pdf", "content-length": String(64 * 1024 ** 2) },
  }));
  expect((await download(request("/poster?version=2"))).status).toBe(502);
});

it("preserves typed API conflicts and never leaks unstructured errors or network details", async () => {
  const error = { code: "CONFLICT", message: "Refresh and compare.", request_id: "abc123" };
  fetchMock.mockResolvedValueOnce(Response.json({ error: { ...error, detail: "private" }, raw: "private" }, { status: 409 }))
    .mockResolvedValueOnce(new Response("private", { status: 500 }))
    .mockRejectedValueOnce(new Error("private"));
  const result = await publish(request("/publish", "POST", JSON.stringify(draft)));
  expect(result.status).toBe(409);
  expect(await result.json()).toEqual({ error });
  for (const status of [500, 503]) {
    const response = await dashboard(request());
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.text()).not.toContain("private");
  }
});
