import type { NextRequest } from "next/server";
import { z } from "zod";
import { apiBase } from "../../../../lib/api";
import { sessionName, sessionRedirect, validOrigin } from "../../../../lib/session";

const status = z.enum(["new", "contacted", "closed"]);
const transition = z.strictObject({
  id: z.uuid(),
  status,
  expected_status: status,
  page: z.string().regex(/^[1-9]\d{0,7}$/),
});

export async function POST(request: NextRequest) {
  if (!validOrigin(request)) return new Response(null, { status: 403 });
  const token = request.cookies.get(sessionName())?.value;
  if (!token || !/^[\w.~+/-]+=*$/.test(token)) return sessionRedirect("/login");
  if (request.headers.get("content-type")?.split(";")[0] !== "application/x-www-form-urlencoded"
    || Number(request.headers.get("content-length")) > 1024) return new Response(null, { status: 400 });
  const form = await request.formData().catch(() => null);
  const parsed = transition.safeParse(form && Object.fromEntries(form));
  if (!parsed.success) return new Response(null, { status: 400 });
  const { id, page, ...change } = parsed.data;
  const back = `/dashboard/appointments?page=${page}`;
  try {
    const response = await fetch(`${apiBase}/appointments/${id}`, {
      method: "PATCH", cache: "no-store", redirect: "error",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(8000), body: JSON.stringify(change),
    });
    if (response.status === 401) return sessionRedirect("/login?error=expired");
    if (response.status === 204) return sessionRedirect(`${back}&result=saved`);
    if ([404, 409].includes(response.status)) return sessionRedirect(`${back}&result=changed`);
  } catch {
    // No upstream details or identifiers in browser-visible errors.
  }
  return sessionRedirect(`${back}&result=failed`);
}
