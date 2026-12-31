import type { NextRequest } from "next/server";
import { apiBase, ApiError, currentUser } from "../../../../lib/api";
import { staffHost } from "../../../../lib/middleware";
import { sessionName, validOrigin } from "../../../../lib/session";
import { canManage } from "../../tariffs/review";
import { bill, command, correction, estimate, job, rates, records, type Command } from "../contract";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const limit = 16 * 1024;

function failure(status: number) {
  return Response.json({ error: "Request failed" }, { status, headers });
}

async function readCommand(req: NextRequest) {
  if (req.nextUrl.search) return failure(400);
  if (!req.body || !/^application\/json(?:;|$)/i.test(req.headers.get("content-type") ?? "")) return failure(415);
  if (Number(req.headers.get("content-length")) > limit) return failure(413);
  let size = 0;
  const body = req.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      size += chunk.byteLength;
      if (size > limit) throw new RangeError();
      controller.enqueue(chunk);
    },
  }));
  try {
    return command.parse(await new Response(body).json());
  } catch {
    return failure(size > limit ? 413 : 422);
  }
}

type Target = { path: string; method: "POST" | "GET" | "PATCH" | "DELETE"; body?: object };

function target(cmd: Command): Target {
  const { action } = cmd;
  switch (action) {
    case "check": return { path: "/billing/rates?limit=1", method: "GET" };
    case "list":
    case "rates": {
      const path = action === "rates" ? "billing/rates" : cmd.collection;
      return { path: `/${path}?limit=100${cmd.cursor ? `&cursor=${cmd.cursor}` : ""}`, method: "GET" };
    }
    case "open": return { path: `/${cmd.collection}/${cmd.id}`, method: "GET" };
    case "remove": return { path: `/${cmd.collection}/${cmd.id}/lines/${cmd.line_id}`, method: "DELETE" };
    case "createBill":
    case "createEstimate":
    case "print": {
      const { action, ...body } = cmd;
      const path = { createBill: "/bills", createEstimate: "/estimates", print: "/documents" }[action];
      return { path, method: "POST", body };
    }
    case "poll": return { path: `/documents/${cmd.id}`, method: "GET" };
    case "issue": return { path: `/estimates/${cmd.id}/issue`, method: "POST" };
    case "finalize":
    case "reissue": return { path: `/bills/${cmd.id}/${action}`, method: "POST" };
    case "edit":
    case "billLine":
    case "estimateLine":
    case "cancel":
    case "decision": {
      const { action, id, ...body } = cmd;
      const path = {
        edit: `/bills/${id}`, billLine: `/bills/${id}/lines`, estimateLine: `/estimates/${id}/lines`,
        cancel: `/bills/${id}/cancel`, decision: `/estimates/${id}/decision`,
      }[action];
      return { path, method: action === "edit" ? "PATCH" : "POST", body };
    }
  }
}

async function upstreamError(response: Response) {
  const { status } = response;
  if (status === 409 || status === 422) {
    const payload = await response.json().catch(() => null);
    const known = correction.safeParse(payload?.error?.code);
    if (known.success) return Response.json({ code: known.data }, { status, headers });
  }
  return failure(status >= 400 && status < 500 ? status : 503);
}

export async function POST(req: NextRequest) {
  if (!staffHost(req.headers.get("host")) || !validOrigin(req)) return failure(403);
  const token = req.cookies.get(sessionName())?.value;
  if (!token || !/^[\w.~+/-]+=*$/.test(token)) return failure(401);
  const cmd = await readCommand(req);
  if (cmd instanceof Response) return cmd;
  try {
    const user = await currentUser(token);
    const manager = canManage(user.role);
    if (!user.establishment_id || (!manager && user.role !== "staff")) return failure(403);
    // These IDs are preconditions only. Authorization always comes from the current cookie.
    if (req.headers.get("X-Billing-User") !== user.id ||
        req.headers.get("X-Billing-Clinic") !== user.establishment_id) return failure(403);
    if ((cmd.action === "cancel" || cmd.action === "reissue") && !manager) return failure(403);

    const { method, path, body } = target(cmd);
    const outbound = new Headers({ Authorization: `Bearer ${token}` });
    if (body) outbound.set("Content-Type", "application/json");
    if (cmd.action === "issue" || cmd.action === "finalize") outbound.set("X-Draft-Revision", cmd.revision);
    if (cmd.action === "finalize") outbound.set("Idempotency-Key", cmd.key);
    const options = {
      headers: outbound, cache: "no-store", redirect: "error",
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(30_000)]),
    } as const;
    const response = await fetch(apiBase + path, { ...options, method, body: JSON.stringify(body) });
    if (!response.ok) return upstreamError(response);
    const data: unknown = await response.json();
    if (cmd.action === "check") {
      // A valid identity alone does not grant billing access after a plan downgrade.
      if (response.status !== 200 || !rates.safeParse(data).success) return failure(502);
      return new Response(null, { status: 204, headers });
    }
    if (cmd.action === "print" || cmd.action === "poll") {
      const { id, status, download_url } = job.parse(data);
      if (cmd.action === "poll" && id !== cmd.id) return failure(502);
      if (status !== "ready") return Response.json({ id, status }, { headers });
      // The API signs a relative path. Never forward tickets or caller-supplied destinations to the browser.
      const prefix = `/api/v1/documents/${id}/download?ticket=`;
      if (!download_url?.startsWith(prefix)) return failure(502);
      const ticket = download_url.slice(prefix.length);
      if (!/^[A-Za-z0-9._-]{1,1024}$/.test(ticket)) return failure(502);
      const pdf = await fetch(`${apiBase}/documents/${id}/download?ticket=${ticket}`, {
        ...options, headers: { Authorization: `Bearer ${token}` },
      });
      if (!pdf.ok) return upstreamError(pdf);
      if (!pdf.body || pdf.status !== 200 || pdf.headers.get("content-type")?.split(";")[0] !== "application/pdf") {
        return failure(502);
      }
      return new Response(pdf.body, { headers: {
        ...headers, "Content-Type": "application/pdf", "Content-Disposition": 'attachment; filename="document.pdf"',
        "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
      } });
    }
    const schema = cmd.action === "rates" ? rates : cmd.action === "list" ? records :
      path.startsWith("/bills") ? bill : estimate;
    return Response.json(schema.parse(data), { headers });
  } catch (error) {
    if (error instanceof ApiError && [401, 402, 403].includes(error.status)) return failure(error.status);
    return failure(503);
  }
}
