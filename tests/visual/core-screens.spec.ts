import { test, expect } from "@playwright/test";
import { captureScreen, collectConsoleErrors, loginAs, settle, VISUAL_OUT_DIR, VISUAL_WORKERS, workerLogin, type VisualRole } from "./helpers";

// Core screens that exist both at 460f820 and after the 8 Dec meeting work, so the
// "before" and "after" runs can be compared one to one (plan section 5, before baseline).
// VISUAL_OUT_DIR=<dir> npx playwright test tests/visual/core-screens.spec.ts

const SCREENS: Array<{ screen: string; role: VisualRole; path: string }> = [
  { screen: "admin", role: "admin", path: "/admin" },
  { screen: "admin-bina", role: "admin", path: "/admin/bina" },
  { screen: "admin-jobs", role: "admin", path: "/admin/jobs" },
  { screen: "admin-workflows", role: "admin", path: "/admin/workflows" },
  { screen: "admin-manage", role: "admin", path: "/admin/manage" },
  { screen: "admin-sales-customers", role: "admin", path: "/admin/sales-customers" },
  { screen: "admin-operations", role: "admin", path: "/admin/operations" },
  { screen: "admin-history", role: "admin", path: "/admin/history" },
  { screen: "purchasing", role: "purchasing", path: "/purchasing" },
  { screen: "sales-dashboard", role: "repA", path: "/sales/dashboard" },
  { screen: "sales-business", role: "repA", path: "/sales/business" },
  { screen: "sales-clients", role: "repA", path: "/sales/clients" },
  { screen: "sales-client-profile", role: "repA", path: "/sales/clients/bina%3A7001" },
  { screen: "sales-dashboard", role: "manager", path: "/sales/dashboard" },
  { screen: "sales-team", role: "manager", path: "/sales/team" },
];

for (const s of SCREENS) {
  test(`${s.screen} (${s.role})`, async ({ page }, testInfo) => {
    const consoleLog = collectConsoleErrors(page);
    await loginAs(page, s.role);
    await page.goto(s.path);
    await settle(page);
    await page.waitForTimeout(1500); // client-side data fetches after first paint
    await captureScreen(page, testInfo, { screen: s.screen, role: s.role, outDir: VISUAL_OUT_DIR, console: consoleLog });
  });
}


test("worker W1: station picker", async ({ page }, testInfo) => {
  const consoleLog = collectConsoleErrors(page);
  await workerLogin(page, VISUAL_WORKERS.W1);
  await page.waitForTimeout(1500);
  await captureScreen(page, testInfo, { screen: "worker-station", role: "W1", outDir: VISUAL_OUT_DIR, console: consoleLog });
});

test("anonymous: sign-in", async ({ page }, testInfo) => {
  const consoleLog = collectConsoleErrors(page);
  await page.goto("/sign-in");
  await settle(page);
  await expect(page.locator("#sales-email")).toBeVisible();
  await captureScreen(page, testInfo, { screen: "sign-in", role: "anonymous", outDir: VISUAL_OUT_DIR, console: consoleLog });
});
