#!/usr/bin/env node
/**
 * Time-to-data for the main portal pages, headless (Playwright), against a running dev server.
 *
 *   SUPABASE_FAKE_RTT_MS=180 PERF_TRACE=1 tools/localstack/dev.sh <worktree> 3103   # server side
 *   node scripts/perf/measure-pages.mjs [--base http://127.0.0.1:3103] [--runs 3] [--out result.json]
 *
 * For every page it records:
 *   cold   a full page load in a fresh tab of a signed-in browser (no client cache): ms until the page shows data
 *          (no skeleton bars / "בודקים את פרטי הכניסה…" left in <main>), plus the /api requests it made;
 *   repeat a client-side navigation back to the page after the others were visited (the cached path).
 * With PERF_TRACE=1 on the server, the Supabase calls of each cold load are summarised from .next/perf-trace.jsonl.
 */
import { chromium } from "@playwright/test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const BASE = opt("base", "http://127.0.0.1:3103");
const RUNS = Number(opt("runs", "3"));
const OUT = opt("out", null);
const TRACE = opt("trace", ".next/perf-trace.jsonl");
const EMAIL = opt("email", "admin@visual.test");
const PASSWORD = opt("password", "Visual-Check-2026");
// --no-boot: forget the role hint before each cold load (a browser that never opened the app: no early data start).
const NO_BOOT = args.includes("--no-boot");
// --gap <ms>: wait between cold loads (e.g. 31000 to let the 30 s server auth cache expire: a first visit after idle).
const GAP_MS = Number(opt("gap", "400"));
// --cold-only: skip the repeat (client navigation) pass.
const COLD_ONLY = args.includes("--cold-only");
const PAGES = (opt("pages", "/admin,/purchasing,/purchasing/finance,/sales,/sales/activity,/admin/weekly")).split(",");

const ready = () => {
  const text = document.body?.innerText ?? "";
  if (text.includes("בודקים את פרטי הכניסה")) return false;
  const main = document.querySelector("#portal-main") ?? document.querySelector("main");
  if (!main) return false;
  if (main.querySelector(".animate-pulse")) return false;
  return (main.innerText ?? "").trim().length > 40;
};

function traceSince(at) {
  if (!existsSync(TRACE)) return null;
  const rows = readFileSync(TRACE, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((row) => row.at >= at && row.req);
  const byReq = new Map();
  for (const row of rows) byReq.set(row.req, [...(byReq.get(row.req) ?? []), row]);
  const depth = (calls) => {
    const sorted = [...calls].sort((a, b) => a.start - b.start);
    const best = sorted.map(() => 1);
    for (let i = 0; i < sorted.length; i += 1) for (let j = 0; j < i; j += 1) if (sorted[j].end <= sorted[i].start + 1) best[i] = Math.max(best[i], best[j] + 1);
    return Math.max(0, ...best);
  };
  const requests = [...byReq.values()].map((calls) => ({ path: calls[0].path, calls: calls.length, depth: depth(calls) }));
  return { calls: rows.length, requests: requests.length, maxDepth: Math.max(0, ...requests.map((r) => r.depth)), perRequest: requests };
}

const median = (values) => {
  const sorted = values.filter((v) => typeof v === "number").sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
};

async function login(context) {
  const response = await context.request.post(`${BASE}/api/auth/login`, {
    data: { email: EMAIL, password: PASSWORD },
    headers: { Origin: BASE },
  });
  if (!response.ok()) throw new Error(`login failed: ${response.status()} ${await response.text()}`);
}

async function coldLoad(context, path) {
  const page = await context.newPage();
  if (NO_BOOT) await page.addInitScript(() => localStorage.removeItem("gestelit:prefetch-context"));
  const api = [];
  page.on("requestfinished", async (request) => {
    const url = new URL(request.url());
    if (!url.pathname.startsWith("/api/")) return;
    const timing = request.timing();
    api.push({ path: `${url.pathname}${url.search}`, start: Math.round(timing.startTime), ms: Math.round(timing.responseEnd) });
  });
  const startedAt = Date.now();
  await page.goto(`${BASE}${path}`, { waitUntil: "commit" });
  await page.waitForFunction(ready, null, { timeout: 60_000, polling: 25 });
  const ms = await page.evaluate(() => Math.round(performance.now()));
  await page.waitForTimeout(1500); // let trailing requests (badges, polls) land for the counts
  await page.close();
  const origin = api.length ? Math.min(...api.map((r) => r.start)) : 0;
  return { ms, startedAt, api: api.map((r) => ({ ...r, start: r.start - origin })) };
}

async function repeatVisits(context) {
  const page = await context.newPage();
  await page.goto(`${BASE}${PAGES[0]}`, { waitUntil: "commit" });
  await page.waitForFunction(ready, null, { timeout: 60_000, polling: 25 });
  await page.waitForFunction(() => Boolean(window.nd?.router), null, { timeout: 30_000 });
  const results = {};
  // Visit every page once (fills the client cache), then come back to each from another page.
  for (const path of PAGES.slice(1)) {
    await page.evaluate((p) => window.nd.router.push(p), path);
    await page.waitForURL(`**${path}`);
    await page.waitForFunction(ready, null, { timeout: 60_000, polling: 25 });
  }
  for (let run = 0; run < RUNS; run += 1)
    for (const [index, path] of PAGES.entries()) {
      const from = PAGES[(index + PAGES.length - 1) % PAGES.length];
      await page.evaluate((p) => window.nd.router.push(p), from);
      await page.waitForURL(`**${from}`);
      await page.waitForFunction(ready, null, { timeout: 60_000, polling: 25 });
      await page.waitForTimeout(300);
      const t0 = await page.evaluate(() => performance.now());
      await page.evaluate((p) => window.nd.router.push(p), path);
      await page.waitForURL(`**${path}`);
      await page.waitForFunction(ready, null, { timeout: 60_000, polling: 25 });
      const t1 = await page.evaluate(() => performance.now());
      (results[path] ??= []).push(Math.round(t1 - t0));
    }
  await page.close();
  return results;
}

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "he-IL" });
await login(context);

// Warm-up: compile every page and route once (dev server), untimed.
for (const path of PAGES) await coldLoad(context, path).catch(() => null);

const report = {};
for (const path of PAGES) {
  const cold = [];
  for (let run = 0; run < RUNS; run += 1) {
    await new Promise((resolve) => setTimeout(resolve, GAP_MS));
    const result = await coldLoad(context, path);
    cold.push({ ...result, trace: traceSince(result.startedAt) });
  }
  report[path] = {
    coldMs: median(cold.map((c) => c.ms)),
    coldRuns: cold.map((c) => c.ms),
    apiRequests: cold.at(-1).api.length,
    api: cold.at(-1).api,
    supabaseCalls: median(cold.map((c) => c.trace?.calls)),
    maxDepth: median(cold.map((c) => c.trace?.maxDepth)),
    perRequest: cold.at(-1).trace?.perRequest ?? null,
  };
}
const repeat = COLD_ONLY ? {} : await repeatVisits(context);
for (const path of PAGES) Object.assign(report[path], { repeatMs: median(repeat[path] ?? []), repeatRuns: repeat[path] });
await browser.close();

console.log("| page | cold time-to-data ms | repeat (client nav) ms | /api requests | supabase calls | max sequential depth |");
console.log("|---|---|---|---|---|---|");
for (const path of PAGES) {
  const r = report[path];
  console.log(`| ${path} | ${r.coldMs} | ${r.repeatMs} | ${r.apiRequests} | ${r.supabaseCalls ?? "-"} | ${r.maxDepth ?? "-"} |`);
}
if (OUT) writeFileSync(OUT, JSON.stringify(report, null, 2));
