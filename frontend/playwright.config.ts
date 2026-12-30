import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  workers: 1,
  use: {
    baseURL: "http://dr-deshmukh.localhost:3000",
    channel: process.env.E2E_CHANNEL || (process.platform === "win32" ? "msedge" : undefined),
    launchOptions: {
      args: ["--host-resolver-rules=MAP deshmukh.example.test 127.0.0.1", "--no-proxy-server"],
    },
  },
  webServer: {
    command: "npm run dev",
    url: "http://localhost:3000",
    reuseExistingServer: false,
    timeout: 120_000,
    env: { DEMO_PASSWORD: "" },
  },
});
