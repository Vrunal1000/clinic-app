import "./globals.css";
import "./fonts.css";

export default function NotFound() {
  return (
    <html lang="en">
      <body className="grid min-h-dvh place-items-center bg-background p-6 text-foreground">
        <main className="max-w-md">
          <h1 className="text-2xl font-semibold">Page not found</h1>
          <p className="mt-2">Check the address. This website may not be published yet.</p>
          <p lang="mr" className="mt-2">पत्ता तपासा. ही वेबसाइट अद्याप प्रकाशित झालेली नसू शकते.</p>
          <p lang="hi" className="mt-2">पता जाँचें। हो सकता है यह वेबसाइट अभी प्रकाशित न हुई हो।</p>
        </main>
      </body>
    </html>
  );
}
