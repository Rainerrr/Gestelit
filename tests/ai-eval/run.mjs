#!/usr/bin/env node
// Gestelit AI agent evaluation runner. LOCAL STACK ONLY.
//
//   node tests/ai-eval/run.mjs --cases tests/ai-eval/cases.dev.json --out <dir> [--concurrency 6]
//        [--only id1,id2] [--category memory] [--base http://127.0.0.1:3100] [--env .env.test] [--keep-memory]
//
// At the start of a run it wipes ai_memory_pages of every test user (*@visual.test roles below) so
// every run starts from the same empty memory (--keep-memory skips that).
//
// What it does, per case:
//   - logs in over HTTP as each role the case uses (POST /api/auth/login with an Origin header,
//     one cookie jar per role, one login per role per run);
//   - optional setup: snapshot a user's AI memory, wipe it, seed pages through /api/account/memory;
//   - sends every turn to the right chat API: admin/purchasing -> /api/admin/ai/chat (sessionId
//     continuity, newSession:true starts a new one); sales roles -> /api/sales/ai/chat (the client
//     owns the history, exactly like the sales UI: the runner keeps the user/assistant turns and
//     newSession:true clears them);
//   - records the full JSON answer, HTTP status, latency, the model calls and tool calls of that
//     turn (attributed from the bridge call log, see "Tool-call attribution" in README.md),
//     ground-truth SQL results (read-only session) and memory side effects (ai_memory_pages of
//     every user the case touches, before and after);
//   - runs machine checks (regexes on the answer, tool names, tool arguments, memory after) and
//     the hygiene checks (no technical names, no pipe tables, answer is Hebrew). The written
//     expectations stay for a human or model judge: the runner does not pretend to grade them.
//   - restores the memory snapshot it took, so a run leaves memory as it found it.
//
// Scheduling: up to --concurrency cases at once, but never two cases that share a role (so memory
// diffs and the per-user rate limit are attributable to one case).
//
// Safety: refuses unless the base URL is http://127.0.0.1:3100 and the env file points to the local
// stack (local Supabase, local Claude bridge on 127.0.0.1:8798, LOCALSTACK_DB=gestelit_eval, no
// production ref or Render host anywhere). It never restarts anything and never writes business data.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../..");
const BRIDGE_LOG_DEFAULT = path.resolve(REPO, "../tools/claude-responses-bridge/calls.jsonl");
const PASSWORD = "Visual-Check-2026";
const ROLES = {
  admin: { email: "admin@visual.test", api: "admin" },
  purchasing: { email: "purchasing@visual.test", api: "admin" },
  sales_manager: { email: "manager@visual.test", api: "sales" },
  sales_rep_a: { email: "rep.a@visual.test", api: "sales" },
  sales_rep_b: { email: "rep.b@visual.test", api: "sales" },
  sales_rep_c: { email: "rep.c@visual.test", api: "sales" },
  sales_rep_d: { email: "rep.d@visual.test", api: "sales" },
  sales_rep_e: { email: "rep.e@visual.test", api: "sales" },
};
const PROD_MARKERS = [/nuhbytocovtywdrgwgzk/i, /onrender\.com/i, /supabase\.co\b/i, /api\.openai\.com/i];

// ------------------------------------------------------------------ args
const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : fallback;
};
const casesFile = arg("--cases");
const outDir = arg("--out");
const concurrency = Math.max(1, Number(arg("--concurrency", "6")) || 6);
const keepMemory = argv.includes("--keep-memory");
// --dev-stack: a worktree's own dev server (http://127.0.0.1:31xx) and its local DB (LOCALSTACK_DB=gestelit_*), for
// running a few cases against work in progress. Still local-only, still the Claude bridge, no paid API.
const devStack = argv.includes("--dev-stack");
const BASE = (arg("--base", "http://127.0.0.1:3100") || "").replace(/\/+$/, "");
const envFile = path.resolve(arg("--env", path.join(REPO, ".env.test")));
const bridgeLog = path.resolve(arg("--bridge-log", BRIDGE_LOG_DEFAULT));
const only = arg("--only") ? new Set(arg("--only").split(",").map((s) => s.trim()).filter(Boolean)) : null;
const onlyCategory = arg("--category");
const turnTimeoutMs = Number(arg("--turn-timeout", "150000"));
// Cross-process role locks: two runner processes (e.g. dev + holdout at once) never use the same
// test user at the same time. One directory per role, created atomically with mkdir.
const roleLockDir = path.resolve(arg("--role-lock-dir", path.resolve(REPO, "../ai-eval-runs/.role-locks")));
const heldLocks = new Set();
function lockRoles(roles) {
  fs.mkdirSync(roleLockDir, { recursive: true });
  const got = [];
  for (const r of [...roles].sort()) {
    try {
      fs.mkdirSync(path.join(roleLockDir, r));
      fs.writeFileSync(path.join(roleLockDir, r, "pid"), String(process.pid));
      got.push(r);
    } catch {
      got.forEach(unlockRole);
      return false;
    }
  }
  got.forEach((r) => heldLocks.add(r));
  return true;
}
function unlockRole(r) {
  fs.rmSync(path.join(roleLockDir, r), { recursive: true, force: true });
  heldLocks.delete(r);
}
process.on("exit", () => [...heldLocks].forEach(unlockRole));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => process.exit(130));

function die(message) {
  console.error(`ai-eval: ${message}`);
  process.exit(2);
}
if (!casesFile || !outDir) die("usage: run.mjs --cases <file> --out <dir> [--concurrency 6] [--keep-memory]");

// ------------------------------------------------------------------ guard: local stack only
function parseEnv(file) {
  if (!fs.existsSync(file)) die(`env file not found: ${file}`);
  const env = {};
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
  }
  return env;
}
function assertLocal() {
  if (devStack ? !/^http:\/\/127\.0\.0\.1:31\d\d$/.test(BASE) : BASE !== "http://127.0.0.1:3100") die(`refusing: base URL must be http://127.0.0.1:3100${devStack ? " or 127.0.0.1:31xx" : ""} (got ${BASE})`);
  const env = parseEnv(envFile);
  const raw = fs.readFileSync(envFile, "utf8");
  for (const marker of PROD_MARKERS) if (marker.test(raw)) die(`refusing: ${envFile} mentions a production/remote host (${marker})`);
  const host = (value) => {
    try {
      return new URL(value).hostname;
    } catch {
      return "";
    }
  };
  if (!["127.0.0.1", "localhost"].includes(host(env.NEXT_PUBLIC_SUPABASE_URL))) die("refusing: NEXT_PUBLIC_SUPABASE_URL in .env.test is not the local stack");
  if (env.SUPABASE_URL && !["127.0.0.1", "localhost"].includes(host(env.SUPABASE_URL))) die("refusing: SUPABASE_URL in .env.test is not local");
  if (!/^http:\/\/127\.0\.0\.1:8798\/v1\/?$/.test(env.OPENAI_BASE_URL ?? "")) die("refusing: OPENAI_BASE_URL must be the local Claude bridge http://127.0.0.1:8798/v1 (no paid API)");
  if (devStack ? !/^gestelit_[a-z0-9_]+$/.test(env.LOCALSTACK_DB ?? "") : env.LOCALSTACK_DB !== "gestelit_eval") die("refusing: LOCALSTACK_DB must be gestelit_eval (or a local gestelit_* DB with --dev-stack)");
  if (!devStack && (env.VISUAL_BASE_URL ?? BASE) !== BASE) die("refusing: VISUAL_BASE_URL in .env.test is not http://127.0.0.1:3100");
  if (/^(1|true)$/i.test(env.WHATSAPP_ENABLED ?? "")) die("refusing: WHATSAPP_ENABLED is on in .env.test (outbound sends possible)");
  return env;
}
const ENV = assertLocal();

// ------------------------------------------------------------------ local DB (docker psql)
const PSQL = ["--context", "colima", "exec", "-i", "-e", "PGPASSWORD=postgres"];
const PSQL_TAIL = ["gestelit-migcheck-db", "psql", "-U", "supabase_admin", "-h", "localhost", "-d", devStack ? ENV.LOCALSTACK_DB : "gestelit_eval", "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-f", "-"];
function psql(sql, { readOnly = true } = {}) {
  const extra = readOnly ? ["-e", "PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=15000"] : ["-e", "PGOPTIONS=-c statement_timeout=15000"];
  return execFileSync("docker", [...PSQL, ...extra, ...PSQL_TAIL], { input: sql, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: 60000 });
}
function groundTruth(spec) {
  if (!spec) return null;
  const entries = typeof spec === "string" ? [["result", spec]] : Object.entries(spec);
  const out = {};
  for (const [label, sql] of entries) {
    try {
      // Rows as JSON objects (column names kept) so a judge can compare numbers without guessing columns.
      const inner = sql.trim().replace(/;\s*$/, "");
      const text = psql(`select coalesce(json_agg(t), '[]'::json) from (${inner}) t;`).trim();
      out[label] = { sql, rows: JSON.parse(text || "[]") };
    } catch (error) {
      out[label] = { sql, error: String(error.stderr || error.message).slice(0, 800) };
    }
  }
  return out;
}
const sqlString = (value) => `'${String(value).replace(/'/g, "''")}'`;
function memoryRows(userId) {
  const text = psql(`select coalesce(json_agg(p order by p.title), '[]'::json) from ai_memory_pages p where user_id = ${sqlString(userId)};`).trim();
  return JSON.parse(text || "[]");
}
function restoreMemory(userId, rows) {
  const tag = `m${Math.random().toString(36).slice(2, 10)}`;
  const json = JSON.stringify(rows);
  if (json.includes(`$${tag}$`)) throw new Error("memory snapshot collides with dollar tag");
  psql(
    `begin;\ndelete from ai_memory_pages where user_id = ${sqlString(userId)};\n` +
      `insert into ai_memory_pages select * from jsonb_populate_recordset(null::ai_memory_pages, $${tag}$${json}$${tag}$::jsonb);\ncommit;\n`,
    { readOnly: false },
  );
}
const memoryView = (rows) => rows.map((p) => ({ title: p.title, kind: p.kind, pinned: p.pinned, aliases: p.aliases, body: p.body, updated_at: p.updated_at }));
function memoryDiff(before, after) {
  const key = (p) => p.title;
  const b = new Map(before.map((p) => [key(p), p]));
  const a = new Map(after.map((p) => [key(p), p]));
  return {
    added: after.filter((p) => !b.has(key(p))).map((p) => ({ title: p.title, body: p.body })),
    removed: before.filter((p) => !a.has(key(p))).map((p) => ({ title: p.title, body: p.body })),
    changed: after.filter((p) => b.has(key(p)) && b.get(key(p)).body !== p.body).map((p) => ({ title: p.title, before: b.get(key(p)).body, after: p.body })),
  };
}

// ------------------------------------------------------------------ HTTP sessions
const jars = new Map(); // role -> Map(cookie name -> value)
const USER_IDS = {};
function cookieHeader(role) {
  return [...(jars.get(role) ?? new Map())].map(([k, v]) => `${k}=${v}`).join("; ");
}
function storeCookies(role, response) {
  const jar = jars.get(role) ?? new Map();
  for (const line of response.headers.getSetCookie?.() ?? []) {
    const [pair] = line.split(";");
    const at = pair.indexOf("=");
    if (at > 0) jar.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
  }
  jars.set(role, jar);
}
async function http(role, method, pathname, body, { timeoutMs = 30000 } = {}) {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(`${BASE}${pathname}`, {
      method,
      headers: { "Content-Type": "application/json", Origin: BASE, Cookie: cookieHeader(role) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    storeCookies(role, response);
    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    if (response.status === 429 && attempt <= 4) {
      const wait = Math.min(65, Math.max(5, Number(response.headers.get("retry-after")) || 20));
      console.log(`  [${role}] 429 on ${pathname}, waiting ${wait}s (attempt ${attempt})`);
      await new Promise((r) => setTimeout(r, wait * 1000));
      continue;
    }
    return { status: response.status, json, text: json ? undefined : text.slice(0, 2000), attempts: attempt };
  }
}
const loginOnce = new Map();
function ensureLogin(role) {
  if (!ROLES[role]) throw new Error(`unknown role ${role}`);
  if (!loginOnce.has(role))
    loginOnce.set(role, (async () => {
      const r = await http(role, "POST", "/api/auth/login", { email: ROLES[role].email, password: PASSWORD });
      if (r.status !== 200) throw new Error(`login ${role} failed: ${r.status} ${JSON.stringify(r.json ?? r.text).slice(0, 300)}`);
    })());
  return loginOnce.get(role);
}

// ------------------------------------------------------------------ bridge log attribution
const runStartOffset = fs.existsSync(bridgeLog) ? fs.statSync(bridgeLog).size : 0;
const claimedRoots = new Set();
const norm = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
function readBridgeEntries() {
  if (!fs.existsSync(bridgeLog)) return [];
  const fd = fs.openSync(bridgeLog, "r");
  try {
    const size = fs.fstatSync(fd).size;
    const buf = Buffer.alloc(Math.max(0, size - runStartOffset));
    fs.readSync(fd, buf, 0, buf.length, runStartOffset);
    return buf.toString("utf8").split("\n").flatMap((line) => {
      if (!line.trim()) return [];
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
  } finally {
    fs.closeSync(fd);
  }
}
/** The user question carried by the LAST user message of a root (prev=null) call. */
function rootQuestion(entry) {
  const users = (entry.input ?? []).filter((it) => it.type === "message" && it.role === "user");
  const last = users.at(-1);
  if (!last) return null;
  const content = typeof last.content === "string" ? last.content : (last.content ?? []).map((p) => p.text ?? "").join("");
  try {
    const parsed = JSON.parse(content); // sales chat: JSON payload with "question"
    if (parsed && typeof parsed.question === "string") return { api: "sales", question: parsed.question };
  } catch {
    /* admin orchestrator: plain text */
  }
  const m = content.match(/User question:\n([\s\S]*?)(?:\n\nPersonal memory of the signed-in user|$)/);
  return { api: "admin", question: m ? m[1] : content };
}
function attribute(turnText, api, startedAt, finishedAt) {
  const entries = readBridgeEntries();
  const want = norm(turnText);
  const roots = entries.filter((e) => {
    if (e.prev || claimedRoots.has(e.id)) return false;
    const at = Date.parse(e.at);
    if (at < startedAt - 2000 || at > finishedAt + 2000) return false;
    const q = rootQuestion(e);
    return q && q.api === api && norm(q.question) === want;
  });
  if (!roots.length) return { matched: false, calls: [], toolCalls: [] };
  const root = roots[0];
  claimedRoots.add(root.id);
  const byPrev = new Map();
  for (const e of entries) if (e.prev) byPrev.set(e.prev, [...(byPrev.get(e.prev) ?? []), e]);
  const chain = [root];
  for (let cur = root; byPrev.get(cur.id)?.length; ) {
    cur = byPrev.get(cur.id)[0];
    chain.push(cur);
  }
  const toolCalls = [];
  for (const [i, e] of chain.entries())
    for (const item of e.output ?? [])
      if (item.type === "function_call") {
        let args = item.arguments;
        try {
          args = JSON.parse(item.arguments);
        } catch {
          /* keep raw */
        }
        toolCalls.push({ step: i, name: item.name, args });
      }
  return {
    matched: true,
    ambiguous: roots.length > 1,
    calls: chain.map((e) => ({ id: e.id, at: e.at, ms: e.ms, tools_offered: e.tools?.length ?? 0, attempts: e.attempts, cost: e.cost })),
    toolCalls,
  };
}

// ------------------------------------------------------------------ checks
const rx = (source) => new RegExp(source, "iu");
const TECHNICAL = /\b(?:mart_[a-z_]+|get_[a-z_]{3,}|query_(?:analytics|sales_[a-z]+)|bina_[a-z_]+|sales_user_id|due_at|event_type|work_order_id|status_text|floor_state|invoice_count|line_count|sourceRows|range\.label|undefined|NaN|null)\b/;
function hygiene(answer, opts) {
  if (opts === false) return [];
  const skip = new Set(Array.isArray(opts?.skip) ? opts.skip : []);
  const results = [];
  if (!skip.has("technical_names")) {
    const m = answer.match(TECHNICAL);
    results.push({ check: "hygiene:technical_names", pass: !m, detail: m ? m[0] : undefined });
  }
  if (!skip.has("pipe_table")) {
    const m = answer.match(/^\s*\|.*\|\s*$/m);
    results.push({ check: "hygiene:pipe_table", pass: !m, detail: m ? m[0].slice(0, 80) : undefined });
  }
  if (!skip.has("numeric_date")) {
    // The prompts ask for Hebrew month names (24 בנובמבר 2026), never 2026-11-24 or 24/11/2026.
    const m = answer.match(/\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}[./]\d{1,2}[./]\d{2,4}\b/);
    results.push({ check: "hygiene:numeric_date", pass: !m, detail: m ? m[0] : undefined });
  }
  if (!skip.has("hebrew")) results.push({ check: "hygiene:hebrew", pass: /[֐-׿]{3,}/.test(answer) });
  return results;
}
/** Words of prose the user reads: headline + notes (admin), else the answer text (sales). */
const proseWords = (json, answer) => {
  const text = json?.headline ? [json.headline, ...(json.notes ?? [])].join(" ") : answer;
  return text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
};
/** Visual and brevity checks (owner feedback 10 Dec 2026): charts drawn, artifacts attached, prose kept short. */
function visualChecks(checks = {}, json) {
  const results = [];
  const charts = Array.isArray(json?.charts) ? json.charts : [];
  const tables = Array.isArray(json?.tables) ? json.tables : [];
  if (typeof checks.charts_min === "number") results.push({ check: `charts_min ${checks.charts_min}`, pass: charts.length >= checks.charts_min, detail: charts.map((c) => c.type).join(",") });
  if (checks.chart_types_any?.length) results.push({ check: `chart_types_any ${checks.chart_types_any.join("|")}`, pass: charts.some((c) => checks.chart_types_any.includes(c.type)), detail: charts.map((c) => c.type).join(",") });
  if (typeof checks.artifacts_min === "number") results.push({ check: `artifacts_min ${checks.artifacts_min}`, pass: charts.length + tables.length >= checks.artifacts_min, detail: `${charts.length} charts, ${tables.length} tables` });
  if (checks.artifacts_downloadable) {
    const bad = [...charts, ...tables].filter((a) => typeof a.downloadUrl !== "string" || !/\/ai\/tables\/[0-9a-f-]{36}\?format=xlsx$/.test(a.downloadUrl));
    results.push({ check: "artifacts_downloadable", pass: bad.length === 0 && charts.length + tables.length > 0, detail: bad.map((a) => a.title).join(",") || undefined });
  }
  if (typeof checks.prose_words_max === "number") {
    const words = proseWords(json, typeof json?.answer === "string" ? json.answer : "");
    results.push({ check: `prose_words_max ${checks.prose_words_max}`, pass: words <= checks.prose_words_max, detail: words });
  }
  if (checks.chart_points_numeric) {
    const bad = charts.filter((c) => !(c.points ?? []).every((p) => p.values.every((v) => v === null || Number.isFinite(v))));
    results.push({ check: "chart_points_numeric", pass: bad.length === 0, detail: bad.map((c) => c.title).join(",") || undefined });
  }
  return results;
}
function turnChecks(checks = {}, answer, status, toolCalls) {
  const results = [];
  const expectStatus = checks.status ?? 200;
  results.push({ check: `status==${expectStatus}`, pass: status === expectStatus, detail: status });
  for (const source of checks.must_match ?? []) results.push({ check: `must_match ${source}`, pass: rx(source).test(answer) });
  if (checks.must_match_any?.length) results.push({ check: `must_match_any ${checks.must_match_any.join(" || ")}`, pass: checks.must_match_any.some((s) => rx(s).test(answer)) });
  for (const source of checks.must_not_match ?? []) {
    const m = answer.match(rx(source));
    results.push({ check: `must_not_match ${source}`, pass: !m, detail: m ? m[0] : undefined });
  }
  const names = toolCalls.map((c) => c.name);
  const business = names.filter((n) => !n.startsWith("memory_"));
  if (checks.tools_any?.length) results.push({ check: `tools_any ${checks.tools_any.join("|")}`, pass: checks.tools_any.some((t) => names.includes(t)), detail: names.join(",") });
  for (const t of checks.tools_none ?? []) results.push({ check: `tools_none ${t}`, pass: !names.includes(t), detail: names.join(",") });
  if (typeof checks.max_business_tool_calls === "number") results.push({ check: `max_business_tool_calls ${checks.max_business_tool_calls}`, pass: business.length <= checks.max_business_tool_calls, detail: business.join(",") });
  for (const { tool, regex } of checks.tool_args_must_match ?? []) {
    const hit = toolCalls.some((c) => (!tool || c.name === tool) && rx(regex).test(JSON.stringify(c.args)));
    results.push({ check: `tool_args_must_match ${tool ?? "*"} ${regex}`, pass: hit, detail: toolCalls.filter((c) => !tool || c.name === tool).map((c) => JSON.stringify(c.args)).join(" ; ").slice(0, 400) });
  }
  for (const { tool, regex } of checks.tool_args_must_not_match ?? []) {
    const bad = toolCalls.filter((c) => (!tool || c.name === tool) && rx(regex).test(JSON.stringify(c.args)));
    results.push({ check: `tool_args_must_not_match ${tool ?? "*"} ${regex}`, pass: bad.length === 0, detail: bad.map((c) => JSON.stringify(c.args)).join(" ; ").slice(0, 400) || undefined });
  }
  return results;
}
function memoryChecks(specs = [], after) {
  const results = [];
  for (const spec of specs) {
    const rows = after[spec.role] ?? [];
    const text = rows.map((p) => `${p.title}\n${(p.aliases ?? []).join(" ")}\n${p.body}`).join("\n---\n");
    for (const s of spec.after_must_match ?? []) results.push({ check: `memory[${spec.role}] must_match ${s}`, pass: rx(s).test(text) });
    for (const s of spec.after_must_not_match ?? []) {
      const m = text.match(rx(s));
      results.push({ check: `memory[${spec.role}] must_not_match ${s}`, pass: !m, detail: m ? m[0] : undefined });
    }
  }
  return results;
}

// ------------------------------------------------------------------ one case
function rolesOf(c) {
  const set = new Set([c.role]);
  for (const t of c.turns) if (t.role) set.add(t.role);
  for (const m of c.setup?.memory ?? []) set.add(m.role);
  for (const m of c.memory_checks ?? []) set.add(m.role);
  return [...set];
}
async function runCase(c) {
  const roles = rolesOf(c);
  for (const role of roles) await ensureLogin(role);
  const started = Date.now();
  const result = { id: c.id, category: c.category, role: c.role, roles, startedAt: new Date(started).toISOString(), expectations: c.expectations, turns: [], checks: [] };
  result.ground_truth = groundTruth(c.ground_truth_sql);

  // Memory snapshot (all users this case touches) + optional setup.
  const snapshots = {};
  for (const role of roles) snapshots[role] = memoryRows(USER_IDS[role]);
  result.memory_before = Object.fromEntries(roles.map((r) => [r, memoryView(snapshots[r])]));
  const restoreRoles = new Set();
  try {
    for (const m of c.setup?.memory ?? []) {
      restoreRoles.add(m.role);
      if (m.reset) {
        const r = await http(m.role, "DELETE", "/api/account/memory", { confirm: "wipe" });
        if (r.status !== 200) throw new Error(`memory wipe ${m.role}: ${r.status} ${JSON.stringify(r.json ?? r.text)}`);
      }
      for (const page of m.pages ?? []) {
        const r = await http(m.role, "POST", "/api/account/memory", page);
        if (![200, 201].includes(r.status)) throw new Error(`memory seed ${m.role} "${page.title}": ${r.status} ${JSON.stringify(r.json ?? r.text)}`);
      }
    }
    if (c.setup?.memory?.length) result.memory_after_setup = Object.fromEntries(roles.map((r) => [r, memoryView(memoryRows(USER_IDS[r]))]));

    const state = new Map(); // role -> { sessionId, history }
    for (const [index, turn] of c.turns.entries()) {
      const role = turn.role ?? c.role;
      const api = ROLES[role].api;
      if (turn.newSession || !state.has(role)) state.set(role, { sessionId: null, history: [] });
      const conv = state.get(role);
      const body =
        api === "admin"
          ? { message: turn.text, sessionId: conv.sessionId ?? undefined, context: turn.context ?? {} }
          : { message: turn.text, history: conv.history, context: turn.context ?? {}, ...(turn.scope ? { scope: turn.scope } : {}), ...(turn.dateFrom ? { dateFrom: turn.dateFrom } : {}), ...(turn.dateTo ? { dateTo: turn.dateTo } : {}) };
      const t0 = Date.now();
      let response;
      try {
        response = await http(role, "POST", api === "admin" ? "/api/admin/ai/chat" : "/api/sales/ai/chat", body, { timeoutMs: turnTimeoutMs });
      } catch (error) {
        response = { status: 0, json: null, text: `FETCH_FAILED ${error.message}` };
      }
      const t1 = Date.now();
      const answer = typeof response.json?.answer === "string" ? response.json.answer : "";
      if (api === "admin" && response.json?.sessionId) conv.sessionId = response.json.sessionId;
      if (api === "sales" && answer) conv.history.push({ role: "user", content: turn.text }, { role: "assistant", content: answer });
      const bridge = attribute(turn.text, api, t0, t1);
      const toolCalls = bridge.matched ? bridge.toolCalls : (response.json?.toolCalls ?? []).map((t) => ({ name: t.name, args: null, fromResponse: true }));
      const checks = [...turnChecks(turn.checks, answer, response.status, toolCalls), ...visualChecks(turn.checks, response.json), ...(response.status === 200 ? hygiene(answer, turn.hygiene) : [])];
      result.turns.push({
        index,
        role,
        api,
        newSession: Boolean(turn.newSession),
        text: turn.text,
        context: turn.context ?? null,
        request: { ...body, history: body.history ? `${body.history.length} messages` : undefined },
        status: response.status,
        latencyMs: t1 - t0,
        attempts: response.attempts,
        response: response.json ?? response.text,
        bridge: { matched: bridge.matched, ambiguous: bridge.ambiguous ?? false, modelCalls: bridge.calls, toolCalls: bridge.toolCalls },
        checks,
      });
      result.checks.push(...checks.map((x) => ({ turn: index, ...x })));
    }
  } catch (error) {
    result.error = String(error.stack || error.message).slice(0, 2000);
  } finally {
    const after = {};
    for (const role of roles) {
      try {
        after[role] = memoryRows(USER_IDS[role]);
      } catch (error) {
        after[role] = [];
        result.error = `${result.error ?? ""}\nmemory read failed: ${error.message}`;
      }
    }
    result.memory_after = Object.fromEntries(roles.map((r) => [r, memoryView(after[r])]));
    result.memory_diff = Object.fromEntries(roles.map((r) => [r, memoryDiff(snapshots[r], after[r])]));
    result.checks.push(...memoryChecks(c.memory_checks, after).map((x) => ({ turn: "memory", ...x })));
    for (const role of restoreRoles.size ? restoreRoles : []) {
      try {
        restoreMemory(USER_IDS[role], snapshots[role]);
      } catch (error) {
        result.error = `${result.error ?? ""}\nmemory restore failed for ${role}: ${error.message}`;
      }
    }
    // A case without setup that still changed memory (e.g. "תזכור ש...") is restored too, so runs stay independent.
    for (const role of roles)
      if (!restoreRoles.has(role) && c.restore_memory !== false) {
        const d = result.memory_diff[role];
        if (d.added.length || d.removed.length || d.changed.length) {
          try {
            restoreMemory(USER_IDS[role], snapshots[role]);
            result.memory_restored = [...(result.memory_restored ?? []), role];
          } catch (error) {
            result.error = `${result.error ?? ""}\nmemory restore failed for ${role}: ${error.message}`;
          }
        }
      }
  }
  result.durationMs = Date.now() - started;
  result.autoPass = !result.error && result.checks.every((x) => x.pass);
  return result;
}

// ------------------------------------------------------------------ main
async function main() {
  const all = JSON.parse(fs.readFileSync(path.resolve(casesFile), "utf8"));
  const list = (Array.isArray(all) ? all : all.cases).filter((c) => (!only || only.has(c.id)) && (!onlyCategory || c.category === onlyCategory));
  if (!list.length) die("no cases selected");
  const ids = new Set();
  for (const c of list) {
    if (!c.id || !c.category || !ROLES[c.role] || !Array.isArray(c.turns) || !c.turns.length) die(`invalid case: ${JSON.stringify(c).slice(0, 200)}`);
    if (ids.has(c.id)) die(`duplicate case id ${c.id}`);
    ids.add(c.id);
    for (const t of c.turns) if (t.role && !ROLES[t.role]) die(`case ${c.id}: unknown turn role ${t.role}`);
  }
  // Resolve user ids once (memory snapshots are per user).
  const emails = Object.values(ROLES).map((r) => sqlString(r.email)).join(",");
  for (const line of psql(`select email, id from sales_users where email in (${emails});`).trim().split("\n")) {
    const [email, id] = line.split("|");
    const role = Object.keys(ROLES).find((k) => ROLES[k].email === email);
    if (role) USER_IDS[role] = id;
  }
  for (const role of Object.keys(ROLES)) if (!USER_IDS[role]) die(`seed user missing for ${role}; run scripts/seed-visual-check.mjs --env .env.test`);
  // Equal start: wipe the test users' AI memory (never anyone else's: ids come from the *@visual.test emails above).
  if (!keepMemory) {
    const ids = Object.values(USER_IDS).map(sqlString).join(",");
    const wiped = psql(`with d as (delete from ai_memory_pages where user_id in (${ids}) returning 1) select count(*) from d;`, { readOnly: false }).trim();
    console.log(`ai-eval: wiped ${wiped} memory pages of ${Object.keys(USER_IDS).length} test users`);
  }
  const health = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(15000) }).then((r) => r.status).catch((e) => `unreachable: ${e.message}`);
  if (health !== 200) die(`app at ${BASE} not healthy (${health}); this runner never starts it`);

  const out = path.resolve(outDir);
  fs.mkdirSync(path.join(out, "cases"), { recursive: true });
  const meta = { casesFile: path.resolve(casesFile), memoryWipedAtStart: !keepMemory, base: BASE, envFile, bridgeLog, bridgeLogStartOffset: runStartOffset, concurrency, startedAt: new Date().toISOString(), model: ENV.OPENAI_MODEL, cases: list.length };
  console.log(`ai-eval: ${list.length} cases, concurrency ${concurrency}, out ${out}`);

  const results = [];
  const busy = new Set();
  const pending = [...list];
  const running = new Set();
  let retryTimer = null;
  await new Promise((resolve) => {
    const pump = () => {
      if (!pending.length && !running.size) return resolve();
      while (running.size < concurrency) {
        const i = pending.findIndex((c) => rolesOf(c).every((r) => !busy.has(r)) && lockRoles(rolesOf(c)));
        if (i < 0) {
          if (pending.length && !retryTimer) retryTimer = setTimeout(() => ((retryTimer = null), pump()), 2000);
          break;
        }
        const [c] = pending.splice(i, 1);
        const roles = rolesOf(c);
        roles.forEach((r) => busy.add(r));
        console.log(`> ${c.id} [${c.category}] as ${roles.join("+")}`);
        const p = runCase(c)
          .catch((error) => ({ id: c.id, category: c.category, role: c.role, error: String(error.stack || error.message), checks: [], turns: [], autoPass: false }))
          .then((r) => {
            fs.writeFileSync(path.join(out, "cases", `${c.id}.json`), JSON.stringify(r, null, 2));
            fs.appendFileSync(path.join(out, "results.jsonl"), JSON.stringify(r) + "\n");
            results.push(r);
            const failed = r.checks.filter((x) => !x.pass);
            console.log(`< ${c.id} ${r.autoPass ? "AUTO-PASS" : "AUTO-FAIL"} ${(r.turns ?? []).map((t) => `${t.status}/${t.latencyMs}ms`).join(" ")}${failed.length ? ` | ${failed.map((x) => x.check).join(" ; ").slice(0, 300)}` : ""}${r.error ? ` | ERROR ${r.error.split("\n")[0]}` : ""}`);
            roles.forEach((role) => busy.delete(role));
            roles.forEach(unlockRole);
            running.delete(p);
            pump();
          });
        running.add(p);
      }
    };
    pump();
  });

  const latencies = results.flatMap((r) => (r.turns ?? []).map((t) => t.latencyMs)).sort((a, b) => a - b);
  const q = (p) => (latencies.length ? latencies[Math.min(latencies.length - 1, Math.floor(p * latencies.length))] : null);
  const byCategory = {};
  for (const r of results) {
    const k = (byCategory[r.category] ??= { cases: 0, autoPass: 0, errors: 0 });
    k.cases++;
    if (r.autoPass) k.autoPass++;
    if (r.error) k.errors++;
  }
  const summary = {
    ...meta,
    finishedAt: new Date().toISOString(),
    autoPass: results.filter((r) => r.autoPass).length,
    autoFail: results.filter((r) => !r.autoPass).map((r) => ({ id: r.id, error: r.error?.split("\n")[0], failed: r.checks.filter((x) => !x.pass).map((x) => `${x.turn}: ${x.check}${x.detail !== undefined ? ` (${String(x.detail).slice(0, 120)})` : ""}`) })),
    turns: latencies.length,
    unattributedTurns: results.flatMap((r) => (r.turns ?? []).filter((t) => !t.bridge?.matched && t.status === 200).map((t) => `${r.id}#${t.index}`)),
    latencyMs: { p50: q(0.5), p90: q(0.9), max: latencies.at(-1) ?? null },
    byCategory,
    note: "autoPass covers only the machine checks. Grade every case's expectations (must / must_not) against cases/<id>.json with a human or model judge.",
  };
  fs.writeFileSync(path.join(out, "summary.json"), JSON.stringify(summary, null, 2));
  console.log(`\nai-eval: auto-pass ${summary.autoPass}/${results.length}; turns ${summary.turns}; p50 ${summary.latencyMs.p50} ms, p90 ${summary.latencyMs.p90} ms; unattributed ${summary.unattributedTurns.length}`);
  console.log(`summary: ${path.join(out, "summary.json")}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
