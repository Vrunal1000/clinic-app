import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  workers: 1,
  timeout: 90_000,
  retries: 0,
  reporter: "list",
  use: {
    channel: process.env.E2E_CHANNEL ?? (process.platform === "win32" ? "msedge" : "chrome"),
    baseURL: "http://app.localhost:3000",
    screenshot: "only-on-failure",
  },
  webServer: { command: "npm run start", url: "http://localhost:3000/api/health", timeout: 120_000, reuseExistingServer: false },
});
