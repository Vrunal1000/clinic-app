import { createHash, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { serviceClient } from "@/lib/supabase/server";

const digest = (value: string) => createHash("sha256").update(value).digest();

/** Daily job: deletes old appointment requests, expired invitations and rate-limit counters. */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`))) {
    return new Response("Unauthorized", { status: 401 });
  }
  const { error } = await serviceClient().rpc("purge_expired", { p_days: 180 });
  if (error) {
    console.error("purge_failed", error.code);
    return new Response("Failed", { status: 500 });
  }
  return Response.json({ ok: true });
}
