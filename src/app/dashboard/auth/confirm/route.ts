import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { originFor } from "@/lib/hosts";
import { userClient } from "@/lib/supabase/server";

const ALLOWED_NEXT = /^\/(reset-password|invite\/[a-f0-9]{64})?$/;

export async function GET(request: NextRequest) {
  const origin = originFor("app", env.NEXT_PUBLIC_ROOT_DOMAIN);
  const code = request.nextUrl.searchParams.get("code");
  const next = request.nextUrl.searchParams.get("next") ?? "/";
  if (code) {
    const { error } = await (await userClient()).auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(`${origin}${ALLOWED_NEXT.test(next) ? next : "/"}`);
  }
  return NextResponse.redirect(`${origin}/login?error=link`);
}
