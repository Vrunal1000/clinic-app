import type { NextRequest } from "next/server";
import { z } from "zod";
import { apiBase, ApiError, currentUser } from "../../../../../lib/api";
import { staffHost } from "../../../../../lib/middleware";
import { sessionName, validOrigin } from "../../../../../lib/session";

const headers = { "Cache-Control": "private, no-store" };
const fields = {
  profile: [
    "name_en", "name_mr", "name_hi", "facility_type", "medicine_system", "translations",
    "address", "district", "municipal_body", "opening_hours", "phone", "emergency_phone", "whatsapp",
    "grievance_officer_name", "grievance_officer_contact", "grievance_instructions",
    "registration_status", "registration_number", "registration_issued_on", "registration_valid_until",
  ],
  practitioners: [
    "full_name", "qualifications", "council_name", "council_reg_number", "specialization",
    "consultation_timings", "translations", "display_order", "is_active",
  ],
  rates: [
    "name_en", "name_mr", "name_hi", "description_en", "description_mr", "description_hi",
    "category", "standard_rate_inr", "code", "is_active",
  ],
  publish: ["draft_id", "revision"],
};

function target(resource: string, method: string, params: URLSearchParams, clinic: string) {
  if (resource === "practitioners" || resource === "rates") {
    const path = resource === "rates" ? "/tariff-items" : "/practitioners";
    if (method === "POST" && !params.size) return path;
    const id = params.get("id");
    if (method === "PATCH" && params.size === 1 && z.uuid().safeParse(id).success) return `${path}/${id}`;
    const cursor = params.get("cursor");
    if (method === "GET" && (!params.size || (params.size === 1 && z.uuid().safeParse(cursor).success))) {
      return `${path}?limit=100${cursor ? `&cursor=${cursor}` : ""}`;
    }
  }
  if (params.size) return null;
  if (resource === "profile" && ["GET", "PATCH"].includes(method)) return `/establishments/${clinic}`;
  if (resource === "certificate" && ["GET", "PUT", "DELETE"].includes(method)) return "/certificate";
  if (resource === "review" && method === "GET") return "/ai/parse-tariffs";
  if (resource === "publish" && method === "POST") return "/tariff-versions/publish";
  return null;
}

function failure(status: number, message: string) {
  return Response.json({ message }, { status, headers });
}

// Bound chunked requests too, before parsing multipart data or JSON.
async function readBody(req: NextRequest, upload: boolean) {
  const limit = upload ? 11 * 1024 ** 2 : 256 * 1024;
  const tooLarge = () => failure(413, "File or form is too large.");
  if (Number(req.headers.get("content-length")) > limit) return tooLarge();
  const type = req.headers.get("content-type") || "";
  if (!req.body || !(upload ? /^multipart\/form-data;/i : /^application\/json(?:;|$)/i).test(type)) {
    return failure(415, "Check the submitted file or form.");
  }
  let size = 0;
  const body = req.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      size += chunk.byteLength;
      if (size > limit) throw new RangeError();
      controller.enqueue(chunk);
    },
  }));
  const input = new Response(body, { headers: { "Content-Type": type } });
  try {
    if (!upload) return z.record(z.string(), z.unknown()).parse(await input.json());
    const form = await input.formData();
    const file = form.get("file");
    if (!(file instanceof File) || !file.size || [...form.keys()].length !== 1) {
      return failure(400, "Choose one registration certificate.");
    }
    return form;
  } catch {
    return size > limit ? tooLarge() : failure(400, "Check the submitted file or form.");
  }
}

async function handle(req: NextRequest, context: { params: Promise<{ resource: string }> }) {
  const { method } = req;
  if (!staffHost(req.headers.get("host")) ||
    ((method !== "GET" || req.headers.has("origin")) && !validOrigin(req))) {
    return failure(403, "Use the staff dashboard.");
  }
  const token = req.cookies.get(sessionName())?.value;
  if (!token || !/^[\w.~+/-]+=*$/.test(token)) return failure(401, "Sign in again.");
  try {
    const user = await currentUser(token);
    if (user.role !== "clinic_owner" || !user.establishment_id) return failure(403, "Owner access required.");
    const { resource } = await context.params;
    const path = target(resource, method, req.nextUrl.searchParams, user.establishment_id);
    if (!path) return failure(400, "Unknown editor action.");
    const outbound = new Headers({ Authorization: `Bearer ${token}` });
    let body: BodyInit | undefined;
    if (method !== "GET" && method !== "DELETE") {
      const data = await readBody(req, method === "PUT");
      if (data instanceof Response) return data;
      if (data instanceof FormData) body = data;
      else {
        const allowed = fields[resource as keyof typeof fields];
        if (!Object.keys(data).length || Object.keys(data).some(key => !allowed.includes(key))) {
          return failure(400, "Check the submitted fields.");
        }
        outbound.set("Content-Type", "application/json");
        body = JSON.stringify(data);
      }
    }
    const response = await fetch(apiBase + path, {
      method, body, headers: outbound, cache: "no-store", redirect: "error",
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(45_000)]),
    });
    const { status } = response;
    if (status === 204) return new Response(null, { status, headers });
    // Never return a legacy document URL or internal pricing bounds to the browser.
    const data = JSON.parse(await response.text(), (key, value) =>
      key === "min_rate_inr" || key === "max_rate_inr" ? undefined : value);
    if (!response.ok) return failure(status, data?.error?.message || "Request failed. Try again.");
    if (resource === "profile") {
      data.legacyCertificate = Boolean(data.certificate_file_url);
      delete data.certificate_file_url;
    }
    if (resource === "review") {
      const { draft_id, version, revision, live_version, changes, website_live } = data;
      return Response.json({ draft_id, version, revision, live_version, changes, website_live }, { headers });
    }
    return Response.json(data, { status, headers });
  } catch (error) {
    if (error instanceof ApiError && [401, 403].includes(error.status)) return failure(error.status, "Sign in again.");
    return failure(503, "Could not confirm the latest changes. Refresh and check before retrying.");
  }
}

export { handle as GET, handle as PUT, handle as DELETE, handle as PATCH, handle as POST };
