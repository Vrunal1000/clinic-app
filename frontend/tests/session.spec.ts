import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST as login } from "../app/login/session/route";
import { POST as logout } from "../app/dashboard/logout/route";
import { currentUser } from "../lib/api";

vi.mock("server-only", () => ({}));
const staff = "app.localhost:3000";
const fetchMock = vi.fn<typeof fetch>();
function post(host = staff, origin = `http://${staff}`) {
  return new Request(`http://${host}/login/session`, {
    method: "POST",
    headers: { host, origin },
    body: new URLSearchParams({ email: "test@example.test", password: "example", role: "admin" }),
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

it.each([
  ["clinic.localhost:3000", "http://clinic.localhost:3000"],
  [staff, "http://clinic.localhost:3000"], [staff, "http://app.localhost:3001"],
  [staff, "https://app.localhost:3000"], [staff, ""], [staff, "null"],
])("refuses session mutations from %s with origin %s", async (host, origin) => {
  for (const action of [login, logout]) {
    const response = await action(post(host, origin));
    expect(response.status).toBe(403);
    expect(response.headers.has("set-cookie")).toBe(false);
  }
  expect(fetchMock).not.toHaveBeenCalled();
});

it("keeps login tokens in a host-only HttpOnly cookie and expires it on sign-out", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ access_token: "token", token_type: "bearer", expires_in: 900 }));
  const response = await login(post());
  expect(response.status).toBe(303);
  expect(response.headers.get("location")).toBe("/dashboard");
  expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/\/api\/v1\/auth\/login$/), expect.objectContaining({
    body: JSON.stringify({ email: "test@example.test", password: "example" }),
    method: "POST", redirect: "error", cache: "no-store",
  }));
  const cookie = response.headers.get("set-cookie")!;
  expect(cookie).toContain("Max-Age=900");
  expect(cookie).toContain("HttpOnly");
  expect(cookie).toMatch(/SameSite=Lax/i);
  expect(cookie).not.toMatch(/domain=/i);
  expect((await logout(post())).headers.get("set-cookie")).toContain("Max-Age=0");
});

it("requires HTTPS and secure cookies in production", async () => {
  vi.stubEnv("NODE_ENV", "production");
  fetchMock.mockResolvedValueOnce(Response.json({ access_token: "token", token_type: "bearer", expires_in: 60 }));
  expect((await login(post())).status).toBe(403);
  const result = await login(post(staff, `https://${staff}`));
  expect(result.headers.get("set-cookie")).toContain("Secure");
});

it("never forwards login errors or cookies to the browser", async () => {
  fetchMock.mockResolvedValueOnce(new Response("details", { status: 401 }));
  const response = await login(post());
  expect(response.headers.get("location")).toBe("/login?error=credentials");
  expect(response.headers.has("set-cookie")).toBe(false);
});

it("checks dashboard access with the bearer token and propagates rejection", async () => {
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 401 }));
  await expect(currentUser("stale")).rejects.toMatchObject({ status: 401 });
  expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/\/api\/v1\/auth\/me$/), expect.objectContaining({
    headers: expect.objectContaining({ Authorization: "Bearer stale" }), cache: "no-store",
  }));
});
