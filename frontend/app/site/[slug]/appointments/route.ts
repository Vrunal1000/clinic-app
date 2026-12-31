import { isIP } from "node:net";
import { z } from "zod";
import { apiBase } from "../../../../lib/api";
import { siteContext } from "../../../../lib/middleware";

const payload = z.strictObject({
  name: z.string().min(1).max(100),
  mobile: z.string().min(1).max(24),
  request_type: z.enum(["appointment", "callback"]),
  preferred_date: z.iso.date().nullish(),
  preferred_time: z.iso.time({ precision: -1 }).nullish(),
  consent: z.literal(true),
});
const maxBytes = 4096;
const attempts = new Map<string, number>();
let windowStart = 0;

// The TLS ingress must replace X-Real-IP, never append a user-supplied value.
// This per-process burst limit protects parsing; phone/clinic limits live in Postgres.
function limit(headers: Headers) {
  const ip = process.env.NODE_ENV === "production" ? headers.get("x-real-ip") : "127.0.0.1";
  if (!ip || !isIP(ip)) return 503;
  const now = Date.now();
  if (now - windowStart >= 300_000) {
    attempts.clear();
    windowStart = now;
  }
  const count = attempts.get(ip) ?? 0;
  if (count >= 20 || (count === 0 && attempts.size >= 20_000)) return 429;
  attempts.set(ip, count + 1);
}

function respond(status: number) {
  return new Response(null, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request, context: { params: Promise<{ slug: string }> }) {
  const { headers, body } = request;
  const { slug } = await context.params;
  const site = siteContext(headers, slug);
  if (!site) return respond(404);
  const protocol = process.env.NODE_ENV === "production" ? "https" : "http";
  const host = headers.get("host")?.toLowerCase();
  if (!host || headers.get("origin") !== `${protocol}://${host}`) return respond(403);
  const denied = limit(headers);
  if (denied) return respond(denied);
  if (!body || headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return respond(415);
  }
  const key = z.uuidv4().safeParse(headers.get("idempotency-key"));
  if (!key.success) return respond(422);
  if (Number(headers.get("content-length")) > maxBytes) return respond(413);
  let bytes = 0;
  const bounded = body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      bytes += chunk.byteLength;
      if (bytes > maxBytes) throw new RangeError();
      controller.enqueue(chunk);
    },
  }));
  const parsed = payload.safeParse(await new Response(bounded).json().catch(() => null));
  if (bytes > maxBytes) return respond(413);
  if (!parsed.success) return respond(422);

  const query = new URLSearchParams({ host: site.host, slug });
  try {
    const result = await fetch(`${apiBase}/public/appointments?${query}`, {
      method: "POST", redirect: "error", cache: "no-store",
      headers: { "Content-Type": "application/json", "Idempotency-Key": key.data },
      body: JSON.stringify(parsed.data),
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(8000)]),
    });
    await result.body?.cancel();
    return respond([204, 404, 409, 422, 429].includes(result.status) ? result.status : 503);
  } catch {
    return respond(503);
  }
}
