import { test, expect, type Browser, type Page, type TestInfo } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import {
  captureScreen,
  collectConsoleErrors,
  loginAs,
  settle,
  VISUAL_OUT_DIR,
  VISUAL_PASSWORD,
  VISUAL_USERS,
  workerLogin,
  type VisualRole,
} from "./helpers";

// Plan section 5 rows for the 8 Dec meeting work, on the local stack (tools/localstack).
// Screens are named "<row>-<screen>-<role>-<viewport>.png" with a JSON of objective checks.
// Rows that change data run once (desktop project) and open their own contexts for other
// viewports, so the three projects do not step on each other.
// VISUAL_OUT_DIR=<dir> npx playwright test tests/visual/meeting-rows.spec.ts

const VIEWPORTS = {
  desktop: { viewport: { width: 1440, height: 900 } },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
  "client-laptop": { viewport: { width: 1093, height: 614 }, deviceScaleFactor: 1.25 },
} as const;
type ViewportName = keyof typeof VIEWPORTS;

/** Static rows: run only in the projects the plan lists for the row. */
const only = (testInfo: TestInfo, ...names: ViewportName[]) =>
  test.skip(!names.includes(testInfo.project.name as ViewportName), `row runs on ${names.join(", ")}`);

/** A fresh context at a named viewport (he-IL, Asia/Jerusalem), for multi-viewport flows. */
async function openAs(browser: Browser, viewport: ViewportName, role?: VisualRole) {
  const context = await browser.newContext({
    ...VIEWPORTS[viewport],
    baseURL: process.env.VISUAL_BASE_URL ?? "http://127.0.0.1:3100",
    locale: "he-IL",
    timezoneId: "Asia/Jerusalem",
  });
  const page = await context.newPage();
  const consoleLog = collectConsoleErrors(page);
  if (role) await loginAs(page, role);
  return { context, page, consoleLog, viewport };
}

async function shot(
  page: Page,
  testInfo: TestInfo,
  screen: string,
  role: string,
  consoleLog: ReturnType<typeof collectConsoleErrors>,
  viewport?: string,
) {
  return captureScreen(page, testInfo, { screen, role, outDir: VISUAL_OUT_DIR, console: consoleLog, viewport });
}

/** Facts measured during a row (SQL comparisons, counts), written next to the screenshots. */
function note(row: string, facts: Record<string, unknown>) {
  fs.mkdirSync(VISUAL_OUT_DIR, { recursive: true });
  const file = path.join(VISUAL_OUT_DIR, `${row}-facts.json`);
  const prev = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  fs.writeFileSync(file, JSON.stringify({ ...prev, ...facts }, null, 2));
}

async function open(page: Page, url: string) {
  await page.goto(url);
  await settle(page);
  await page.waitForTimeout(1200);
}

// ------------------------------------------------------------------ Phase 0

test("V0.1 health and status", async ({ page }, testInfo) => {
  only(testInfo, "desktop", "phone");
  const consoleLog = collectConsoleErrors(page);
  const health = await page.request.get("/api/health");
  const body = await health.json();
  note("V0.1", { [`health-${testInfo.project.name}`]: { status: health.status(), body } });
  await open(page, "/api/health");
  await shot(page, testInfo, "V0.1-health", "anonymous", consoleLog);
  await open(page, "/status");
  await page.waitForTimeout(2500);
  await shot(page, testInfo, "V0.1-status", "anonymous", consoleLog);
});

test("V0.2 offline keeps the page with a reconnect banner", async ({ page, context }, testInfo) => {
  only(testInfo, "desktop");
  const consoleLog = collectConsoleErrors(page);
  await loginAs(page, "admin");
  await open(page, "/admin/operations");
  await context.setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForTimeout(10_000);
  const banner = page.getByText("החיבור נותק, מנסה שוב");
  const bannerVisible = await banner.isVisible();
  const pathWhileOffline = new URL(page.url()).pathname;
  await shot(page, testInfo, "V0.2-offline", "admin", consoleLog);
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.waitForTimeout(3000);
  const bannerAfter = await banner.isVisible();
  note("V0.2", { bannerVisible, pathWhileOffline, bannerAfterReconnect: bannerAfter, finalPath: new URL(page.url()).pathname });
  await shot(page, testInfo, "V0.2-restored", "admin", consoleLog);
  expect(bannerVisible).toBe(true);
  expect(pathWhileOffline).toBe("/admin/operations");
  expect(bannerAfter).toBe(false);
});

test("V0.3 expired cookie returns to the page after sign-in", async ({ page, context }, testInfo) => {
  only(testInfo, "desktop");
  const consoleLog = collectConsoleErrors(page);
  await loginAs(page, "purchasing");
  // Expire the session: replace every cookie value with an invalid one.
  const cookies = await context.cookies();
  await context.clearCookies();
  await context.addCookies(cookies.map((c) => ({ ...c, value: "expired" })));
  await open(page, "/purchasing");
  await page.waitForURL((u) => u.pathname === "/sign-in", { timeout: 30_000 });
  const landed = new URL(page.url());
  await shot(page, testInfo, "V0.3-signin-next", "purchasing", consoleLog);
  await page.locator("#sales-email").fill(VISUAL_USERS.purchasing.email);
  await page.locator("#sales-password").fill(VISUAL_PASSWORD);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((u) => u.pathname !== "/sign-in", { timeout: 60_000 });
  await settle(page);
  const after = new URL(page.url()).pathname;
  note("V0.3", { landed: landed.pathname + landed.search, afterLogin: after });
  await shot(page, testInfo, "V0.3-after-login", "purchasing", consoleLog);
  expect(landed.pathname).toBe("/sign-in");
  expect(landed.searchParams.get("next")).toBe("/purchasing");
  expect(after).toBe("/purchasing");
});

test("V0.4 sign-in shows a specific proxy message on an HTML 502", async ({ page }, testInfo) => {
  only(testInfo, "desktop", "phone");
  const consoleLog = collectConsoleErrors(page);
  await page.route("**/api/auth/login", (route) =>
    route.fulfill({ status: 502, contentType: "text/html", body: "<html><body><h1>502 Bad Gateway</h1></body></html>" }),
  );
  await open(page, "/sign-in");
  await page.locator("#sales-email").fill(VISUAL_USERS.purchasing.email);
  await page.locator("#sales-password").fill(VISUAL_PASSWORD);
  await page.locator('button[type="submit"]').click();
  await page.waitForTimeout(1500);
  const text = await page.locator("body").innerText();
  const specific = /502/.test(text) && /רשת|חומת האש|שרת/.test(text);
  const generic = text.includes("לא הצלחנו להתחבר");
  note("V0.4", { [testInfo.project.name]: { specific, generic } });
  // The browser logs the failed fetch itself; that is the scenario under test, not an app error.
  consoleLog.errors.splice(0, consoleLog.errors.length, ...consoleLog.errors.filter((e) => !/502|Bad Gateway/.test(e)));
  await shot(page, testInfo, "V0.4-signin-502", "anonymous", consoleLog);
  expect(specific).toBe(true);
  expect(generic).toBe(false);
});

test("V0.6 activation link lands on the right portal", async ({ page, browser }, testInfo) => {
  only(testInfo, "desktop");
  await loginAs(page, "admin");
  const origin = new URL(page.url() === "about:blank" ? (process.env.VISUAL_BASE_URL ?? "http://127.0.0.1:3100") : page.url()).origin;
  const results: Record<string, unknown> = {};
  const cases = [
    { role: "sales", landing: "/sales/dashboard", viewport: "phone" as const },
    { role: "purchasing", landing: "/purchasing", viewport: "desktop" as const },
    { role: "admin", landing: "/admin", viewport: "desktop" as const },
  ];
  for (const c of cases) {
    const email = `invite.${c.role}.${Date.now()}@visual.test`;
    const created = await page.request.post("/api/admin/users", {
      headers: { Origin: origin },
      data: { email, full_name: `מוזמן ${c.role}`, is_active: true, portal_role: c.role, sales_level: "sales_rep", invite: true },
    });
    const body = await created.json();
    expect(created.status(), JSON.stringify(body)).toBe(200);
    const url = new URL(body.invitationUrl);
    const s = await openAs(browser, c.viewport);
    await s.page.goto(url.pathname + url.hash);
    await settle(s.page);
    await shot(s.page, testInfo, `V0.6-activate-${c.role}`, "anonymous", s.consoleLog, c.viewport);
    const password = "Invite-Visual-2026!";
    await s.page.locator('input[autocomplete="new-password"]').nth(0).fill(password);
    await s.page.locator('input[autocomplete="new-password"]').nth(1).fill(password);
    await s.page.getByRole("button", { name: "שמירת סיסמה" }).click();
    await expect(s.page.getByText("הסיסמה נשמרה")).toBeVisible();
    await s.page.getByRole("link", { name: "לכניסה למערכת" }).click();
    await s.page.locator("#sales-email").fill(email);
    await s.page.locator("#sales-password").fill(password);
    await s.page.locator('button[type="submit"]').click();
    await s.page.waitForURL((u) => u.pathname !== "/sign-in", { timeout: 60_000 });
    await settle(s.page);
    const landed = new URL(s.page.url()).pathname;
    results[c.role] = { landed, expected: c.landing };
    await shot(s.page, testInfo, `V0.6-landing-${c.role}`, c.role, s.consoleLog, c.viewport);
    await s.context.close();
  }
  note("V0.6", results);
  for (const c of cases) expect((results[c.role] as { landed: string }).landed).toBe(c.landing);
});

async function submitComplaint(page: Page, mode: "anonymous" | "named") {
  await open(page, "/complaints");
  const started = Date.now();
  if (mode === "named") {
    await page.getByRole("radio", { name: /בשמי/ }).click();
    await page.locator("#c-name").fill("ליאת בדיקה");
    await page.locator("#c-phone").fill("0509990001");
    await page.locator("#c-worker").fill("9001");
  }
  await page.locator("#c-category").selectOption({ index: 1 });
  await page.locator("#c-description").fill(mode === "named" ? "ציוד המגן בתחנת הכריכה חסר כבר יומיים" : "יש רעש חזק מאוד ליד מכונת האופסט בכל הבוקר");
  await page.getByRole("button", { name: mode === "named" ? "שליחה בשמי" : "שליחה אנונימית" }).click();
  await expect(page.getByText("הפנייה נשלחה")).toBeVisible({ timeout: 20_000 });
  const ref = (await page.locator("p.font-mono").innerText()).trim();
  return { ref, seconds: (Date.now() - started) / 1000 };
}

test("V0.7 / V0.15 / V0.8 complaint form, named case and HR handling", async ({ browser }, testInfo) => {
  only(testInfo, "desktop");
  const phone = await openAs(browser, "phone");
  await open(phone.page, "/complaints");
  await shot(phone.page, testInfo, "V0.7-form-anonymous", "anonymous", phone.consoleLog, "phone");
  const anon = await submitComplaint(phone.page, "anonymous");
  await shot(phone.page, testInfo, "V0.7-confirm-anonymous", "anonymous", phone.consoleLog, "phone");
  await open(phone.page, "/complaints");
  await phone.page.getByRole("radio", { name: /בשמי/ }).click();
  await shot(phone.page, testInfo, "V0.7-form-named", "anonymous", phone.consoleLog, "phone");
  const named = await submitComplaint(phone.page, "named");
  await shot(phone.page, testInfo, "V0.15-confirm-named", "anonymous", phone.consoleLog, "phone");
  await phone.context.close();
  const refPattern = /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;

  const admin = await openAs(browser, "desktop", "admin");
  await open(admin.page, "/admin/hr/complaints");
  await shot(admin.page, testInfo, "V0.8-list", "admin", admin.consoleLog, "desktop");
  // Named case detail (V0.15)
  await admin.page.getByRole("link", { name: named.ref }).click();
  await settle(admin.page);
  await admin.page.waitForTimeout(800);
  const namedText = await admin.page.locator("body").innerText();
  await shot(admin.page, testInfo, "V0.15-detail-named", "admin", admin.consoleLog, "desktop");
  // Anonymous case detail + transitions (V0.8)
  await open(admin.page, "/admin/hr/complaints");
  await admin.page.getByRole("link", { name: anon.ref }).click();
  await settle(admin.page);
  await admin.page.waitForTimeout(800);
  const anonText = await admin.page.locator("body").innerText();
  await shot(admin.page, testInfo, "V0.8-detail-anonymous-new", "admin", admin.consoleLog, "desktop");
  await admin.page.getByRole("button", { name: "קבלתי" }).click();
  await admin.page.waitForTimeout(1500);
  await admin.page.locator("#next-status").selectOption("resolved");
  await admin.page.locator("#status-note").fill("נבדק מול מנהל המשמרת, הוחלף מסנן הרעש");
  await admin.page.getByRole("button", { name: "עדכון סטטוס" }).click();
  await admin.page.waitForTimeout(1500);
  const afterText = await admin.page.locator("body").innerText();
  await shot(admin.page, testInfo, "V0.8-detail-anonymous-resolved", "admin", admin.consoleLog, "desktop");
  const csv = await admin.page.request.get("/api/admin/hr/complaints/export");
  const csvText = await csv.text();
  fs.writeFileSync(path.join(VISUAL_OUT_DIR, "V0.8-export.csv"), csvText);
  await admin.context.close();

  const identityShownOnAnon = /ליאת|0509990001|מספר עובד שהוזן|עובד במערכת/.test(anonText + afterText);
  const facts = {
    anonymous: { ref: anon.ref, seconds: anon.seconds, refValid: refPattern.test(anon.ref) },
    named: { ref: named.ref, seconds: named.seconds, refValid: refPattern.test(named.ref) },
    namedDetailShowsName: namedText.includes("ליאת בדיקה"),
    namedDetailShowsPhone: namedText.includes("0509990001"),
    namedWorkerMatched: namedText.includes("אליה בן דוד"),
    identityShownOnAnon,
    timelineHasReceived: /קבלתי|התקבלה/.test(afterText),
    resolved: /טופלה/.test(afterText),
    csvStatus: csv.status(),
    csvContentType: csv.headers()["content-type"],
    csvRows: csvText.trim().split(/\r?\n/).length - 1,
    csvHeader: csvText.split(/\r?\n/)[0],
  };
  note("V0.8", facts);
  expect(facts.anonymous.refValid && facts.named.refValid).toBe(true);
  expect(anon.seconds).toBeLessThan(60);
  expect(named.seconds).toBeLessThan(60);
  expect(facts.namedDetailShowsName && facts.namedDetailShowsPhone).toBe(true);
  expect(identityShownOnAnon).toBe(false);
  expect(csv.status()).toBe(200);
});

test("V0.9 rep has no access to HR complaints", async ({ page }, testInfo) => {
  only(testInfo, "desktop");
  const consoleLog = collectConsoleErrors(page);
  await loginAs(page, "repA");
  const api = await page.request.get("/api/admin/hr/complaints");
  await open(page, "/admin/hr/complaints");
  const text = await page.locator("body").innerText();
  const listRendered = text.includes("מספר פנייה") && text.includes("תלונות עובדים");
  note("V0.9", { apiStatus: api.status(), finalPath: new URL(page.url()).pathname, listRendered });
  await shot(page, testInfo, "V0.9-hr-complaints", "repA", consoleLog);
  expect([401, 403]).toContain(api.status());
  expect(listRendered).toBe(false);
});

test("V0.13 complaints poster and its QR", async ({ page }, testInfo) => {
  only(testInfo, "desktop", "phone");
  const consoleLog = collectConsoleErrors(page);
  await loginAs(page, "admin");
  await open(page, "/admin/hr/complaints/poster");
  const decoded = await page.evaluate(async () => {
    const svg = document.querySelector('svg[role="img"]') as SVGSVGElement | null;
    if (!svg) return { error: "no svg" };
    // @ts-expect-error BarcodeDetector is not in the TS DOM lib
    if (typeof BarcodeDetector === "undefined") return { error: "BarcodeDetector unavailable" };
    const xml = new XMLSerializer().serializeToString(svg);
    const img = new Image();
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml);
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = 600; canvas.height = 600;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, 600, 600); ctx.drawImage(img, 0, 0, 600, 600);
    // @ts-expect-error BarcodeDetector is not in the TS DOM lib
    const codes = await new BarcodeDetector({ formats: ["qr_code"] }).detect(canvas);
    return { values: codes.map((c: { rawValue: string }) => c.rawValue) };
  });
  const printedUrl = await page.locator("body").innerText();
  note("V0.13", { [testInfo.project.name]: { decoded, printedUrlShown: /\/complaints/.test(printedUrl) } });
  await shot(page, testInfo, "V0.13-poster", "admin", consoleLog);
  if (testInfo.project.name === "desktop") {
    await page.emulateMedia({ media: "print" });
    await page.pdf({ path: path.join(VISUAL_OUT_DIR, "V0.13-poster-A4.pdf"), format: "A4", printBackground: true }).catch(() => undefined);
    await page.setViewportSize({ width: 794, height: 1123 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(VISUAL_OUT_DIR, "V0.13-poster-print-admin-desktop.png") });
    await page.emulateMedia({ media: "screen" });
  }
});

// ------------------------------------------------------------------ Phase 1: sales

const visibleNames = async (page: Page, names: string[]) => {
  const text = await page.locator("body").innerText();
  return names.filter((n) => text.includes(n));
};

test("V1.1 customer search: rep sees own customers, manager sees all by default", async ({ page }, testInfo) => {
  only(testInfo, "desktop", "phone");
  const term = "הוצאת";
  const names = ["הוצאת דף חדש", "הוצאת עלי זית"]; // repA owns the first, repB the second
  const facts: Record<string, unknown> = {};
  for (const role of ["repA", "manager"] as const) {
    await page.context().clearCookies();
    const consoleLog = collectConsoleErrors(page);
    await loginAs(page, role);
    await open(page, "/sales/business");
    const scopeButtons = page.getByRole("group", { name: "היקף הדוח" });
    const hasToggle = await scopeButtons.isVisible().catch(() => false);
    const defaultScope = hasToggle ? await scopeButtons.locator('[aria-pressed="true"]').innerText() : null;
    await page.getByPlaceholder("שם לקוח או מספר פק״ע").fill(term);
    await page.waitForTimeout(2500);
    const seen = await visibleNames(page, names);
    await shot(page, testInfo, "V1.1-business-search", role, consoleLog);
    let mineSeen: string[] | null = null;
    if (hasToggle) {
      await scopeButtons.getByRole("button", { name: "שלי" }).click();
      await page.waitForTimeout(2500);
      mineSeen = await visibleNames(page, names);
      await shot(page, testInfo, "V1.1-business-search-mine", role, consoleLog);
    }
    facts[`${role}-${testInfo.project.name}`] = { hasToggle, defaultScope, seen, mineSeen };
  }
  note("V1.1", facts);
  const rep = facts[`repA-${testInfo.project.name}`] as { seen: string[]; hasToggle: boolean };
  const mgr = facts[`manager-${testInfo.project.name}`] as { seen: string[]; defaultScope: string; mineSeen: string[] };
  expect(rep.seen).not.toContain("הוצאת עלי זית");
  expect(rep.hasToggle).toBe(false);
  expect(mgr.defaultScope).toBe("הכל");
  expect(mgr.seen).toEqual(expect.arrayContaining(names));
});

test("V1.2 rep cannot open another rep's customer", async ({ page }, testInfo) => {
  only(testInfo, "desktop");
  const consoleLog = collectConsoleErrors(page);
  await loginAs(page, "repA");
  const api = await page.request.get("/api/sales/clients/bina%3A7002");
  await open(page, "/sales/clients/bina%3A7002");
  const text = await page.locator("body").innerText();
  note("V1.2", { apiStatus: api.status(), profileRendered: text.includes("הוצאת עלי זית") && text.includes("פעילות מול הלקוח") });
  consoleLog.errors.splice(0, consoleLog.errors.length, ...consoleLog.errors.filter((e) => !/403/.test(e)));
  await shot(page, testInfo, "V1.2-foreign-client", "repA", consoleLog);
  expect(text.includes("פעילות מול הלקוח")).toBe(false);
});

test("V1.3 customers without an account manager", async ({ page }, testInfo) => {
  only(testInfo, "desktop");
  const consoleLog = collectConsoleErrors(page);
  await loginAs(page, "admin");
  await open(page, "/admin/sales-customers");
  const text = await page.locator("body").innerText();
  const m = text.match(/לקוחות ללא מנהל לקוח[^\d]{0,40}(\d+)|(\d+)[^\d]{0,20}לקוחות ללא מנהל לקוח/);
  note("V1.3", { screenCount: m ? Number(m[1] ?? m[2]) : null, snippet: text.slice(Math.max(0, text.indexOf("ללא מנהל") - 80), text.indexOf("ללא מנהל") + 80) });
  await shot(page, testInfo, "V1.3-no-account-manager", "admin", consoleLog);
});

test("V1.4 where is the job: customer name and PKA number", async ({ page }, testInfo) => {
  only(testInfo, "desktop", "phone");
  const consoleLog = collectConsoleErrors(page);
  await loginAs(page, "repA");
  await open(page, "/sales/dashboard");
  const lookup = page.getByLabel("חיפוש עבודה לפי לקוח או פק״ע");
  await lookup.fill("הבמה");
  await page.waitForTimeout(2500);
  const section = page.locator('section[aria-labelledby="job-lookup-title"]');
  const byName = await section.innerText();
  const dotsByName = await section.locator('[role="img"]').evaluateAll((els) => els.map((e) => ({ label: e.getAttribute("aria-label"), w: e.getBoundingClientRect().width, bg: getComputedStyle(e).backgroundColor })));
  await section.screenshot({ path: path.join(VISUAL_OUT_DIR, `V1.4-lookup-name-crop-repA-${testInfo.project.name}.png`) });
  await shot(page, testInfo, "V1.4-lookup-name", "repA", consoleLog);
  await lookup.fill("91011");
  await page.waitForTimeout(2500);
  const byNumber = await section.innerText();
  await section.screenshot({ path: path.join(VISUAL_OUT_DIR, `V1.4-lookup-number-crop-repA-${testInfo.project.name}.png`) });
  await shot(page, testInfo, "V1.4-lookup-number", "repA", consoleLog);
  note("V1.4", { [testInfo.project.name]: { byName, dotsByName, byNumber } });
  expect(byName).toContain("91025");
  expect(byName).toContain("91001");
  expect(byNumber).toContain("91011");
  expect(byNumber).toContain("אופסט");
  for (const d of dotsByName) expect(d.w).toBeLessThanOrEqual(10);
});

test("V1.5 customer profile jobs tab", async ({ page }, testInfo) => {
  only(testInfo, "desktop", "phone");
  const facts: Record<string, unknown> = {};
  for (const role of ["repA", "manager"] as const) {
    await page.context().clearCookies();
    const consoleLog = collectConsoleErrors(page);
    await loginAs(page, role);
    await open(page, "/sales/clients/bina%3A7001");
    await page.getByRole("button", { name: "עבודות", exact: true }).click();
    await page.waitForTimeout(2000);
    const text = await page.locator("body").innerText();
    facts[`${role}-${testInfo.project.name}`] = { has91025: text.includes("91025"), has91001: text.includes("91001"), placeholder: /לא מוצג|יוצג בהמשך|בקרוב/.test(text) };
    await shot(page, testInfo, "V1.5-profile-jobs", role, consoleLog);
  }
  note("V1.5", facts);
  for (const v of Object.values(facts) as Array<{ has91025: boolean; has91001: boolean; placeholder: boolean }>) {
    expect(v.has91025 && v.has91001).toBe(true);
    expect(v.placeholder).toBe(false);
  }
});

test("V1.7 follow-up for yesterday reaches the queue and the bell, and clears on done", async ({ browser }, testInfo) => {
  only(testInfo, "desktop");
  const facts: Record<string, unknown> = {};
  for (const viewport of ["desktop", "phone"] as const) {
    const s = await openAs(browser, viewport, "repA");
    // Morning cron first (existing overdue follow-ups), then clear the bell so the new reminder is the only unread one.
    const cron = await s.page.request.post("/api/cron/sales-followup-reminders", { headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` } });
    expect(cron.status()).toBe(200);
    await s.page.request.patch("/api/sales/notifications", { data: {} });
    await open(s.page, "/sales/clients/bina%3A7006");
    await s.page.getByRole("button", { name: "קבע פולואפ" }).click();
    const yesterday = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date(Date.now() - 86_400_000));
    await s.page.locator('[role="dialog"] input[type="date"]').fill(yesterday);
    await s.page.locator('[role="dialog"] textarea').fill(`בדיקה חזותית ${viewport}: לחזור עם הצעה לחוברות`);
    await shot(s.page, testInfo, "V1.7-followup-dialog", "repA", s.consoleLog, viewport);
    await s.page.locator('[role="dialog"]').getByRole("button", { name: "שמירה" }).click();
    await s.page.waitForTimeout(2000);
    const dialogError = await s.page.locator('[role="dialog"] [role="alert"]').innerText({ timeout: 3000 }).catch(() => "");
    const created = await (await s.page.request.get("/api/sales/notifications")).json();
    const newRows = (created.rows as Array<{ id: string; read_at: string | null; title: string; body: string | null }>).filter((n) => !n.read_at);
    const newIds = newRows.map((n) => n.id);
    await open(s.page, "/sales/dashboard");
    const bell = s.page.getByRole("button", { name: /^התראות/ }).first();
    const bellLabel = await bell.getAttribute("aria-label");
    await bell.click();
    await s.page.waitForTimeout(800);
    const bellText = await s.page.locator('[role="dialog"], [data-radix-popper-content-wrapper]').last().innerText({ timeout: 3000 }).catch(() => "");
    await shot(s.page, testInfo, "V1.7-bell-open", "repA", s.consoleLog, viewport);
    await s.page.keyboard.press("Escape");
    // Queue row on the dashboard ("למי צריך לחזור") → בוצע
    const queueCard = s.page.locator("div, li, article").filter({ hasText: `בדיקה חזותית ${viewport}` }).filter({ has: s.page.getByRole("button", { name: "בוצע" }) }).last();
    const inQueue = await queueCard.isVisible().catch(() => false);
    await shot(s.page, testInfo, "V1.7-queue", "repA", s.consoleLog, viewport);
    if (inQueue) {
      await queueCard.getByRole("button", { name: "בוצע" }).click();
      await s.page.waitForTimeout(2500);
    }
    await open(s.page, "/sales/dashboard");
    const stillInQueue = (await s.page.locator("body").innerText()).includes(`בדיקה חזותית ${viewport}`);
    const after = await (await s.page.request.get("/api/sales/notifications")).json();
    const stillInBell = (after.rows as Array<{ id: string }>).some((n) => newIds.includes(n.id));
    await shot(s.page, testInfo, "V1.7-after-done", "repA", s.consoleLog, viewport);
    facts[viewport] = { dialogError, unreadAfterCreate: created.unread, newRows: newRows.map((n) => `${n.title} | ${n.body ?? ""}`), bellLabel, bellMentionsCustomer: bellText.includes("עמותת יד ביד בקהילה"), inQueue, stillInQueue, stillInBell };
    await s.context.close();
  }
  note("V1.7", facts);
});

// Service-key reads through the local REST gateway (the "SQL" side of a comparison).
async function rest<T>(table: string, query: string): Promise<T[]> {
  const url = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/${table}?${query}`;
  if (url.includes("nuhbytocovtywdrgwgzk")) throw new Error("production refused");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  const r = await fetch(url, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  if (!r.ok) throw new Error(`${table}: ${r.status} ${await r.text()}`);
  return r.json() as Promise<T[]>;
}
const israelToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date());
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

async function expectedStaleByRep() {
  const users = await rest<{ id: string; email: string }>("sales_users", "select=id,email");
  const quotes = await rest<{ sales_user_id: string; sent_on: string; status: string; status_changed_at: string; snooze_until: string | null }>(
    "sales_quotes_manual", "select=sales_user_id,sent_on,status,status_changed_at,snooze_until");
  const today = israelToday();
  const out: Record<string, number> = {};
  for (const [role, u] of Object.entries(VISUAL_USERS)) {
    const id = users.find((x) => x.email === u.email)?.id;
    out[role] = quotes.filter((q) => {
      if (q.sales_user_id !== id || q.status !== "sent") return false;
      if (q.snooze_until && q.snooze_until > today) return false;
      const changed = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date(q.status_changed_at));
      const since = changed > q.sent_on ? changed : q.sent_on;
      return daysBetween(since, today) >= 2;
    }).length;
  }
  return out;
}

const quotesSection = (page: Page) => page.locator("section").filter({ has: page.getByRole("heading", { name: "הצעות שמחכות לתשובה" }) }).last();

test("V1.8 each rep sees only their stale quotes", async ({ browser }, testInfo) => {
  only(testInfo, "desktop");
  const expected = await expectedStaleByRep();
  const facts: Record<string, unknown> = { expected };
  for (const role of ["repA", "repB", "repC", "repD", "repE"] as const) {
    const s = await openAs(browser, "phone", role);
    await open(s.page, "/sales/dashboard");
    const section = quotesSection(s.page);
    await section.scrollIntoViewIfNeeded();
    const stale = await section.locator('[role="img"][aria-label="ללא תגובה"]').count();
    const text = await section.innerText();
    await section.screenshot({ path: path.join(VISUAL_OUT_DIR, `V1.8-quotes-crop-${role}-phone.png`) });
    await shot(s.page, testInfo, "V1.8-dashboard-quotes", role, s.consoleLog, "phone");
    const foreign = Object.values(VISUAL_USERS).filter((u) => u.name !== VISUAL_USERS[role].name).length; // names are not shown per quote
    facts[role] = { stale, expected: expected[role], text: text.slice(0, 400), foreign };
    await s.context.close();
  }
  note("V1.8", facts);
  for (const role of ["repA", "repB", "repC", "repD", "repE"] as const) expect((facts[role] as { stale: number }).stale).toBe(expected[role]);
});

test("V1.9 / V1.9b quote won leaves both lists; team export", async ({ browser }, testInfo) => {
  only(testInfo, "desktop");
  const mgr = await openAs(browser, "desktop", "manager");
  await open(mgr.page, "/sales/team");
  await mgr.page.getByRole("tab", { name: "הצעות ללא תגובה" }).click();
  await mgr.page.waitForTimeout(2000);
  const teamBefore = await mgr.page.locator("body").innerText();
  const repRow = () => mgr.page.locator("table").first().locator("tr").filter({ hasText: VISUAL_USERS.repA.name }).innerText();
  const repRowBefore = await repRow();
  await shot(mgr.page, testInfo, "V1.9-team-quotes-before", "manager", mgr.consoleLog, "desktop");

  const rep = await openAs(browser, "phone", "repA");
  await open(rep.page, "/sales/dashboard");
  const section = quotesSection(rep.page);
  await section.scrollIntoViewIfNeeded();
  const staleRow = section.locator("li").filter({ has: rep.page.locator('[aria-label="ללא תגובה"]') }).first();
  const quoteNo = (await staleRow.locator("bdi").first().innerText()).trim();
  await shot(rep.page, testInfo, "V1.9-rep-before", "repA", rep.consoleLog, "phone");
  await staleRow.getByRole("button", { name: "נכנסה עבודה" }).click();
  await rep.page.waitForTimeout(2000);
  const repAfter = await section.innerText();
  await shot(rep.page, testInfo, "V1.9-rep-after", "repA", rep.consoleLog, "phone");
  await rep.context.close();

  await mgr.page.reload();
  await settle(mgr.page);
  await mgr.page.getByRole("tab", { name: "הצעות ללא תגובה" }).click();
  await mgr.page.waitForTimeout(2000);
  const teamAfter = await mgr.page.locator("body").innerText();
  const repRowAfter = await repRow();
  await shot(mgr.page, testInfo, "V1.9-team-quotes-after", "manager", mgr.consoleLog, "desktop");

  // V1.9b: XLSX export
  const [download] = await Promise.all([
    mgr.page.waitForEvent("download", { timeout: 30_000 }),
    mgr.page.getByRole("link", { name: /הורדת Excel/ }).click(),
  ]);
  const xlsxPath = path.join(VISUAL_OUT_DIR, "V1.9b-team-quotes.xlsx");
  await download.saveAs(xlsxPath);
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(xlsxPath);
  const ws = wb.worksheets[0];
  const header = (ws.getRow(1).values as unknown[]).slice(1).map(String);
  const rowCount = ws.actualRowCount - 1;
  const screenRows = await mgr.page.locator("table").last().locator("tbody tr").count();
  await mgr.context.close();
  note("V1.9", { quoteNo, repListStillHasQuote: repAfter.includes(quoteNo), teamBeforeHas: teamBefore.includes(quoteNo), teamAfterHas: teamAfter.includes(quoteNo), repRowBefore, repRowAfter });
  note("V1.9b", { sheet: ws.name, header, rowCount, screenRows });
  expect(repAfter.includes(quoteNo)).toBe(false);
  expect(teamAfter.includes(quoteNo)).toBe(false);
  expect(header.every((h) => /[א-ת]/.test(h))).toBe(true);
});

test("V1.7b new quote dated 2 days ago reaches the morning digest and clears on status", async ({ browser }, testInfo) => {
  only(testInfo, "desktop");
  const s = await openAs(browser, "phone", "repA");
  await open(s.page, "/sales/dashboard");
  await s.page.getByRole("button", { name: "הצעה חדשה" }).first().click();
  const dialog = s.page.locator('[role="dialog"]');
  await dialog.getByPlaceholder("שם או קוד לקוח").fill("עמותת");
  await s.page.waitForTimeout(1500);
  await dialog.getByText("עמותת יד ביד בקהילה").first().click();
  const twoDaysAgo = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date(Date.now() - 2 * 86_400_000));
  await dialog.locator('input[type="date"]').fill(twoDaysAgo);
  await dialog.locator("label").filter({ hasText: "מספר הצעה" }).locator("input").fill("Q-VIS-7B");
  await dialog.locator("label").filter({ hasText: "סכום" }).locator("input").fill("4800");
  await dialog.getByPlaceholder("לדוגמה: 500 חוברות A4").fill("300 יומנים ממותגים");
  await shot(s.page, testInfo, "V1.7b-new-quote", "repA", s.consoleLog, "phone");
  await dialog.getByRole("button", { name: "שמירה" }).click();
  await s.page.waitForTimeout(2000);
  const dialogErr = await dialog.locator('[role="alert"]').innerText({ timeout: 2000 }).catch(() => "");
  await s.page.request.patch("/api/sales/notifications", { data: {} });
  const cron = await s.page.request.post("/api/cron/sales-quote-reminders", { headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` } });
  const cronBody = await cron.json();
  await open(s.page, "/sales/dashboard");
  const list = await (await s.page.request.get("/api/sales/notifications")).json();
  const inBell = (list.rows as Array<{ title: string; body: string | null; read_at: string | null }>).filter((n) => /Q-VIS-7B|יומנים ממותגים/.test(`${n.title} ${n.body ?? ""}`));
  await s.page.getByRole("button", { name: /^התראות/ }).first().click();
  await s.page.waitForTimeout(800);
  await shot(s.page, testInfo, "V1.7b-bell-digest", "repA", s.consoleLog, "phone");
  await s.page.keyboard.press("Escape");
  const section = quotesSection(s.page);
  const row = section.locator("li").filter({ hasText: "Q-VIS-7B" });
  await row.getByRole("button", { name: "לא נסגר" }).click();
  await s.page.waitForTimeout(2000);
  const after = await (await s.page.request.get("/api/sales/notifications")).json();
  const stillInBell = (after.rows as Array<{ title: string; body: string | null }>).some((n) => /Q-VIS-7B|יומנים ממותגים/.test(`${n.title} ${n.body ?? ""}`));
  const stillInList = (await section.innerText()).includes("Q-VIS-7B");
  await shot(s.page, testInfo, "V1.7b-after-status", "repA", s.consoleLog, "phone");
  await s.context.close();
  note("V1.7b", { dialogErr, cron: { status: cron.status(), body: cronBody }, inBell: inBell.map((n) => `${n.title} | ${n.body ?? ""}`), stillInBell, stillInList });
  expect(inBell.length).toBeGreaterThan(0);
  expect(stillInBell).toBe(false);
  expect(stillInList).toBe(false);
});

test("V1.10 invoiced this month KPI", async ({ page }, testInfo) => {
  only(testInfo, "desktop", "phone");
  const consoleLog = collectConsoleErrors(page);
  await loginAs(page, "repA");
  await open(page, "/sales/dashboard");
  const kpi = page.locator("section, div").filter({ hasText: /^חשבוניות החודש/ }).first();
  const card = page.getByText(/חשבוניות החודש/).first().locator("xpath=ancestor::section[1]");
  const text = await card.innerText().catch(async () => kpi.innerText());
  await card.screenshot({ path: path.join(VISUAL_OUT_DIR, `V1.10-kpi-crop-repA-${testInfo.project.name}.png`) }).catch(() => undefined);
  const api = await (await page.request.get("/api/sales/kpi")).json().catch(() => null);
  note("V1.10", { [testInfo.project.name]: { text, api } });
  await shot(page, testInfo, "V1.10-kpi", "repA", consoleLog);
});

test("V1.11 three customer kinds: client index, documents only, local", async ({ page }, testInfo) => {
  only(testInfo, "desktop", "phone");
  const facts: Record<string, unknown> = {};
  const localRows = await rest<{ client_ref: string }>("sales_customer_directory", "select=client_ref&source=eq.local_pending&limit=1");
  const refs = { index: "bina:7001", documents: "bina:7090", local: localRows[0]?.client_ref ?? "" };
  for (const role of ["repA", "manager"] as const) {
    await page.context().clearCookies();
    await loginAs(page, role);
    for (const [kind, ref] of Object.entries(refs)) {
      const consoleLog = collectConsoleErrors(page);
      await open(page, `/sales/clients/${encodeURIComponent(ref)}`);
      const text = await page.locator("body").innerText();
      facts[`${role}-${kind}-${testInfo.project.name}`] = {
        ref, stalePartial: text.includes("מדגם חלקי"), hasCode: /#\d{4}/.test(text),
        manager: text.match(/מנהל לקוח\s*\n?\s*([^\n]+)/)?.[1] ?? null,
        coverage: text.slice(text.indexOf("מה מסונכרן"), text.indexOf("מה מסונכרן") + 220).replace(/\s+/g, " "),
      };
      await shot(page, testInfo, `V1.11-client-${kind}`, role, consoleLog);
    }
  }
  note("V1.11", facts);
  for (const v of Object.values(facts) as Array<{ stalePartial: boolean }>) expect(v.stalePartial).toBe(false);
});

// ------------------------------------------------------------------ Phase 2: release, date gating, labour

const FORBIDDEN_PLANNING = ["תכנון", "תוכנית ייצור", "יצירת עבודה", "עומס"];
const forbiddenIn = (text: string) => FORBIDDEN_PLANNING.filter((w) => text.includes(w));

test("V0.10 BINA work orders tab: BINA status column, open by default", async ({ page }, testInfo) => {
  only(testInfo, "desktop", "client-laptop");
  const consoleLog = collectConsoleErrors(page);
  await loginAs(page, "admin");
  await open(page, "/admin/bina");
  await page.getByRole("button", { name: /^פק״עות$/ }).or(page.getByRole("tab", { name: /^פק״עות$/ })).first().click();
  await page.waitForTimeout(2500);
  const table = page.locator("table").first();
  const header = await table.locator("thead").innerText();
  const openText = await page.locator("body").innerText();
  await shot(page, testInfo, "V0.10-orders-default", "admin", consoleLog);
  const toggle = page.getByText("להציג גם פק״עות שנשלחו או בוטלו");
  await toggle.click();
  await page.waitForTimeout(2500);
  const rows = await page.locator("table").first().locator("tbody tr").allInnerTexts();
  const shippedRows = rows.filter((r) => r.includes("16 . נשלח") || r.includes("נשלח ב-BINA"));
  const badShipped = shippedRows.filter((r) => r.includes("טרם נפתחה עבודה"));
  await shot(page, testInfo, "V0.10-orders-with-shipped", "admin", consoleLog);
  note("V0.10", { [testInfo.project.name]: { header, defaultHasShipped: /16 \. נשלח|נשלח ב-BINA/.test(openText), shippedRows: shippedRows.length, badShipped: badShipped.length, sample: shippedRows.slice(0, 2) } });
  expect(header).toContain("סטטוס BINA");
  expect(shippedRows.length).toBeGreaterThan(0);
  expect(badShipped.length).toBe(0);
});

test("V0.11 / V2.1–V2.5b release with a date, worker gating, BINA date change", async ({ browser }, testInfo) => {
  test.setTimeout(420_000);
  only(testInfo, "desktop");
  const PKA = "91008";
  const facts: Record<string, unknown> = {};
  const tomorrow = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date(Date.now() + 86_400_000));
  const today = israelToday();

  // Preview on the client laptop first (V2.1), without releasing.
  for (const viewport of ["client-laptop", "desktop"] as const) {
    const a = await openAs(browser, viewport, "admin");
    await open(a.page, "/admin/bina");
    await a.page.getByRole("button", { name: new RegExp(`שחרור פק״ע ${PKA}`) }).first().click();
    await a.page.waitForTimeout(2500);
    const drawerText = await a.page.locator("body").innerText();
    await shot(a.page, testInfo, "V0.11-bina-drawer", "admin", a.consoleLog, viewport);
    await a.page.getByRole("button", { name: "בחירת מסלול ושחרור לרצפה" }).click();
    await a.page.waitForTimeout(800);
    await a.page.getByRole("combobox").filter({ hasText: /תבנית|בחרו/ }).first().click();
    await a.page.getByRole("option", { name: "ספר בכריכה" }).click();
    await a.page.locator("#bina-release-date").fill(tomorrow);
    await a.page.getByRole("button", { name: "בדיקת תצוגה מקדימה" }).click();
    await a.page.waitForTimeout(3000);
    const preview = a.page.locator("div").filter({ has: a.page.getByRole("heading", { name: /תצוגה מקדימה/ }) }).last();
    const previewText = await preview.innerText();
    await preview.screenshot({ path: path.join(VISUAL_OUT_DIR, `V2.1-preview-crop-admin-${viewport}.png`) }).catch(() => undefined);
    await shot(a.page, testInfo, "V2.1-release-preview", "admin", a.consoleLog, viewport);
    facts[`V2.1-${viewport}`] = {
      previewText, hasFilesHeading: previewText.includes("קבצים"), hasMaterialsHeading: previewText.includes("חומרים"),
      drawerForbidden: forbiddenIn(drawerText + previewText), hasReleaseWording: /שחרור לרצפה/.test(drawerText + previewText),
      unchangedInBina: /נשארת ב-BINA ללא שינוי|ללא שינוי ב-BINA|לא משתנה ב-BINA/.test(drawerText + previewText),
    };
    if (viewport === "desktop") {
      // V2.2: release with tomorrow's date
      await preview.getByRole("checkbox").click();
      await preview.getByRole("button", { name: /שחרור לרצפה/ }).click();
      await a.page.waitForTimeout(3500);
      const afterRelease = await a.page.locator("body").innerText();
      await shot(a.page, testInfo, "V2.2-released-scheduled", "admin", a.consoleLog, viewport);
      facts["V2.2-admin"] = { scheduledShown: /מתוזמן|כניסה לייצור/.test(afterRelease), snippet: afterRelease.slice(Math.max(0, afterRelease.indexOf("כל התחנות במסלול") - 120), afterRelease.indexOf("כל התחנות במסלול") + 160) };
      await open(a.page, "/admin/jobs");
      const jobsText = await a.page.locator("body").innerText();
      facts["V2.2-admin-jobs"] = { badge: /מתוזמן ל-/.test(jobsText), forbidden: forbiddenIn(jobsText) };
      await shot(a.page, testInfo, "V0.11-V2.2-admin-jobs", "admin", a.consoleLog, viewport);
      await open(a.page, "/admin/workflows");
      facts["V0.11-workflows"] = { forbidden: forbiddenIn(await a.page.locator("body").innerText()) };
      await shot(a.page, testInfo, "V0.11-workflows", "admin", a.consoleLog, viewport);
      await open(a.page, "/admin");
      facts["V0.11-overview"] = { forbidden: forbiddenIn(await a.page.locator("body").innerText()) };
      await shot(a.page, testInfo, "V0.11-overview", "admin", a.consoleLog, viewport);
    }
    await a.context.close();
  }

  // Worker gating (V2.2 / V2.4): station lists through the worker API, typed numbers through the worker app.
  const stations = await rest<{ id: string; name: string }>("stations", "select=id,name&code=like.VIS-*");
  const stationId = (name: string) => stations.find((s) => s.name === name)!.id;
  const w = await openAs(browser, "phone");
  const jobsAt = async (name: string) => {
    const r = await w.page.request.get(`/api/stations/${stationId(name)}/available-jobs`);
    const body = await r.json();
    return JSON.stringify(body).includes(PKA);
  };
  facts["V2.2-worker-visible"] = { כריכה: await jobsAt("כריכה"), אופסט: await jobsAt("אופסט") };
  facts["V2.2-validate"] = await (await w.page.request.get(`/api/jobs/validate?jobNumber=${PKA}`)).json();
  facts["V2.4-validate-unreleased"] = await (await w.page.request.get(`/api/jobs/validate?jobNumber=91002`)).json();
  await workerLogin(w.page, "9001");
  // The worker context lives in memory: open the job page with a client-side navigation, not a reload.
  const toJobPage = async () => {
    await w.page.evaluate(() => (window as unknown as { next: { router: { push: (u: string) => void } } }).next.router.push("/job"));
    await w.page.locator("#jobNumber").waitFor({ timeout: 20_000 });
  };
  await toJobPage();
  await w.page.locator("#jobNumber").fill(PKA);
  await w.page.getByRole("button", { name: /המשך/ }).click();
  await w.page.waitForTimeout(2000);
  facts["V2.2-worker-typed"] = await w.page.locator("body").innerText();
  await shot(w.page, testInfo, "V2.2-worker-typed-scheduled", "W1", w.consoleLog, "phone");
  await w.page.locator("#jobNumber").fill("91002");
  await w.page.getByRole("button", { name: /המשך/ }).click();
  await w.page.waitForTimeout(2000);
  facts["V2.4-worker-typed"] = await w.page.locator("body").innerText();
  await shot(w.page, testInfo, "V2.4-worker-typed-unreleased", "W1", w.consoleLog, "phone");
  const jobs0 = await rest<{ id: string }>("jobs", "select=id&job_number=eq.91002");
  facts["V2.4-job-created"] = jobs0.length > 0;

  // V2.3: date moved to today in the admin job controls
  const a = await openAs(browser, "desktop", "admin");
  const [job] = await rest<{ id: string; release_at: string | null }>("jobs", `select=id,release_at&job_number=eq.${PKA}`);
  facts["V2.2-release_at"] = job?.release_at;
  await open(a.page, "/admin/jobs");
  await a.page.getByText(PKA, { exact: true }).first().click();
  await a.page.waitForTimeout(1500);
  const releaseInput = a.page.locator(`#release-${job.id}`);
  const hasControls = await releaseInput.isVisible().catch(() => false);
  await shot(a.page, testInfo, "V2.3-manage-release-controls", "admin", a.consoleLog, "desktop");
  if (hasControls) {
    await releaseInput.fill(today);
    await a.page.getByRole("button", { name: "שמירת תאריך" }).click();
    await a.page.waitForTimeout(2000);
  }
  facts["V2.3-controls"] = hasControls;
  facts["V2.3-worker-visible"] = { כריכה: await jobsAt("כריכה"), אופסט: await jobsAt("אופסט") };
  facts["V2.3-validate"] = await (await w.page.request.get(`/api/jobs/validate?jobNumber=${PKA}`)).json();
  if (new URL(w.page.url()).pathname !== "/job") await toJobPage();
  await w.page.locator("#jobNumber").fill(PKA);
  await w.page.getByRole("button", { name: /המשך/ }).click();
  await w.page.waitForTimeout(2500);
  facts["V2.3-worker-after-typed"] = { url: new URL(w.page.url()).pathname };
  await shot(w.page, testInfo, "V2.3-worker-typed-released", "W1", w.consoleLog, "phone");

  // V2.5: a BINA sync moves the due date by 5 days
  const [order] = await rest<{ data: Record<string, unknown> }>("bina_dfhazmrashi", `select=data&bina_id=eq.${PKA}`);
  const newDue = new Date(Date.now() + 9 * 86_400_000).toISOString().slice(0, 10) + "T00:00:00";
  const sync = await a.page.request.post("/api/bina/sync", {
    headers: { "X-Sync-Key": process.env.BINA_SYNC_KEY! },
    data: { synced_at: new Date().toISOString(), sync_mode: "incremental", extractor_version: "visual-check", tables: { DFHazmRashi: [{ bina_id: PKA, data: { ...order.data, TarikAspaka: newDue }, source_updated_at: new Date().toISOString() }] } },
  });
  facts["V2.5-sync"] = { status: sync.status(), newDue };
  for (const [screen, url] of [["V2.5-admin-jobs", "/admin/jobs"], ["V2.5-overview", "/admin"], ["V2.5-bina", "/admin/bina"]] as const) {
    await open(a.page, url);
    const text = await a.page.locator("body").innerText();
    facts[screen] = { badge: text.includes("תאריך עודכן ב-BINA"), freshness: text.match(/עודכן מ-BINA[^\n]{0,30}/)?.[0] ?? null };
    await shot(a.page, testInfo, screen, "admin", a.consoleLog, "desktop");
  }
  // V2.5b: what the worker side gets for this job after the change
  const avail = await (await w.page.request.get(`/api/stations/${stationId("כריכה")}/available-jobs`)).json();
  const entry = (avail.jobs ?? []).find((j: { jobNumber?: string; job_number?: string }) => (j.jobNumber ?? j.job_number) === PKA);
  facts["V2.5b-worker-api"] = entry ?? null;
  await a.context.close();
  await w.context.close();
  note("V2", facts);
});

const clickTab = async (page: Page, name: string) => {
  await page.getByRole("tab", { name, exact: true }).or(page.getByRole("button", { name, exact: true })).first().click();
  await page.waitForTimeout(2000);
};

test("V2.6 / V2.7 labour report: worker day, job hours, worker comparison", async ({ page }, testInfo) => {
  only(testInfo, "desktop", "client-laptop");
  const consoleLog = collectConsoleErrors(page);
  await loginAs(page, "admin");
  await open(page, "/admin/reports/labor");
  await page.waitForTimeout(1500);
  const dayRow = page.locator("tr").filter({ hasText: "שחר רביבו" }).filter({ hasText: "1 שע׳ 27 דק׳" });
  const dayRowText = await dayRow.first().innerText({ timeout: 5000 }).catch(() => "");
  await shot(page, testInfo, "V2.6-worker-day", "admin", consoleLog);
  const facts: Record<string, unknown> = { dayRowText };
  if (testInfo.project.name === "desktop") {
    await clickTab(page, "עלות פק״ע");
    facts.jobsText = (await page.locator("table").first().innerText({ timeout: 5000 }).catch(() => "")).slice(0, 800);
    await shot(page, testInfo, "V2.7-job-labour", "admin", consoleLog);
    await clickTab(page, "השוואת עובדים");
    facts.compareText = (await page.locator("body").innerText()).slice(0, 2500);
    await shot(page, testInfo, "V2.7-worker-compare", "admin", consoleLog);
    // Rates and HR data are admin-only (Q1 default): purchasing and a rep must not see them.
    for (const role of ["purchasing", "repA"] as const) {
      await page.context().clearCookies();
      await loginAs(page, role);
      const api = await page.request.get("/api/admin/labor/compare");
      const rates = await page.request.get("/api/admin/hr/rates");
      await open(page, "/admin/reports/labor");
      facts[`nonAdmin-${role}`] = { compareStatus: api.status(), ratesStatus: rates.status(), path: new URL(page.url()).pathname, showsRate: /₪ לשעה|תעריף/.test(await page.locator("body").innerText()) };
      await shot(page, testInfo, "V2.7-labour-denied", role, collectConsoleErrors(page));
    }
  }
  note("V2.6", { [testInfo.project.name]: facts });
  expect(dayRowText).toContain("4 דק׳");
});

test("V2.8 rated speed per station drives the comparison", async ({ page }, testInfo) => {
  only(testInfo, "desktop");
  const consoleLog = collectConsoleErrors(page);
  await loginAs(page, "admin");
  await open(page, "/admin/manage");
  await clickTab(page, "תחנות");
  const card = page.locator("tr, li, div").filter({ hasText: /^כריכה/ }).filter({ has: page.getByRole("button", { name: "עריכת תחנה" }) }).last();
  await card.getByRole("button", { name: "עריכת תחנה" }).first().click();
  await page.waitForTimeout(1000);
  const field = page.locator("#station_rated_speed");
  const before = await field.inputValue();
  await field.fill("1200");
  await shot(page, testInfo, "V2.8-station-rated-speed", "admin", consoleLog);
  await page.locator('[role="dialog"]').getByRole("button", { name: /שמירה|עדכון/ }).last().click();
  await page.waitForTimeout(2000);
  const [st] = await rest<{ rated_units_per_hour: number }>("stations", "select=rated_units_per_hour&code=eq.VIS-BND");
  await open(page, "/admin/reports/labor");
  await clickTab(page, "השוואת עובדים");
  const compare = await page.locator("body").innerText();
  await shot(page, testInfo, "V2.8-compare-after", "admin", consoleLog);
  note("V2.8", { before, savedValue: st?.rated_units_per_hour, comparePercent: /%/.test(compare), mentionsRated: /מדורג/.test(compare), mentions10perHour: /10 ליח|10\/ש/.test(compare) });
  expect(Number(st?.rated_units_per_hour)).toBe(1200);
});

test("V2.9 / V4.2 HR thresholds and reconciliation", async ({ page }, testInfo) => {
  only(testInfo, "desktop");
  const consoleLog = collectConsoleErrors(page);
  await loginAs(page, "admin");
  await open(page, "/admin/hr/attendance");
  await clickTab(page, "ספי סטייה");
  await page.locator("#ignore-pct").fill("10");
  await page.locator("#alert-pct").fill("50");
  await page.getByRole("button", { name: "שמירת ספים" }).click();
  await page.waitForTimeout(1500);
  const savedMsg = (await page.locator("body").innerText()).includes("הספים נשמרו");
  await shot(page, testInfo, "V2.9-thresholds", "admin", consoleLog);
  const [settings] = await rest<{ deviation_ignore_pct: number; deviation_alert_pct: number }>("hr_settings", "select=deviation_ignore_pct,deviation_alert_pct");
  await clickTab(page, "התאמת נוכחות");
  await page.getByRole("button", { name: "הרצת התאמה ושליחת התראות" }).click();
  await page.waitForTimeout(4000);
  const rows = await page.locator("tr").filter({ hasText: "שחר רביבו" }).allInnerTexts();
  await shot(page, testInfo, "V2.9-reconciliation", "admin", consoleLog);
  const recon = await rest<{ work_date: string; deviation_pct: number; status: string; gross_source: string }>(
    "attendance_reconciliations", "select=work_date,deviation_pct,status,gross_source,workers!inner(worker_code)&workers.worker_code=eq.9011&order=work_date");
  const notes = await rest<{ notification_type: string; title: string; message: string }>("notifications", "select=notification_type,title,message&order=created_at.desc&limit=5");
  note("V2.9", { savedMsg, settings, rows, recon, latestNotifications: notes });
});

test("V3.1 procurement data check", async ({ page }, testInfo) => {
  only(testInfo, "desktop", "phone");
  const consoleLog = collectConsoleErrors(page);
  await loginAs(page, "purchasing");
  await open(page, "/purchasing");
  await page.getByRole("button", { name: "בדיקת נתוני רכש" }).click();
  await page.waitForTimeout(3000);
  const dialog = page.locator('[role="dialog"]');
  const text = await dialog.innerText();
  await dialog.screenshot({ path: path.join(VISUAL_OUT_DIR, `V3.1-data-check-dialog-purchasing-${testInfo.project.name}.png`) });
  await shot(page, testInfo, "V3.1-data-check", "purchasing", consoleLog);
  note("V3.1", { [testInfo.project.name]: text.slice(0, 2000) });
});

test("V1.13 / V3.5 paper tab", async ({ page }, testInfo) => {
  only(testInfo, "desktop", "phone");
  const consoleLog = collectConsoleErrors(page);
  await loginAs(page, "purchasing");
  await open(page, "/purchasing");
  await clickTab(page, "נייר");
  await page.waitForTimeout(2000);
  const text = await page.locator("body").innerText();
  await shot(page, testInfo, "V1.13-V3.5-paper", "purchasing", consoleLog);
  note("V1.13", { [testInfo.project.name]: { missingUnitLabel: text.includes("יחידה חסרה"), text: text.slice(0, 3000) } });
});

test("V3.4 / V3.4b import files, landed cost per ton and dated defaults", async ({ page }, testInfo) => {
  only(testInfo, "desktop");
  const consoleLog = collectConsoleErrors(page);
  await loginAs(page, "purchasing");
  await open(page, "/purchasing");
  await clickTab(page, "תיקי ייבוא");
  await shot(page, testInfo, "V3.4-import-list", "purchasing", consoleLog);
  const listBefore = await page.locator("table").first().innerText();
  await page.getByText("יבוא-2026-01 (דמה)").first().click();
  await page.waitForTimeout(2000);
  const fileText = await page.locator("body").innerText();
  await shot(page, testInfo, "V3.4-import-file", "purchasing", consoleLog);
  // V3.4b: a new default (release 5%) from today; existing files keep their values.
  await page.getByText("ברירות מחדל לשחרור והובלה").click();
  const details = page.locator("details");
  const today = israelToday();
  const [current] = await rest<{ freight_amount_ils: number; freight_basis_tons: number }>("landed_cost_defaults", "select=freight_amount_ils,freight_basis_tons&order=valid_from.desc&limit=1");
  await details.locator("label").filter({ hasText: "בתוקף מתאריך" }).locator("input").fill(today);
  await details.locator("label").filter({ hasText: "שחרור %" }).locator("input").fill("5");
  await details.locator("label").filter({ hasText: "הובלה (ש״ח)" }).locator("input").fill(String(current.freight_amount_ils));
  await details.locator("label").filter({ hasText: "לכל טון" }).locator("input").fill(String(current.freight_basis_tons));
  await details.locator("label").filter({ hasText: "הערה" }).locator("input").fill("בדיקה חזותית: 5% מהיום");
  await details.getByRole("button", { name: "שמירת ברירת מחדל חדשה" }).click();
  await page.waitForTimeout(2000);
  await shot(page, testInfo, "V3.4b-defaults", "purchasing", consoleLog);
  // A new file ordered today, with no release line, picks up 5%.
  const origin = new URL(page.url()).origin;
  const created = await page.request.post("/api/admin/imports", {
    headers: { Origin: origin },
    data: { kind: "file", file: { reference: `בדיקה-${Date.now()}`, supplier_name: "גטר נייר (דמה)", currency: "USD", fx_rate: 3.7, fx_date: today, total_tons: 20, order_date: today, status: "estimated" },
      lines: [{ kind: "goods", stage: "estimated", amount: 20000, currency: "USD", fx_rate: 3.7 }, { kind: "deposit", stage: "estimated", amount: 5700, currency: "ILS" }] },
  });
  const createdBody = await created.json().catch(() => ({}));
  await open(page, "/purchasing");
  await clickTab(page, "תיקי ייבוא");
  const listAfter = await page.locator("table").first().innerText();
  await shot(page, testInfo, "V3.4b-import-list-after", "purchasing", consoleLog);
  const landed = await (await page.request.get("/api/admin/imports")).json();
  note("V3.4", { listBefore, fileText: fileText.slice(0, 3000), createdStatus: created.status(), createdBody, listAfter, landed });
});

test("V-MEM AI memory pages (per user, linked notes)", async ({ browser }, testInfo) => {
  only(testInfo, "desktop");
  const facts: Record<string, unknown> = {};
  const s = await openAs(browser, "desktop", "repA");
  const origin = (process.env.VISUAL_BASE_URL ?? "http://127.0.0.1:3100");
  const pages = [
    { title: "תיאטרון הבמה", kind: "customer", body: "לקוח ותיק. מעדיפים [[למינציה מט]] על תוכניות ההצגה.\nאיש קשר: רכז רכש, עונה בבוקר.\nקשור ל-[[פסטיבל אור]]." },
    { title: "למינציה מט", kind: "paper", body: "ברירת המחדל לכריכות רכות. ספק עיקרי: [[נוי למינציה (דמה)]]." },
    { title: "נוי למינציה (דמה)", kind: "supplier", body: "זמן אספקה 3 ימי עבודה. מחיר לפי מטר." },
    { title: "פסטיבל אור", kind: "customer", body: "עבודה עונתית בקיץ. לבדוק מלאי [[למינציה מט]] באפריל." },
    { title: "תמיד לציין טווח תאריכים", kind: "rule", body: "כשאני שואל על רכש, תענה עם טווח התאריכים בהתחלה." },
    { title: "דוחות בבוקר", kind: "preference", body: "אני מעדיף סיכום קצר בשמונה בבוקר." },
  ];
  for (const p of pages) {
    const r = await s.page.request.post("/api/account/memory", { headers: { Origin: origin }, data: p });
    facts[`create-${p.title}`] = r.status();
  }
  await open(s.page, "/account/memory");
  await shot(s.page, testInfo, "V-MEM-list", "repA", s.consoleLog, "desktop");
  await s.page.getByText("תיאטרון הבמה", { exact: true }).first().click();
  await s.page.waitForTimeout(1500);
  facts.pageText = (await s.page.locator("body").innerText()).slice(0, 1500);
  await shot(s.page, testInfo, "V-MEM-page", "repA", s.consoleLog, "desktop");
  const graphBtn = s.page.getByRole("button", { name: /מפה|גרף|קשרים/ }).first();
  if (await graphBtn.isVisible().catch(() => false)) {
    await graphBtn.click();
    await s.page.waitForTimeout(1500);
    await shot(s.page, testInfo, "V-MEM-graph", "repA", s.consoleLog, "desktop");
  }
  await s.context.close();
  // Per user: rep B sees none of rep A's pages.
  const b = await openAs(browser, "phone", "repB");
  const bList = await (await b.page.request.get("/api/account/memory")).json();
  facts.repBSeesRepA = JSON.stringify(bList).includes("תיאטרון הבמה");
  await open(b.page, "/account/memory");
  await shot(b.page, testInfo, "V-MEM-empty-other-user", "repB", b.consoleLog, "phone");
  await b.context.close();
  const p = await openAs(browser, "phone", "repA");
  await open(p.page, "/account/memory");
  await shot(p.page, testInfo, "V-MEM-list", "repA", p.consoleLog, "phone");
  await p.context.close();
  note("V-MEM", facts);
  expect(facts.repBSeesRepA).toBe(false);
});
