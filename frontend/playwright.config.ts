import { defineConfig, devices } from "@playwright/test";

// BASE_URL selects the deployment under test. Defaults to the live Vercel site.
const BASE_URL = process.env.BASE_URL ?? "https://aws-infra-dashboard.vercel.app";

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  // One worker: parallel Chromium launches fail on some Windows hosts (spawn EBUSY, target crashed).
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: BASE_URL,
    trace: "off",
    screenshot: "off",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
    },
  ],
});
