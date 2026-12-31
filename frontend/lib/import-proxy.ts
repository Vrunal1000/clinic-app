import "server-only";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { staffHost } from "./middleware";
import { sessionName, validOrigin } from "./session";

type StaticOperation = "dashboard" | "upload" | "activate" | "admin" | "publish" | "download" | "poster";
type JobOperation = "job" | "review" | "apply" | "source";
type Operation = StaticOperation | JobOperation;

const api = (process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000").replace(/\/+$/, "") + "/api/v1";
const base = "/ai/parse-tariffs";
const noStore = { "Cache-Control": "private, no-store" };
const uploadLimit = 11 * 1024 ** 2;
const jsonLimit = 256 * 1024;
const posterLimit = 32 * 1024 ** 2;
const multipart = /^multipart\/form-data\s*;\s*boundary=(?:"[^"]{1,70}"|[\w'+.-]{1,70})$/i;

const revision = z.int().nonnegative();
const draft = z.strictObject({ draft_id: z.uuid(), revision });
const bodies = {
  review: z.looseObject({}), // FastAPI validates the different review actions.
  apply: draft.extend({ review_revision: revision.optional() }),
  publish: draft,
  activate: z.strictObject({ version: z.int().positive() }),
  admin: z.strictObject({ email: z.email(), enabled: z.boolean() }),
  poster: z.strictObject({ version: z.int().positive(), action: z.enum(["retry", "displayed"]) }),
};
const row = z.object({
  id: z.uuid(), source_text: z.string(), source_page: z.number().nullable(),
  code: z.string(), category: z.string().nullable(), name_en: z.string(),
  name_hi: z.string(), name_mr: z.string(), price_text: z.string(),
  transliteration_hi: z.string().max(200).optional(), transliteration_mr: z.string().max(200).optional(),
  flags: z.array(z.string()), translated: z.array(z.string()), approved: z.boolean(),
  selected: z.boolean(), action: z.string(), eligible: z.boolean(),
});
const job = z.looseObject({ rows: z.array(row) });
const apiError = z.object({
  error: z.object({
    code: z.string().regex(/^[A-Z0-9_]{1,80}$/), message: z.string().min(1).max(512),
    request_id: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
  }),
});

function failure(status: number, code: string, message: string) {
  return Response.json({ error: { code, message, request_id: crypto.randomUUID() } }, { status, headers: noStore });
}

function target(operation: Operation, params: URLSearchParams, jobId?: string) {
  if (operation === "download") {
    const version = params.get("version");
    if (params.size !== 1 || !version || !/^[1-9]\d*$/.test(version) || !Number.isSafeInteger(+version)) return null;
    return `${base}/poster?version=${version}`;
  }
  if (operation === "source") {
    const page = params.get("page");
    if (!z.uuid().safeParse(jobId).success || params.size !== 1 || !page || !/^(?:[1-9]|10)$/.test(page)) return null;
    return `${base}/${jobId}/source?page=${page}`;
  }
  if (operation === "job" || operation === "review" || operation === "apply") {
    if (!z.uuid().safeParse(jobId).success) return null;
    if (operation === "job") {
      const offset = params.get("offset") ?? "0";
      const limit = params.get("limit") ?? "50";
      if (params.size !== Number(params.has("offset")) + Number(params.has("limit"))
        || !/^\d+$/.test(offset) || !Number.isSafeInteger(+offset)
        || !/^[1-9]\d*$/.test(limit) || +limit > 100) return null;
      return `${base}/${jobId}?offset=${offset}&limit=${limit}`;
    }
    if (params.size) return null;
    return `${base}/${jobId}${operation === "apply" ? "/apply" : ""}`;
  }
  if (params.size) return null;
  switch (operation) {
    case "admin": return "/tariff-admin";
    case "publish": return "/tariff-versions/publish";
    case "poster": return `${base}/poster`;
    case "activate": return `${base}/activate`;
    case "dashboard":
    case "upload": return base;
  }
}

// Count actual bytes, including chunked bodies with no Content-Length. Node
// fetch wraps stream errors, so track overflow independently of the exception.
function bounded(body: ReadableStream<Uint8Array>, limit: number) {
  let bytes = 0;
  const stream = body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      bytes += chunk.byteLength;
      if (bytes > limit) throw new RangeError("Body too large");
      controller.enqueue(chunk);
    },
  }));
  return { stream, get exceeded() { return bytes > limit; } };
}

async function respond(upstream: Response, operation: Operation, params: URLSearchParams) {
  const { status, body } = upstream;
  const init = { status, headers: noStore };
  if (!upstream.ok) {
    const detail = body && await new Response(bounded(body, 16 * 1024).stream).json().catch(() => null);
    const error = apiError.safeParse(detail);
    return error.success ? Response.json(error.data, init)
      : failure(status, "REQUEST_FAILED", "The request failed. Please try again.");
  }
  if (status === 204 && operation in bodies) return new Response(null, init);
  const invalid = () => failure(502, "INVALID_RESPONSE", "Invalid response from the tariff service.");
  if (!body) return invalid();
  if (operation === "source") {
    if (upstream.headers.get("content-type") !== "image/jpeg") {
      await body.cancel();
      return invalid();
    }
    return new Response(bounded(body, 10 * 1024 ** 2).stream, {
      status, headers: { ...noStore, "Content-Type": "image/jpeg", "Cross-Origin-Resource-Policy": "same-origin" },
    });
  }
  if (operation === "download") {
    if (upstream.headers.get("content-type")?.split(";")[0] !== "application/pdf"
      || Number(upstream.headers.get("content-length")) > posterLimit) {
      await body.cancel();
      return invalid();
    }
    return new Response(bounded(body, posterLimit).stream, {
      status,
      headers: {
        ...noStore, "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="tariffs-${params.get("version")}.pdf"`,
      },
    });
  }
  const data = await new Response(bounded(body, 8 * 1024 ** 2).stream).json().catch(() => null);
  if (!data || typeof data !== "object" || Array.isArray(data)) return invalid();
  if (operation === "job" || "rows" in data) {
    const result = job.safeParse(data);
    return result.success ? Response.json(result.data, init) : invalid();
  }
  return Response.json(data, init);
}

async function handle(request: NextRequest, operation: Operation, jobId?: string) {
  const { headers, method, body } = request;
  const read = method === "GET" || method === "HEAD";
  if (!staffHost(headers.get("host")) || ((!read || headers.has("origin")) && !validOrigin(request))) {
    return failure(403, "FORBIDDEN", "Origin not allowed.");
  }
  const token = request.cookies.get(sessionName())?.value;
  if (!token || !/^[\w.~+/-]+=*$/.test(token)) {
    return failure(401, "UNAUTHENTICATED", "Sign in to manage tariffs.");
  }
  const params = request.nextUrl.searchParams;
  const path = target(operation, params, jobId);
  if (!path) return failure(400, "INVALID_REQUEST", "Check the requested job or version.");

  const outbound = new Headers({ Authorization: `Bearer ${token}` });
  const init: RequestInit & { duplex?: "half" } = {
    method, headers: outbound, cache: "no-store", redirect: "error",
    signal: AbortSignal.any([request.signal, AbortSignal.timeout(60_000)]),
  };
  let upload: ReturnType<typeof bounded> | undefined;
  const tooLarge = () => failure(413, "BODY_TOO_LARGE", "The request is too large.");
  if (operation === "upload") {
    if (Number(headers.get("content-length")) > uploadLimit) return tooLarge();
    const key = z.uuid().safeParse(headers.get("idempotency-key"));
    if (!key.success) return failure(400, "INVALID_KEY", "A valid Idempotency-Key is required.");
    const type = headers.get("content-type");
    if (!type || !multipart.test(type)) return failure(415, "INVALID_UPLOAD", "Use a multipart file upload.");
    if (!body) return failure(400, "INVALID_UPLOAD", "Choose a rate card to upload.");
    outbound.set("Content-Type", type);
    outbound.set("Idempotency-Key", key.data);
    upload = bounded(body, uploadLimit);
    init.body = upload.stream;
    init.duplex = "half";
  } else if (operation !== "dashboard" && operation !== "job" && operation !== "download" && operation !== "source") {
    if (Number(headers.get("content-length")) > jsonLimit) return tooLarge();
    if (headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      return failure(415, "INVALID_CONTENT_TYPE", "Expected JSON.");
    }
    const limited = body && bounded(body, jsonLimit);
    const data = limited && await new Response(limited.stream).json().catch(() => null);
    if (limited?.exceeded) return tooLarge();
    const parsed = bodies[operation].safeParse(data);
    if (!parsed.success) return failure(400, "INVALID_REQUEST", "Check the submitted fields.");
    outbound.set("Content-Type", "application/json");
    init.body = JSON.stringify(parsed.data);
  }

  try {
    const response = await fetch(api + path, init);
    return await respond(response, operation, params);
  } catch {
    if (upload?.exceeded) return tooLarge();
    return failure(503, "UNAVAILABLE", "Tariff service unavailable. Please try again.");
  }
}

export function importRoute(operation: StaticOperation) {
  return (request: NextRequest) => handle(request, operation);
}

export function jobRoute(operation: JobOperation) {
  return async (request: NextRequest, context: { params: Promise<{ job_id: string }> }) =>
    handle(request, operation, (await context.params).job_id);
}
