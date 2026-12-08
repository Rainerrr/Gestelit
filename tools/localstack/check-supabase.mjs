#!/usr/bin/env node
// Proves supabase-js works against the local stack with the generated keys.
// Usage: node tools/localstack/check-supabase.mjs [--env <worktree>/.env.test]
// Read-mostly: the only write is an insert+delete on a scratch row in workers.
import path from "node:path";
import { createRequire } from "node:module";
import { assertTestSupabaseUrl } from "./guard.mjs";

const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const envFile = path.resolve(args.includes("--env") ? args[args.indexOf("--env") + 1] : ".env.test");
const cwdRequire = createRequire(path.join(path.dirname(envFile), "package.json"));
const load = (name) => { try { return cwdRequire(name); } catch { return require(name); } };
load("dotenv").config({ path: envFile, override: true, quiet: true });
const { createClient } = load("@supabase/supabase-js");

const url = assertTestSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL);
const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const service = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY, opts);
const anon = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, opts);

const results = [];
async function check(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail });
  } catch (error) {
    results.push({ name, ok: false, detail: error instanceof Error ? error.message : String(error) });
  }
}
const must = ({ data, error, count }) => {
  if (error) throw new Error(`${error.code ?? ""} ${error.message}`);
  return count ?? (Array.isArray(data) ? data.length : data);
};

await check("service: select table (sales_users)", async () => `rows=${must(await service.from("sales_users").select("id", { count: "exact", head: true }))}`);
await check("service: select view (stg_bina_work_orders)", async () => `rows=${must(await service.from("stg_bina_work_orders").select("bina_id", { count: "exact", head: true }))}`);
await check("service: select mart view (mart_procurement_invoice_lines)", async () => `rows=${must(await service.from("mart_procurement_invoice_lines").select("bina_id", { count: "exact", head: true }))}`);
await check("service: rpc (get_jobs_with_stats)", async () => `rows=${must(await service.rpc("get_jobs_with_stats"))}`);
await check("service: insert + delete (workers scratch row)", async () => {
  const code = `LSCHK${Date.now() % 100000}`;
  const ins = await service.from("workers").insert({ worker_code: code, full_name: "בדיקת מחסנית" }).select("id").single();
  must(ins);
  must(await service.from("workers").delete().eq("id", ins.data.id));
  return "ok";
});
await check("anon: blocked from sales_users", async () => {
  const { error } = await anon.from("sales_users").select("id").limit(1);
  if (!error) throw new Error("anon could read sales_users");
  return `denied (${error.code})`;
});
await check("gateway: storage answers 503", async () => {
  const res = await fetch(`${url}/storage/v1/bucket`);
  if (res.status !== 503) throw new Error(`HTTP ${res.status}`);
  return "503";
});

for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}  ${r.detail}`);
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `${failed} check(s) failed` : `all ${results.length} checks passed`);
process.exit(failed ? 1 : 0);
