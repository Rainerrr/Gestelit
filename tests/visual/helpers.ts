import { expect, type Page, type TestInfo } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

// Logins created by scripts/seed-visual-check.mjs (synthetic, local stack only).
export const VISUAL_PASSWORD = "Visual-Check-2026";
export const VISUAL_USERS = {
  admin: { email: "admin@visual.test", name: "יעל שפירא", landing: "/admin" },
  manager: { email: "manager@visual.test", name: "דנה אברהם", landing: "/sales/dashboard" },
  purchasing: { email: "purchasing@visual.test", name: "טל פרידמן", landing: "/purchasing" },
  repA: { email: "rep.a@visual.test", name: "רוני כהן", landing: "/sales/dashboard" },
  repB: { email: "rep.b@visual.test", name: "מאיה לוי", landing: "/sales/dashboard" },
  repC: { email: "rep.c@visual.test", name: "אבי מזרחי", landing: "/sales/dashboard" },
  repD: { email: "rep.d@visual.test", name: "שירן פרץ", landing: "/sales/dashboard" },
  repE: { email: "rep.e@visual.test", name: "עומר ביטון", landing: "/sales/dashboard" },
} as const;
export type VisualRole = keyof typeof VISUAL_USERS;

// Worker codes seeded for the floor flow. W1 works at "כריכה", W2 at "אופסט".
export const VISUAL_WORKERS = { W1: "9001", W2: "9002" } as const;

/** Fast login through the real login API. Cookies land in the page's browser context. */
export async function loginAs(page: Page, role: VisualRole) {
  const user = VISUAL_USERS[role];
  const response = await page.request.post("/api/auth/login", {
    data: { email: user.email, password: VISUAL_PASSWORD },
  });
  expect(response.status(), `login ${role}: ${await response.text()}`).toBe(200);
  return user;
}

/** Login through the sign-in form, the way a person does it. */
export async function loginViaForm(page: Page, role: VisualRole) {
  const user = VISUAL_USERS[role];
  await page.goto("/sign-in");
  await page.locator("#sales-email").fill(user.email);
  await page.locator("#sales-password").fill(VISUAL_PASSWORD);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((url) => url.pathname !== "/sign-in", { timeout: 60_000 });
  return user;
}

/** Worker app login with a worker code (lands on the station picker). */
export async function workerLogin(page: Page, code: string) {
  await page.goto("/login");
  await settle(page);
  await page.locator('input[inputmode="numeric"]').first().fill(code);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForURL((url) => url.pathname === "/station", { timeout: 60_000 });
  await settle(page);
}

export async function logout(page: Page) {
  await page.context().clearCookies();
}

// ------------------------------------------------------------------ objective checks

import { TECHNICAL_NAME_PATTERN } from "./patterns";
export { TECHNICAL_NAME_PATTERN };

/** Find technical names (view/table/RPC names, undefined, NaN) in the visible page text. */
export async function findTechnicalNames(page: Page) {
  const text = await page.evaluate(() => document.body?.innerText ?? "");
  const hits: Array<{ match: string; context: string }> = [];
  for (const m of text.matchAll(TECHNICAL_NAME_PATTERN)) {
    const at = m.index ?? 0;
    hits.push({ match: m[0], context: text.slice(Math.max(0, at - 40), at + m[0].length + 40).replace(/\s+/g, " ") });
  }
  return hits;
}

export type PurpleHit = {
  element: string;
  property: string;
  value: string;
  reason: "brand-token" | "purple-hue";
  text: string;
};

/**
 * Computed-colour scan: every visible element outside [data-brand-logo] whose text,
 * background, border, or SVG fill/stroke equals the purple brand token (--primary),
 * or (hueCheck) any other clearly purple hue. Icons count.
 */
export async function findPurpleOutsideLogo(page: Page, { hueCheck = true } = {}): Promise<PurpleHit[]> {
  return page.evaluate((withHue) => {
    const probe = document.createElement("span");
    probe.style.color = "hsl(var(--primary))";
    document.body.appendChild(probe);
    const brand = getComputedStyle(probe).color;
    probe.remove();
    const rgb = (value: string) => {
      const m = value.match(/rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)/);
      if (!m) return null;
      const alpha = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
      return { r: +m[1], g: +m[2], b: +m[3], a: alpha };
    };
    const brandRgb = rgb(brand);
    const isPurpleHue = (c: { r: number; g: number; b: number }) => {
      const r = c.r / 255, g = c.g / 255, b = c.b / 255;
      const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
      if (d < 0.12) return false; // greys
      const l = (max + min) / 2;
      const s = d / (1 - Math.abs(2 * l - 1));
      let h = 0;
      if (max === r) h = 60 * (((g - b) / d) % 6);
      else if (max === g) h = 60 * ((b - r) / d + 2);
      else h = 60 * ((r - g) / d + 4);
      if (h < 0) h += 360;
      return h >= 255 && h <= 300 && s >= 0.3;
    };
    const describe = (el: Element) => {
      const id = el.id ? `#${el.id}` : "";
      const cls = typeof el.className === "string" && el.className ? `.${el.className.trim().split(/\s+/).slice(0, 3).join(".")}` : "";
      return `${el.tagName.toLowerCase()}${id}${cls}`;
    };
    const hits: Array<{ element: string; property: string; value: string; reason: "brand-token" | "purple-hue"; text: string }> = [];
    for (const el of Array.from(document.querySelectorAll("body *"))) {
      if (el.closest("[data-brand-logo]")) continue;
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "none" || parseFloat(style.opacity) === 0) continue;
      const box = el.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      const isSvg = el instanceof SVGElement;
      const props: string[] = ["background-color"];
      if (isSvg) props.push("fill", "stroke");
      else {
        const ownText = Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
        if (ownText) props.push("color");
        if (parseFloat(style.borderTopWidth) > 0) props.push("border-top-color");
      }
      for (const prop of props) {
        const value = style.getPropertyValue(prop);
        const c = rgb(value);
        if (!c || c.a === 0) continue;
        // One finding per icon: SVG children that only inherit the icon colour are skipped.
        if (isSvg && el.tagName.toLowerCase() !== "svg" && el.parentElement && getComputedStyle(el.parentElement).getPropertyValue(prop) === value) continue;
        let reason: "brand-token" | "purple-hue" | null = null;
        if (brandRgb && c.r === brandRgb.r && c.g === brandRgb.g && c.b === brandRgb.b) reason = "brand-token";
        else if (withHue && isPurpleHue(c)) reason = "purple-hue";
        if (reason) {
          hits.push({ element: describe(el), property: prop, value, reason, text: (el.textContent ?? "").trim().slice(0, 40) });
          break;
        }
      }
    }
    return hits;
  }, hueCheck);
}

/** No horizontal scroll (the 390 px rule). */
export async function measureHorizontalOverflow(page: Page) {
  return page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    overflow: document.documentElement.scrollWidth > window.innerWidth,
  }));
}

// Console noise that is a known limit of the local stack, not an app defect:
// realtime and storage are stubbed by the gateway (503).
export const LOCALSTACK_CONSOLE_NOISE = [/\/realtime\/v1\//, /\/storage\/v1\//, /WebSocket connection to .* failed/];

/** Collect console errors and uncaught page errors from the moment it is attached. */
export function collectConsoleErrors(page: Page, { ignore = LOCALSTACK_CONSOLE_NOISE } = {}) {
  const errors: string[] = [];
  const ignored: string[] = [];
  const push = (text: string) => (ignore.some((re) => re.test(text)) ? ignored : errors).push(text);
  page.on("console", (msg) => {
    if (msg.type() === "error") push(`${msg.text()}${msg.location()?.url ? ` @ ${msg.location().url}` : ""}`);
  });
  page.on("pageerror", (err) => push(`pageerror: ${err.message}`));
  return { errors, ignored };
}

export type ScreenCheck = {
  screen: string;
  role: string;
  viewport: string;
  url: string;
  screenshot: string;
  technicalNames: Awaited<ReturnType<typeof findTechnicalNames>>;
  purpleOutsideLogo: PurpleHit[];
  brand: { primary: string; dark: boolean; font: string; invalidLogos: number };
  horizontalOverflow: Awaited<ReturnType<typeof measureHorizontalOverflow>>;
  consoleErrors: string[];
  consoleIgnored: number;
};

/**
 * Screenshot + every objective check, written next to the PNG as JSON.
 * Set VISUAL_ENFORCE=1 to turn the checks into soft assertions (after-change runs);
 * the baseline run records them without failing.
 */
export async function captureScreen(
  page: Page,
  testInfo: TestInfo,
  opts: { screen: string; role: string; outDir: string; console: ReturnType<typeof collectConsoleErrors>; viewport?: string },
): Promise<ScreenCheck> {
  fs.mkdirSync(opts.outDir, { recursive: true });
  // A flow that opens its own browser context (e.g. admin on desktop, then a worker on a phone) names it here.
  const viewport = opts.viewport ?? testInfo.project.name;
  const base = `${opts.screen}-${opts.role}-${viewport}`;
  const screenshot = path.join(opts.outDir, `${base}.png`);
  await hideDevOverlay(page);
  await screenshotWholePage(page, screenshot);
  const result: ScreenCheck = {
    screen: opts.screen,
    role: opts.role,
    viewport,
    url: page.url(),
    screenshot,
    technicalNames: await findTechnicalNames(page),
    // Retain the original distribution scan for baseline comparisons. Purple now identifies actions too.
    purpleOutsideLogo: await findPurpleOutsideLogo(page),
    brand: await page.evaluate(() => ({
      primary: getComputedStyle(document.body).getPropertyValue("--primary").trim(),
      dark: document.documentElement.classList.contains("dark"),
      font: getComputedStyle(document.body).fontFamily,
      invalidLogos: [...document.querySelectorAll<HTMLImageElement>("[data-brand-logo] img")]
        .filter(img => img.getClientRects().length && (!img.naturalWidth || !img.src.includes("gestelit-logo.png"))).length,
    })),
    horizontalOverflow: await measureHorizontalOverflow(page),
    consoleErrors: [...opts.console.errors],
    consoleIgnored: opts.console.ignored.length,
  };
  fs.writeFileSync(path.join(opts.outDir, `${base}.json`), JSON.stringify(result, null, 2));
  await testInfo.attach(base, { path: screenshot, contentType: "image/png" });
  if (process.env.VISUAL_ENFORCE === "1") {
    expect.soft(result.technicalNames, `${base}: technical names in visible text`).toEqual([]);
    expect.soft(result.brand.primary, `${base}: Gestelit purple`).toBe(result.brand.dark ? "271 76% 76%" : "271 53% 37%");
    expect.soft(result.brand.font, `${base}: Hebrew typeface`).toContain("Rubik");
    expect.soft(result.brand.invalidLogos, `${base}: broken or substituted logo`).toBe(0);
    if (viewport === "phone") expect.soft(result.horizontalOverflow.overflow, `${base}: horizontal scroll at 390`).toBe(false);
    expect.soft(result.consoleErrors, `${base}: console errors`).toEqual([]);
  }
  return result;
}

/** Hide the Next.js dev-mode badge so it does not cover content in screenshots. */
export async function hideDevOverlay(page: Page) {
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" }).catch(() => undefined);
}

/**
 * Full-page screenshot that keeps fixed headers / bottom bars where a person sees them.
 * Playwright's native fullPage paints sticky and fixed bars at the first fold on long
 * pages, and misses content that scrolls inside an inner container (the admin shell).
 * Instead the viewport is grown temporarily to the full content height (document scroll
 * height, or the hidden height of the largest inner scroller), then restored.
 */
export async function screenshotWholePage(page: Page, file: string) {
  const viewport = page.viewportSize();
  const extra = await page.evaluate(() => {
    window.scrollTo(0, 0);
    const doc = document.scrollingElement ?? document.documentElement;
    let best = Math.max(0, doc.scrollHeight - window.innerHeight);
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
      const style = getComputedStyle(el);
      if (!/(auto|scroll)/.test(style.overflowY)) continue;
      if (el.clientWidth < window.innerWidth * 0.5) continue; // side panels, menus
      best = Math.max(best, el.scrollHeight - el.clientHeight);
    }
    return best;
  });
  if (!viewport || extra <= 0) {
    await page.screenshot({ path: file });
    return;
  }
  await page.setViewportSize({ width: viewport.width, height: Math.min(viewport.height + extra, 12_000) });
  await page.waitForTimeout(400);
  await page.screenshot({ path: file });
  await page.setViewportSize(viewport);
  await page.waitForTimeout(200);
}

/** Wait until the page has settled: network idle (bounded) and no loading spinners. */
export async function settle(page: Page) {
  await page.waitForLoadState("domcontentloaded");
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
  await page.waitForTimeout(800);
}

export const VISUAL_OUT_DIR = process.env.VISUAL_OUT_DIR ?? path.resolve(__dirname, "../../test-results/visual-shots");
