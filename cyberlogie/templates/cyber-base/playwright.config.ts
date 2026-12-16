import { defineConfig } from "@playwright/test";

// `npm run test:e2e` contre une app qui tourne (APP_URL), sinon la lance.
const url = process.env.APP_URL || "http://localhost:3000";
export default defineConfig({
  testDir: "tests/e2e",
  use: { baseURL: url },
  webServer: process.env.APP_URL ? undefined : { command: "npm run dev", url: url + "/api/health", reuseExistingServer: true, timeout: 120_000 },
});
