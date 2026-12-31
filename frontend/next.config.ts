import type { NextConfig } from "next";

const config: NextConfig = {
  turbopack: { root: __dirname },
  outputFileTracingRoot: __dirname,
  allowedDevOrigins: ["deshmukh.example.test"],
  devIndicators: false,
  poweredByHeader: false,
  // Next truncates proxy bodies rather than rejecting them. Leave room for
  // the import handler to detect and reject uploads above its 11 MiB limit.
  experimental: { proxyClientMaxBodySize: 12 * 1024 ** 2 },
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
