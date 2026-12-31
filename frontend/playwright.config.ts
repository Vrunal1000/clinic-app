import { defineConfig } from "@playwright/test";

const port = Number(process.env.E2E_PORT ?? 3000);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Invalid E2E_PORT");

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  workers: 1,
  use: {
    baseURL: `http://dr-deshmukh.localhost:${port}`,
    channel: process.env.E2E_CHANNEL || (process.platform === "win32" ? "msedge" : undefined),
    launchOptions: {
      args: ["--host-resolver-rules=MAP deshmukh.example.test 127.0.0.1", "--no-proxy-server"],
    },
  },
  webServer: {
    command: `npm run dev -- --port ${port}`,
    url: `http://localhost:${port}`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { DEMO_PASSWORD: "" },
  },
});
