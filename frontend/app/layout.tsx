import type { Metadata } from "next";
import { headers } from "next/headers";
import "@fontsource-variable/dm-sans";
import "@fontsource-variable/source-serif-4";
import "@fontsource-variable/noto-sans-devanagari";
import "./globals.css";
import { language } from "../lib/storefront";

export const metadata: Metadata = {
  title: { default: "Aarogya", template: "%s · Aarogya" },
  robots: { index: false, follow: false },
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const lang = language((await headers()).get("x-clinic-lang"));
  return <html lang={lang}><body id="top">{children}</body></html>;
}
