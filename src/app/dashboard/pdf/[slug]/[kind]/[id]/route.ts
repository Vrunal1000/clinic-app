import type { NextRequest } from "next/server";
import { requireTenant } from "@/features/tenancy/session";
import { env } from "@/lib/env";
import { originFor } from "@/lib/hosts";
import { renderPdf, type PdfFormat } from "@/lib/pdf";
import { serviceClient } from "@/lib/supabase/server";

export const maxDuration = 60;

const VALID: Record<string, { id: RegExp; formats: PdfFormat[] }> = {
  bill: { id: /^[0-9a-f-]{36}$/, formats: ["a4", "thermal"] },
  estimate: { id: /^[0-9a-f-]{36}$/, formats: ["a4"] },
  poster: { id: /^(rates|rights|doctors)$/, formats: ["a4", "a3"] },
};

export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string; kind: string; id: string }> }) {
  const { slug, kind, id } = await params;
  const format = (request.nextUrl.searchParams.get("format") ?? "a4") as PdfFormat;
  const rule = Object.hasOwn(VALID, kind) ? VALID[kind] : undefined;
  if (!rule?.id.test(id) || !rule.formats.includes(format)) return new Response("Not found", { status: 404 });

  const { user } = await requireTenant(slug);
  const { data: allowed } = await serviceClient().rpc("hit_rate_limit", { p_key: `pdf:${user.id}`, p_max: 30, p_seconds: 300 });
  if (!allowed) return new Response("Too many downloads. Try again in a few minutes.", { status: 429 });

  try {
    const url = `${originFor("app", env.NEXT_PUBLIC_ROOT_DOMAIN)}/print/${slug}/${kind}/${id}?format=${format}`;
    const pdf = await renderPdf(url, request.headers.get("cookie") ?? "", format);
    return new Response(new Uint8Array(pdf), {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${kind}-${id.slice(0, 8)}-${format}.pdf"`, "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    console.error("pdf_failed", kind, error instanceof Error ? error.message : "unknown");
    return new Response("The PDF could not be created. Use Open to print instead.", { status: 502 });
  }
}
