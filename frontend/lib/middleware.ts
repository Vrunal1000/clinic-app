import { NextResponse, type NextRequest } from "next/server";
import { ApiError, lookupSlug } from "./api";
import { language } from "./storefront";

const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
// Keep in sync with the establishment slug constraint and app.services.hosts.RESERVED.
const reserved = new Set(["app", "www", "api", "admin", "mail", "static", "status", "support", "help", "gov"]);

export function rootDomain() {
  return (process.env.ROOT_DOMAIN || "localhost").toLowerCase().replace(/\.$/, "");
}

export function hostname(raw: string | null) {
  const match = raw?.toLowerCase().match(/^([a-z0-9.-]+?)(?:\.)?(?::(\d{1,5}))?$/);
  if (!match || (match[2] && (+match[2] === 0 || +match[2] > 65535))) return null;
  const host = match[1];
  if (host.length > 253 || !host.split(".").every((part) => label.test(part))) return null;
  return host;
}

export function staffHost(raw: string | null) {
  return hostname(raw) === `app.${rootDomain()}`;
}

const noStore = { "Cache-Control": "private, no-store" };
const importer = /^\/api\/ai\/parse-and-translate-tariffs(?:\/(?:activate|admin|poster|publish|[\da-fA-F]{8}-(?:[\da-fA-F]{4}-){3}[\da-fA-F]{12}(?:\/(?:apply|source))?))?$/;

function unavailable(status: 404 | 503) {
  const message = status === 404 ? "Page not found" : "Service temporarily unavailable. Please try again shortly.";
  return new NextResponse(message, { status, headers: noStore });
}

export async function routeHost(request: NextRequest) {
  const raw = request.headers.get("host");
  const host = hostname(raw);
  const root = rootDomain();
  const { pathname, searchParams } = request.nextUrl;
  if (!host) return unavailable(404);

  if (staffHost(raw)) {
    if (pathname === "/") return new NextResponse(null, { status: 307, headers: { ...noStore, Location: "/dashboard" } });
    if (!/^\/(?:login(?:\/session)?|dashboard(?:\/.*)?)$/.test(pathname) && !importer.test(pathname)) {
      return unavailable(404);
    }
    return NextResponse.next({ headers: noStore });
  }

  if (host === root || host === `www.${root}`) {
    return pathname === "/" ? NextResponse.next() : unavailable(404);
  }
  if (pathname === "/unavailable") return unavailable(503);
  const locale = /^\/(en|mr|hi)$/.exec(pathname)?.[1];
  if ((!locale && pathname !== "/") || !host.includes(".")) return unavailable(404);

  const local = host.endsWith(`.${root}`) ? host.slice(0, -root.length - 1) : null;
  if (local !== null && (!label.test(local) || reserved.has(local))) return unavailable(404);
  try {
    // Check even local candidates before Next starts streaming a 200 response.
    const slug = await lookupSlug(host);
    if (!label.test(slug) || reserved.has(slug) || (local && local !== slug)) return unavailable(404);
    const destination = request.nextUrl.clone();
    destination.pathname = `/site/${slug}`;
    const headers = new Headers(request.headers);
    headers.set("x-clinic-lang", locale ?? language(searchParams.get("lang")));
    headers.set("x-clinic-host", host);
    return NextResponse.rewrite(destination, { request: { headers }, headers: noStore });
  } catch (error) {
    return unavailable(error instanceof ApiError && error.status === 404 ? 404 : 503);
  }
}
