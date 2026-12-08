// Import landed-cost lines for paper import files from a spreadsheet (C4/C5).
//
//   node scripts/import-landed-costs.mjs <file.xlsx> --dry-run
//   node scripts/import-landed-costs.mjs <file.xlsx> --env .env.test --actor <sales_users.id> [--replace]
//
// One row per cost line. Required columns: תיק, סוג עלות, סכום. Optional: ספק, קוד ספק,
// הזמנה, תנאי מסירה, נמל, סוג נייר, מטבע תיק, שער תיק, טון, תאריך הזמנה, מצב, שלב, מטבע,
// שער, תאריך שער, פיקדון מוחזר, הערה (English aliases accepted).
// --dry-run (the default when --env is missing) only prints a preview with the landed cost
// per ton, using the same calculator as the screen; it never connects to a database.
// Writing goes through save_import_file, which audits every change. Existing references
// are skipped unless --replace. A production database is refused unless
// --production-approved is passed (needs Idan's explicit OK).
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { createRequire } from "node:module";
import { normalizeLandedCostRows } from "./lib/landed-cost-import.mjs";

const require = createRequire(import.meta.url);
const { loadSheetRows } = require("./worker-sheet.cjs");
const PRODUCTION_REF = "nuhbytocovtywdrgwgzk";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const optionValues = new Set(["--env", "--actor", "--sheet"].map(option).filter(Boolean));
const inputPath = args.find((a) => !a.startsWith("--") && !optionValues.has(a));
if (!inputPath || !fs.existsSync(inputPath)) {
  console.error("Usage: node scripts/import-landed-costs.mjs <file.xlsx> [--dry-run] [--env <file> --actor <uuid>] [--replace] [--sheet <n>]");
  process.exit(2);
}
const envFile = option("--env");
const dryRun = flag("--dry-run") || !envFile;

let calculator;
try {
  // Same calculator as the screen (Node >= 22.18 strips the TypeScript types).
  calculator = await import(new URL("../lib/landed-cost/calculator.ts", import.meta.url).href);
} catch (error) {
  console.error("Could not load lib/landed-cost/calculator.ts. Use Node 22.18 or newer.", error.message);
  process.exit(2);
}
const { calculateLandedCost, defaultsForDate, validateCostLines, validateImportFile } = calculator;

const rows = loadSheetRows(path.resolve(inputPath), Number(option("--sheet") ?? 0));
const normalized = normalizeLandedCostRows(rows);
// Defaults used for the preview only; the database applies its own dated defaults on read.
const previewDefaults = [{ valid_from: "2000-01-01", port_release_pct: 4, freight_amount_ils: 2600, freight_basis_tons: 25 }];
const round = (v) => (v == null ? "חסר" : Math.round(v * 100) / 100);
const valid = [];
for (const entry of normalized.files) {
  try {
    const file = validateImportFile(entry.file);
    const lines = validateCostLines(entry.lines);
    const result = calculateLandedCost(file, lines, defaultsForDate(previewDefaults, file.order_date));
    valid.push({ file, lines, rows: entry.rows, result });
  } catch (error) {
    normalized.errors.push({ row: entry.rows[0], reason: `תיק ${entry.file.reference}: ${error.message}` });
  }
}

console.log(JSON.stringify({
  file: inputPath,
  dryRun,
  sourceRows: Math.max(0, rows.length - 1),
  files: valid.length,
  unknownColumns: normalized.unknownColumns,
  errors: normalized.errors,
  preview: valid.map(({ file, lines, rows: sourceRows, result }) => ({
    reference: file.reference,
    supplier: file.supplier_name,
    tons: file.total_tons,
    sourceRows,
    lines: lines.length,
    depositsExcludedIls: round(result.deposits_excluded_ils),
    linesMissingFx: result.lines_missing_fx,
    estimated: { totalIls: round(result.estimated.total_ils), perTonIls: round(result.estimated.per_ton_ils) },
    final: { totalIls: round(result.final.total_ils), perTonIls: round(result.final.per_ton_ils) },
    componentSources: Object.fromEntries(Object.entries(result.estimated.components).map(([k, c]) => [k, c.source])),
  })),
}, null, 2));

if (dryRun) process.exit(normalized.errors.length ? 1 : 0);
if (normalized.errors.length) {
  console.error("Fix the errors above before writing (nothing was written).");
  process.exit(1);
}

const { default: dotenv } = await import("dotenv");
const env = dotenv.parse(fs.readFileSync(path.resolve(envFile)));
const url = env.NEXT_PUBLIC_SUPABASE_URL;
const key = env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error(`NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required in ${envFile}`);
if (url.includes(PRODUCTION_REF) && !flag("--production-approved")) {
  console.error("Refusing to write to the production database without --production-approved (needs explicit approval).");
  process.exit(2);
}
const actorId = option("--actor");
if (!actorId || !/^[0-9a-f-]{36}$/i.test(actorId)) throw new Error("--actor <sales_users.id> is required for the audit trail");
const { createClient } = await import("@supabase/supabase-js");
const db = createClient(url, key, { auth: { persistSession: false } });
const actor = await db.from("sales_users").select("id,portal_role,is_active").eq("id", actorId).maybeSingle();
if (actor.error || !actor.data?.is_active || !["admin", "purchasing"].includes(actor.data.portal_role))
  throw new Error("The actor must be an active admin or purchasing user");

const summary = { created: 0, replaced: 0, skipped: [] };
for (const { file, lines } of valid) {
  const existing = await db.from("import_files").select("id,updated_at,reference").ilike("reference", file.reference.replace(/[%_\\]/g, "\\$&")).maybeSingle();
  if (existing.error) throw new Error(`Lookup failed for ${file.reference}`);
  if (existing.data && !flag("--replace")) {
    summary.skipped.push(file.reference);
    continue;
  }
  const { error } = await db.rpc("save_import_file", {
    actor: actorId,
    actor_role: actor.data.portal_role,
    file: { ...file, id: existing.data?.id ?? null },
    lines,
    expected_updated_at: existing.data?.updated_at ?? null,
  });
  if (error) throw new Error(`Saving ${file.reference} failed: ${error.message}`);
  if (existing.data) summary.replaced += 1;
  else summary.created += 1;
}
console.log(JSON.stringify(summary, null, 2));
