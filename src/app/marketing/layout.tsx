import type { Metadata } from "next";
import "@/app/globals.css";
import "@/app/fonts.css";

export const metadata: Metadata = {
  title: "Clinic websites and billing for Maharashtra",
  description: "Trilingual rate cards, doctor details, patient rights and rate-capped billing for clinics, labs and hospitals.",
};

export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body className="min-h-dvh bg-background text-foreground antialiased">{children}</body></html>;
}
