import { defineConfig } from "@playwright/test";
import path from "node:path";
import dotenv from "dotenv";

// Visual checks run ONLY against the local test stack (tools/localstack/README.md).
// .env.test is the single source of env values; .env.local is never read here.
dotenv.config({ path: path.resolve(__dirname, ".env.test"), override: true, quiet: true });
const PRODUCTION_REF = "nuhbytocovtywdrgwgzk";
if ((process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").includes(PRODUCTION_REF)) {
  throw new Error("Refusing to run visual checks: .env.test points at the production project.");
}

const baseURL = process.env.VISUAL_BASE_URL ?? "http://127.0.0.1:3100";

export default defineConfig({
  testDir: "./tests/visual",
  outputDir: "./test-results/visual",
  fullyParallel: false,
  workers: 1, // one dev server; first compile of each route is slow
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  use: {
    baseURL,
    locale: "he-IL",
    timezoneId: "Asia/Jerusalem",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    navigationTimeout: 90_000,
  },
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
    {
      name: "phone",
      use: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
    },
    {
      // Client laptop until Q20 is answered: 1366x768 at 125% zoom = CSS viewport 1093x614.
      name: "client-laptop",
      use: { viewport: { width: 1093, height: 614 }, deviceScaleFactor: 1.25 },
    },
  ],
  webServer: {
    command: "bash tools/localstack/dev.sh . 3100",
    url: `${baseURL}/sign-in`,
    reuseExistingServer: true,
    timeout: 180_000,
  },
});
