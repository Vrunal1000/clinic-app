import type { NextRequest } from "next/server";
import { routeHost } from "./lib/middleware";

export function proxy(request: NextRequest) {
  return routeHost(request);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|_next/webpack-hmr|favicon.ico|icon.svg).*)"],
};
