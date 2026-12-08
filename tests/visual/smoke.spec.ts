import { test, expect } from "@playwright/test";
import { captureScreen, collectConsoleErrors, loginAs, settle, VISUAL_OUT_DIR } from "./helpers";

// Smoke: proves the local stack + seed + login + capture pipeline end to end.
// VISUAL_OUT_DIR=<dir> npx playwright test tests/visual/smoke.spec.ts

test("admin: overview and BINA screens", async ({ page }, testInfo) => {
  const consoleLog = collectConsoleErrors(page);
  await loginAs(page, "admin");

  await page.goto("/admin");
  await settle(page);
  expect(new URL(page.url()).pathname).toBe("/admin");
  await captureScreen(page, testInfo, { screen: "admin", role: "admin", outDir: VISUAL_OUT_DIR, console: consoleLog });

  await page.goto("/admin/bina");
  await settle(page);
  expect(new URL(page.url()).pathname).toBe("/admin/bina");
  await captureScreen(page, testInfo, { screen: "admin-bina", role: "admin", outDir: VISUAL_OUT_DIR, console: consoleLog });
});

test("rep A: sales dashboard", async ({ page }, testInfo) => {
  const consoleLog = collectConsoleErrors(page);
  await loginAs(page, "repA");
  await page.goto("/sales/dashboard");
  await settle(page);
  expect(new URL(page.url()).pathname).toBe("/sales/dashboard");
  await captureScreen(page, testInfo, { screen: "sales-dashboard", role: "repA", outDir: VISUAL_OUT_DIR, console: consoleLog });
});
