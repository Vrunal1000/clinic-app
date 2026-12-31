import type { components } from "../../../lib/generated";
import type { Translations } from "./translations";

type Schema = components["schemas"];
export type Profile = Omit<Schema["EstablishmentRead"], "certificate_file_url" | "translations"> & {
  legacyCertificate: boolean;
  translations: Translations;
};
export type Doctor = Omit<Schema["PractitionerRead"], "translations" | "establishment_id"> & {
  translations: Translations;
};
export type Rate = Omit<Schema["TariffRead"], "min_rate_inr" | "max_rate_inr" | "establishment_id" | "updated_at">;
export type Review = Pick<Schema["Dashboard"], "draft_id" | "version" | "revision" | "live_version" | "changes" | "website_live">;

export async function request<T>(path: string, method = "GET", payload?: object): Promise<T> {
  const file = payload instanceof FormData;
  const response = await fetch(`/dashboard/clinic/data/${path}`, {
    method, cache: "no-store", redirect: "error", mode: "same-origin",
    body: file ? payload : JSON.stringify(payload),
    headers: payload && !file ? { "Content-Type": "application/json" } : {},
    signal: AbortSignal.timeout(60_000),
  });
  if (response.status === 204) return undefined as T;
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || "Please refresh and try again.");
  return data;
}

export function problem(error: unknown) {
  return error instanceof Error && error.constructor === Error ? error.message :
    "Could not confirm the latest changes. Check your connection and refresh before retrying.";
}

export async function list<T>(path: "practitioners" | "rates") {
  const items: T[] = [];
  let cursor: string | null = null;
  do {
    const page: { items: T[]; next_cursor: string | null } =
      await request(path + (cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""));
    items.push(...page.items);
    cursor = page.next_cursor;
  } while (cursor);
  return items;
}

export async function loadDraft() {
  const [items, review] = await Promise.all([list<Rate>("rates"), request<Review>("review")]);
  if (items.some(item => item.version_id !== review.draft_id)) {
    throw new Error("The draft changed. Refresh before editing.");
  }
  return { items, review };
}

// Only submit edited fields. In particular a translated name must not overwrite
// an unedited official identifier, price, or a concurrently changed registration.
export function changes<T extends Record<string, unknown>>(before: T, after: T) {
  return Object.fromEntries(Object.entries(after).filter(([key, value]) =>
    JSON.stringify(before[key]) !== JSON.stringify(value)));
}
