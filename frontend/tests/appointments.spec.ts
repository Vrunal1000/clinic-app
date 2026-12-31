import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "../app/site/[slug]/appointments/route";
import { POST as change } from "../app/dashboard/appointments/status/route";

vi.mock("server-only", () => ({}));
vi.mock("../lib/api", () => ({ apiBase: "http://private.test/api/v1" }));
vi.mock("../lib/middleware", async (original) => ({
  ...await original<typeof import("../lib/middleware")>(),
  siteContext: (headers: Headers, slug: string) => slug === "clinic"
    ? { host: headers.get("x-clinic-host"), basePath: "/site/clinic" } : null,
}));

const upstream = vi.fn<typeof fetch>();
const key = "297267c1-0d77-47c6-9758-4c07235370eb";
const valid = { name: "सई", mobile: "9876543210", request_type: "callback", consent: true };
const root = "localhost:3000";
const context = { params: Promise.resolve({ slug: "clinic" }) };
function request(body = JSON.stringify(valid), headers: Record<string, string> = {}) {
  return new NextRequest(`http://${root}/site/clinic/appointments`, {
    method: "POST", body, headers: {
      host: root, origin: `http://${root}`, "x-clinic-host": "clinic.localhost",
      "content-type": "application/json", "idempotency-key": key, authorization: "untrusted",
      cookie: "clinic-session=private", ...headers,
    },
  });
}

beforeEach(() => {
  vi.stubGlobal("fetch", upstream);
  vi.stubEnv("ROOT_DOMAIN", "localhost");
});
afterEach(() => {
  upstream.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("checks the real host origin and route context, size, key and fields before forwarding", async () => {
  for (const origin of ["", "null", "http://clinic.localhost:3000", "https://localhost:3000", "http://localhost"]) {
    expect((await POST(request(undefined, { origin }), context)).status).toBe(403);
  }
  expect((await POST(request(), { params: Promise.resolve({ slug: "bad" }) })).status).toBe(404);
  expect((await POST(request(" ".repeat(5000)), context)).status).toBe(413);
  expect((await POST(request(undefined, { "idempotency-key": "bad" }), context)).status).toBe(422);
  for (const extra of [{ consent: false }, { symptoms: "private" }, { establishment_id: key }]) {
    expect((await POST(request(JSON.stringify({ ...valid, ...extra })), context)).status).toBe(422);
  }
  expect(upstream).not.toHaveBeenCalled();
});

it("sends the lookup host, slug and retry key; never forwards credentials or raw upstream responses", async () => {
  upstream.mockResolvedValueOnce(new Response(null, { status: 204 }));
  expect((await POST(request(), context)).status).toBe(204);
  const [url, init] = upstream.mock.calls[0];
  expect(String(url)).toBe("http://private.test/api/v1/public/appointments?host=clinic.localhost&slug=clinic");
  expect(init).toMatchObject({ method: "POST", redirect: "error", cache: "no-store" });
  const headers = new Headers(init?.headers);
  expect(headers.get("idempotency-key")).toBe(key);
  expect(headers.has("cookie") || headers.has("authorization")).toBe(false);
  expect(JSON.parse(String(init?.body))).toEqual(valid);
  for (const status of [429, 409, 422, 404, 500, 200]) {
    upstream.mockResolvedValueOnce(new Response("private", { status }));
    const result = await POST(request(), context);
    expect(result.status).toBe([500, 200].includes(status) ? 503 : status);
    expect(result.headers.get("cache-control")).toContain("no-store");
    expect(await result.text()).not.toContain("private");
  }
});

it("uses only a single trusted ingress address in production and caps attempts", async () => {
  vi.stubEnv("NODE_ENV", "production");
  const headers = { origin: `https://${root}`, "x-real-ip": "203.0.113.1" };
  expect((await POST(request(undefined, { ...headers, "x-real-ip": "" }), context)).status).toBe(503);
  upstream.mockImplementation(async () => new Response(null, { status: 204 }));
  for (let n = 0; n < 20; n++) {
    expect((await POST(request(undefined, headers), context)).status).toBe(204);
  }
  expect((await POST(request(undefined, { ...headers, "x-forwarded-for": "1.2.3.4" }), context)).status).toBe(429);
  expect(upstream).toHaveBeenCalledTimes(20);
});

it("checks staff origin and session and sends only the status transition", async () => {
  const host = "app.localhost:3000";
  function update(origin: string, cookie: string) {
    return change(new NextRequest(`http://${host}/dashboard/appointments/status`, {
      method: "POST", headers: { host, origin, cookie },
      body: new URLSearchParams({ id: key, expected_status: "new", status: "closed", page: "2" }),
    }));
  }
  expect((await update(`http://${root}`, "clinic-session=staff")).status).toBe(403);
  expect((await update(`http://${host}`, "")).headers.get("location")).toContain("/login");
  expect(upstream).not.toHaveBeenCalled();
  upstream.mockResolvedValueOnce(new Response(null, { status: 204 }));
  const result = await update(`http://${host}`, "clinic-session=staff");
  expect(result.status).toBe(303);
  expect(result.headers.get("location")).toContain("/dashboard/appointments?page=2");
  const [url, init] = upstream.mock.calls[0];
  expect(String(url)).toMatch(new RegExp(`/appointments/${key}$`));
  expect(new Headers(init?.headers).get("authorization")).toBe("Bearer staff");
  expect(JSON.parse(String(init?.body))).toEqual({ status: "closed", expected_status: "new" });
});
