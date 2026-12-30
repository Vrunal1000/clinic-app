import type { Metadata } from "next";
import "@/app/globals.css";
import "@/app/fonts.css";

export const metadata: Metadata = { title: "Clinic dashboard", robots: { index: false, follow: false } };

export default function DashboardRootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body className="min-h-dvh bg-background text-foreground antialiased">{children}</body></html>;
}
