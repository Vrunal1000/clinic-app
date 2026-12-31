import type { Metadata } from "next";
import { notFound } from "next/navigation";
import "@/app/globals.css";
import "@/app/fonts.css";
import { getStorefront } from "@/features/storefront/data";
import { localName } from "@/features/storefront/dictionary";
import { isLocale } from "@/lib/hosts";

type Props = { children: React.ReactNode; params: Promise<{ host: string; locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { host, locale } = await params;
  const site = await getStorefront(decodeURIComponent(host));
  if (!site || !isLocale(locale)) return { title: "Not found", robots: { index: false } };
  const title = localName(site.tenant, locale);
  return {
    title,
    description: [title, site.tenant.address, site.tenant.district].filter(Boolean).join(", "),
    alternates: { languages: { en: "/en", mr: "/mr", hi: "/hi" } },
  };
}

export default async function SiteLayout({ children, params }: Props) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return (
    <html lang={locale}>
      <body className="min-h-dvh bg-background text-foreground antialiased">{children}</body>
    </html>
  );
}
