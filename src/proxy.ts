import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { classifyHost, isLocale } from "@/lib/hosts";

const INTERNAL = /^\/(sites|dashboard|marketing)(\/|$)/;

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const target = classifyHost(request.headers.get("host") ?? "", env.NEXT_PUBLIC_ROOT_DOMAIN);
  const url = request.nextUrl.clone();

  // Internal route names are reachable only through the rewrites below.
  if (INTERNAL.test(pathname)) return new NextResponse("Not found", { status: 404 });

  if (target.kind === "marketing") {
    url.pathname = `/marketing${pathname === "/" ? "" : pathname}`;
    return NextResponse.rewrite(url);
  }

  if (target.kind === "site") {
    const [, first] = pathname.split("/");
    if (!isLocale(first)) {
      url.pathname = `/en${pathname === "/" ? "" : pathname}`;
      return NextResponse.redirect(url);
    }
    url.pathname = `/sites/${encodeURIComponent(target.host)}${pathname}`;
    return NextResponse.rewrite(url);
  }

  url.pathname = `/dashboard${pathname === "/" ? "" : pathname}`;
  let response = NextResponse.rewrite(url, { request });
  const supabase = createServerClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (items) => {
        items.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.rewrite(url, { request });
        items.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });
  // Refreshes the session. Pages and actions still authorise independently.
  await supabase.auth.getUser();
  return response;
}

export const config = {
  matcher: ["/((?!api/|_next/static|_next/image|favicon.ico|robots.txt).*)"],
};
