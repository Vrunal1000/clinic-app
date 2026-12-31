import { anonClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const { error } = await anonClient().rpc("get_storefront", { p_host: "health.invalid", p_root: "invalid" });
  return Response.json({ ok: !error }, { status: error ? 503 : 200 });
}
