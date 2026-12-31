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

function platform(host: string) {
  return host === rootDomain() || host === `www.${rootDomain()}`;
}

function validSlug(slug: string) {
  return label.test(slug) && !reserved.has(slug);
}

export function siteContext(headers: Headers, slug: string) {
  const host = hostname(headers.get("host"));
  if (!host || staffHost(host) || !validSlug(slug) ||
      host !== headers.get("x-clinic-host") || slug !== headers.get("x-clinic-slug")) return null;
  if (platform(host)) return { host: `${slug}.${rootDomain()}`, basePath: `/site/${slug}` };
  if (host.endsWith(`.${rootDomain()}`) && host !== `${slug}.${rootDomain()}`) return null;
  return { host, basePath: "" };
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

  const main = platform(host);
  if (main && pathname === "/") return NextResponse.next();
  if (pathname === "/unavailable") return unavailable(503);
  const path = main ? /^\/site\/([^/]+)(\/.*)?$/.exec(pathname) : null;
  if (main ? !path : !host.includes(".")) return unavailable(404);
  const suffix = path ? path[2] ?? "/" : pathname;
  const locale = /^\/(en|mr|hi)$/.exec(suffix)?.[1];
  const action = /^\/(appointments|certificate|rate-card)$/.exec(suffix)?.[1];
  if (!locale && !action && suffix !== "/") return unavailable(404);
  if (action === "appointments" ? request.method !== "POST" : !["GET", "HEAD"].includes(request.method)) {
    return unavailable(404);
  }
  const local = path?.[1] ?? (host.endsWith(`.${root}`) ? host.slice(0, -root.length - 1) : null);
  if (local !== null && !validSlug(local)) return unavailable(404);
  try {
    // Check even local candidates before Next starts streaming a 200 response.
    const slug = await lookupSlug(main ? `${local}.${root}` : host);
    if (!validSlug(slug) || (local && local !== slug)) return unavailable(404);
    const destination = request.nextUrl.clone();
    destination.pathname = `/site/${slug}${action ? suffix : ""}`;
    const headers = new Headers(request.headers);
    headers.set("x-clinic-lang", locale ?? language(searchParams.get("lang")));
    headers.set("x-clinic-host", host);
    headers.set("x-clinic-slug", slug);
    if (destination.pathname === pathname) return NextResponse.next({ request: { headers }, headers: noStore });
    return NextResponse.rewrite(destination, { request: { headers }, headers: noStore });
  } catch (error) {
    return unavailable(error instanceof ApiError && error.status === 404 ? 404 : 503);
  }
}
