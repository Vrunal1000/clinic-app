import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { proxy } from "../proxy";
import { resolveSite } from "../lib/api";
import { siteContext } from "../lib/middleware";

vi.mock("server-only", () => ({}));
const fetchMock = vi.fn<typeof fetch>();
function visit(host: string, path = "/", method = "GET") {
  vi.stubEnv("ROOT_DOMAIN", "localhost");
  vi.stubGlobal("fetch", fetchMock);
  return proxy(new NextRequest(`http://localhost:3000${path}`, {
    method,
    headers: { host, "x-forwarded-host": "app.localhost:3000", "x-clinic-lang": "hi" },
  }));
}

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.each(["localhost", "www.localhost"])("resolves main domain paths on %s", async (host) => {
  fetchMock.mockResolvedValue(Response.json({ slug: "clinic" }));
  const result = await visit(host, "/site/clinic/mr?lang=hi");
  expect(result.headers.get("x-middleware-rewrite")).toContain("/site/clinic?lang=hi");
  expect(result.headers.get("x-middleware-request-x-clinic-lang")).toBe("mr");
  expect(fetchMock.mock.calls[0][0]).toContain("host=clinic.localhost");
  const headers = new Headers({ host, "x-clinic-host": host, "x-clinic-slug": "clinic" });
  expect(siteContext(headers, "clinic")).toEqual({ host: "clinic.localhost", basePath: "/site/clinic" });
  expect(siteContext(headers, "other")).toBeNull();
});

it.each([["appointments", "POST"], ["certificate", "GET"], ["rate-card", "GET"]])(
  "routes %s on clinic and main hosts only with its supported method", async (path, method) => {
    fetchMock.mockImplementation(async () => Response.json({ slug: "clinic" }));
    for (const [host, base] of [["localhost", "/site/clinic"], ["alias.test", ""]]) {
      expect((await visit(host, `${base}/${path}`, method)).status).toBe(200);
      expect((await visit(host, `${base}/${path}`, "PUT")).status).toBe(404);
    }
  },
);

it.each(["dr-deshmukh.LOCALHOST.:3000", "deshmukh.example.test:3000"])(
  "checks the public host %s and rewrites without losing query fields", async (host) => {
    fetchMock.mockResolvedValue(Response.json({ slug: "dr-deshmukh" }));
    const result = await visit(host, "/?lang=mr&src=desk&src=qr");
    const target = new URL(result.headers.get("x-middleware-rewrite")!);
    expect(target.pathname).toBe("/site/dr-deshmukh");
    expect(target.search).toBe("?lang=mr&src=desk&src=qr");
    expect(result.headers.get("x-middleware-request-x-clinic-lang")).toBe("mr");
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining(`/api/v1/public/establishments/slug?host=${host.toLowerCase().split(":")[0].replace(/\.$/, "")}`),
      expect.objectContaining({ cache: "no-store", signal: expect.any(AbortSignal) }),
    );
  },
);

it.each(["en", "mr", "hi"])("uses the locale path before the query hint: %s", async (locale) => {
  fetchMock.mockResolvedValueOnce(Response.json({ slug: "dr-deshmukh" }));
  const response = await visit("deshmukh.example.test", `/${locale}?lang=hi&src=poster`);
  expect(response.headers.get("x-middleware-request-x-clinic-lang")).toBe(locale);
  expect(response.headers.get("x-middleware-rewrite")).toContain("/site/dr-deshmukh?lang=hi&src=poster");
});

it.each([
  ["localhost", "/site/app"], ["localhost", "/site/bad.test"], ["localhost", "/site/clinic/fr"],
  ["localhost", "/login"], ["www.localhost", "/dashboard"], ["app.localhost", "/site/other"],
  ["app.localhost", "/en"], ["clinic.localhost", "/fr"], ["clinic.localhost", "/en/login"],
  ["clinic.localhost", "/login/session"], ["clinic.localhost", "/dashboard/logout"],
  ["verified.test", "/dashboard"], ["clinic.localhost", "/site/clinic"],
  ["nested.a.localhost", "/"], ["-bad.localhost", "/"], ["clinic.localhost:99999", "/"],
  ["clinic.localhost@evil.test", "/"], ["api.localhost", "/"],
  ["support.localhost", "/"], ["status.localhost", "/"], ["help.localhost", "/"], ["gov.localhost", "/"],
])("blocks %s%s before contacting the API", async (host, path) => {
  expect((await visit(host, path)).status).toBe(404);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("accepts a published slug allowed by the API even when named assets", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ slug: "assets" }));
  const result = await visit("assets.localhost");
  expect(result.headers.get("x-middleware-rewrite")).toContain("/site/assets");
});

it.each([["localhost", "/"], ["www.localhost", "/"], ["app.localhost", "/login"], ["app.localhost", "/dashboard"]])(
  "passes through %s%s", async (host, path) => {
    expect((await visit(host, path)).headers.get("x-middleware-next")).toBe("1");
    expect(fetchMock).not.toHaveBeenCalled();
  },
);

const imports = "/api/ai/parse-and-translate-tariffs";
const job = "2bc5a104-1225-4ecb-aca3-fb0e1447eaa9";
it.each(["", `/${job}?offset=0&limit=50`, `/${job}/apply`, "/activate", "/poster?version=2", "/publish", "/admin"])(
  "allows the importer path %s only on the staff host", async (suffix) => {
    const response = await visit("app.localhost:3000", imports + suffix);
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    for (const host of ["localhost", "www.localhost", "clinic.localhost", "verified.test"]) {
      expect((await visit(host, imports + suffix)).status).toBe(404);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  },
);

it.each(["/api/v1/tariff-admin", "/api/ai/parse-tariffs", `${imports}-extra`, `${imports}/not-a-job`,
  `${imports}/admin/apply`, `${imports}/${job}/publish`, `${imports}/${job}/apply/other`])(
  "does not expose unrelated staff API paths: %s", async (path) => {
    expect((await visit("app.localhost", path)).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  },
);

it("distinguishes unknown clinics from service outages and never caches errors", async () => {
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response(null, { status: 500 }))
    .mockRejectedValueOnce(new Error("timeout"));
  expect((await visit("unknown.test")).status).toBe(404);
  for (const host of ["demo.localhost", "example.test"]) {
    const result = await visit(host);
    expect(result.status).toBe(503);
    expect(result.headers.get("cache-control")).toContain("no-store");
  }
});

it("rejects invalid custom slugs, incorrect platform slugs and resolution changes", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ slug: "../app" }))
    .mockResolvedValueOnce(Response.json({ slug: "other" }))
    .mockResolvedValueOnce(Response.json({ establishment: { slug: "changed" } }));
  expect((await visit("example.test")).status).toBe(404);
  expect((await visit("demo.localhost")).status).toBe(404);
  await expect(resolveSite("example.test", "demo")).rejects.toMatchObject({ status: 404 });
  expect(fetchMock.mock.calls[2][0]).toContain("/api/v1/public/establishments/resolve?host=example.test");
});
