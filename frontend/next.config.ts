import type { NextConfig } from "next";

const config: NextConfig = {
  turbopack: { root: __dirname },
  outputFileTracingRoot: __dirname,
  allowedDevOrigins: ["deshmukh.example.test"],
  devIndicators: false,
  poweredByHeader: false,
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "same-origin" },
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'" },
      ],
    }];
  },
};

export default config;
