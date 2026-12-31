import "server-only";
import type { components } from "./generated";

type Schemas = components["schemas"];
export type Storefront = Schemas["Storefront"];
export type Rate = Storefront["tariffs"][number];

export class ApiError extends Error {
  constructor(readonly status: number) {
    super(`Clinic API returned ${status}`);
  }
}

const base = (process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");
export const apiBase = `${base}/api/v1`;

async function request<T>(path: string, options: RequestInit = {}, timeout = 6000): Promise<T> {
  try {
    const response = await fetch(`${apiBase}${path}`, {
      ...options,
      signal: AbortSignal.timeout(timeout),
      cache: "no-store",
      redirect: "error",
    });
    if (!response.ok) throw new ApiError(response.status);
    return await response.json() as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(503);
  }
}

export async function lookupSlug(host: string) {
  const result = await request<{ slug: string }>(
    `/public/establishments/slug?host=${encodeURIComponent(host)}`, {}, 2500,
  );
  if (typeof result?.slug !== "string") throw new ApiError(503);
  return result.slug;
}

export async function resolveSite(host: string, slug: string) {
  const site = await request<Storefront>(`/public/establishments/resolve?host=${encodeURIComponent(host)}`);
  if (site?.establishment?.slug !== slug) throw new ApiError(404);
  return site;
}

export function authenticate(email: string, password: string) {
  return request<Schemas["Token"]>("/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
}

export function currentUser(token: string) {
  return request<Schemas["UserRead"]>("/auth/me", {
    headers: { Authorization: `Bearer ${token}` },
  });
}
