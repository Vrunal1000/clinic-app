// Each surface (marketing, sites, dashboard) renders its own <html> so the lang attribute is correct.
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return children;
}
