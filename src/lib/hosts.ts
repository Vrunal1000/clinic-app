export const LOCALES = ["en", "mr", "hi"] as const;
export type Locale = (typeof LOCALES)[number];

export type HostTarget =
  | { kind: "marketing" }
  | { kind: "app" }
  | { kind: "site"; host: string };

const stripPort = (host: string) => host.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");

/** Decides which surface a hostname serves. Unknown hosts are treated as tenant sites. */
export function classifyHost(rawHost: string, rawRoot: string): HostTarget {
  const host = stripPort(rawHost);
  const root = stripPort(rawRoot);
  if (host === root || host === `www.${root}`) return { kind: "marketing" };
  if (host === `app.${root}`) return { kind: "app" };
  return { kind: "site", host };
}

export const isLocale = (value: string | undefined): value is Locale =>
  LOCALES.includes(value as Locale);

const isLocalRoot = (root: string) => /(^|\.)localhost(:|$)/.test(root);

export function originFor(subdomain: string, root: string): string {
  return `${isLocalRoot(root) ? "http" : "https"}://${subdomain}.${root}`;
}
