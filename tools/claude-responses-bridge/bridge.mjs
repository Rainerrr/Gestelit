#!/usr/bin/env node
// LOCAL TEST ONLY. Serves the subset of the OpenAI Responses API that Gestelit uses
// (POST /v1/responses: instructions, input, tools/tool_choice, previous_response_id,
// text.format json_schema) from the Claude CLI (`claude -p`), so the app's real AI code
// paths run without any OpenAI key. Binds 127.0.0.1, requires `Authorization: Bearer $BRIDGE_TOKEN`.
// Claude gets NO tools of its own: it only decides which of the APP's function tools to call;
// the app executes them against the local database, exactly as with OpenAI.
//
//   BRIDGE_TOKEN=... node bridge.mjs --port 8790 [--model sonnet] [--log /path/calls.jsonl]
// App env: OPENAI_BASE_URL=http://127.0.0.1:8790/v1  OPENAI_API_KEY=$BRIDGE_TOKEN  OPENAI_MODEL=gpt-6-luna
import http from "node:http";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const PORT = Number(arg("--port", "8790"));
const MODEL = arg("--model", process.env.BRIDGE_MODEL || "sonnet");
const LOG = arg("--log", null);
const TOKEN = process.env.BRIDGE_TOKEN || "";
const MAX_CONCURRENCY = Number(process.env.BRIDGE_CONCURRENCY || 4);
if (TOKEN.length < 16) { console.error("BRIDGE_TOKEN (16+ chars) required"); process.exit(2); }

const store = new Map(); // response id -> { instructions, items: [...conversation items incl. this output] }
let active = 0; const queue = [];
const acquire = () => new Promise((r) => (active < MAX_CONCURRENCY ? (active++, r()) : queue.push(r)));
const release = () => { const n = queue.shift(); n ? n() : active--; };

function inputItems(input) {
  if (input == null) return [];
  if (typeof input === "string") return [{ type: "message", role: "user", content: input }];
  return input.map((it) => (it.type ? it : { type: "message", ...it }));
}
function textOf(content) {
  if (typeof content === "string") return content;
  return (content || []).map((p) => p.text ?? p.input_text ?? p.output_text ?? "").join("");
}
function render(items) {
  return items.map((it) => {
    if (it.type === "message") return `[${(it.role || "user").toUpperCase()}]\n${textOf(it.content)}`;
    if (it.type === "function_call") return `[ASSISTANT CALLED TOOL] ${it.name}(${it.arguments}) call_id=${it.call_id}`;
    if (it.type === "function_call_output") return `[TOOL RESULT call_id=${it.call_id}]\n${typeof it.output === "string" ? it.output : JSON.stringify(it.output)}`;
    return `[${it.type}] ${JSON.stringify(it).slice(0, 2000)}`;
  }).join("\n\n");
}

const DECISION_SCHEMA = {
  type: "object",
  properties: {
    kind: { type: "string", enum: ["tool_calls", "message"] },
    calls: { type: "array", items: { type: "object", properties: { name: { type: "string" }, arguments_json: { type: "string" } }, required: ["name", "arguments_json"] } },
    text: { type: "string", description: "final assistant message; when an output JSON schema is given this MUST be a JSON document matching it" },
  },
  required: ["kind"],
};

function buildPrompt(body, items, allowTools) {
  const tools = (body.tools || []).filter((t) => t.type === "function");
  const fmt = body.text?.format;
  const parts = [];
  parts.push("You are standing in for the application's language model. Follow the APPLICATION INSTRUCTIONS exactly as if they were your system prompt.");
  parts.push(`APPLICATION INSTRUCTIONS:\n${body.instructions || "(none)"}`);
  if (allowTools && tools.length) {
    parts.push("AVAILABLE FUNCTION TOOLS (the application runs them and returns results; you never see data unless you call them):\n" +
      tools.map((t) => `- ${t.name}: ${t.description || ""}\n  parameters JSON schema: ${JSON.stringify(t.parameters || {})}`).join("\n"));
    parts.push('To call tools answer {"kind":"tool_calls","calls":[{"name":"...","arguments_json":"{...}"}]} (arguments_json is a JSON string matching the tool schema). You may call several independent tools at once. When you have what you need, answer {"kind":"message","text":"..."}.');
  } else {
    parts.push('Tools are not available for this step. Answer {"kind":"message","text":"..."}.');
  }
  if (fmt?.type === "json_schema") parts.push(`The final message text MUST be a single JSON document (no markdown fence) that validates against this schema named "${fmt.name}":\n${JSON.stringify(fmt.schema)}`);
  parts.push(`CONVERSATION SO FAR (oldest first):\n${render(items)}`);
  parts.push("Now produce your next step.");
  return parts.join("\n\n");
}

function runClaude(prompt) {
  return new Promise((resolve, reject) => {
    const p = spawn("claude", ["-p", "--model", MODEL, "--output-format", "json", "--json-schema", JSON.stringify(DECISION_SCHEMA),
      "--tools", "", "--strict-mcp-config", "--setting-sources", "", "--no-session-persistence",
      "--system-prompt", "You are a JSON-only model stand-in for an application under test. Never use any tool of your own."],
      { stdio: ["pipe", "pipe", "pipe"], cwd: "/tmp" });
    let out = "", err = "";
    const timer = setTimeout(() => { p.kill("SIGKILL"); reject(new Error("claude timeout")); }, 240000);
    p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => {
      clearTimeout(timer);
      try { const d = JSON.parse(out); if (d.is_error || !d.structured_output) throw new Error(d.result || "no structured output"); resolve(d); }
      catch (e) { reject(new Error(`claude failed (${code}): ${String(e.message).slice(0, 300)} ${err.slice(0, 300)}`)); }
    });
    p.stdin.end(prompt);
  });
}

function validJsonFor(text, fmt) {
  if (fmt?.type !== "json_schema") return true;
  try { const v = JSON.parse(text); const req = fmt.schema?.required || []; return v && typeof v === "object" && req.every((k) => k in v); } catch { return false; }
}

async function handle(body) {
  const prev = body.previous_response_id ? store.get(body.previous_response_id) : null;
  if (body.previous_response_id && !prev) { const e = new Error(`Previous response ${body.previous_response_id} not found`); e.status = 400; throw e; }
  const items = [...(prev?.items || []), ...inputItems(body.input)];
  const allowTools = (body.tools || []).length > 0 && body.tool_choice !== "none";
  const fmt = body.text?.format;
  let decision, meta, attempt = 0, prompt = buildPrompt(body, items, allowTools);
  while (true) {
    attempt++;
    meta = await runClaude(prompt);
    decision = meta.structured_output;
    const toolNames = new Set((body.tools || []).map((t) => t.name));
    const callsOk = decision.kind !== "tool_calls" || (allowTools && (decision.calls || []).length && decision.calls.every((c) => toolNames.has(c.name) && (() => { try { JSON.parse(c.arguments_json); return true; } catch { return false; } })()));
    const msgOk = decision.kind !== "message" || validJsonFor(decision.text ?? "", fmt);
    if ((callsOk && msgOk) || attempt >= 3) break;
    prompt += `\n\nYOUR PREVIOUS ANSWER WAS INVALID (${!callsOk ? "unknown tool, tools not allowed, or arguments_json not valid JSON" : "final text is not valid JSON for the required schema"}). Answer again correctly.`;
  }
  const id = `resp_${randomUUID().replace(/-/g, "")}`;
  let output;
  if (decision.kind === "tool_calls" && allowTools) {
    output = decision.calls.map((c) => ({ type: "function_call", id: `fc_${randomUUID().slice(0, 12)}`, call_id: `call_${randomUUID().slice(0, 12)}`, name: c.name, arguments: c.arguments_json, status: "completed" }));
  } else {
    output = [{ type: "message", id: `msg_${randomUUID().slice(0, 12)}`, role: "assistant", status: "completed", content: [{ type: "output_text", text: decision.text ?? "", annotations: [] }] }];
  }
  store.set(id, { items: [...items, ...output] });
  const u = meta.usage || {};
  const inTok = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
  const resp = { id, object: "response", created_at: Math.floor(Date.now() / 1000), status: "completed", model: body.model, output,
    output_text: output.filter((o) => o.type === "message").map((o) => o.content[0].text).join(""),
    usage: { input_tokens: inTok, output_tokens: u.output_tokens || 0, total_tokens: inTok + (u.output_tokens || 0) },
    incomplete_details: null, error: null };
  if (LOG) fs.appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), id, prev: body.previous_response_id || null, tools: (body.tools || []).map((t) => t.name), tool_choice: body.tool_choice ?? null, input: inputItems(body.input), output, attempts: attempt, ms: meta.duration_ms, cost: meta.total_cost_usd }) + "\n");
  return resp;
}

http.createServer((req, res) => {
  const send = (code, obj) => { const raw = JSON.stringify(obj); res.writeHead(code, { "content-type": "application/json" }); res.end(raw); };
  if (req.method === "GET" && req.url === "/health") return send(200, { ok: true, model: MODEL, stored: store.size });
  if ((req.headers.authorization || "") !== `Bearer ${TOKEN}`) return send(401, { error: { message: "bad token" } });
  if (req.method !== "POST" || !req.url.startsWith("/v1/responses")) return send(404, { error: { message: "not supported by bridge" } });
  let raw = ""; req.on("data", (d) => (raw += d));
  req.on("end", async () => {
    let body; try { body = JSON.parse(raw); } catch { return send(400, { error: { message: "bad json" } }); }
    if (body.stream) return send(400, { error: { message: "streaming not supported by bridge" } });
    await acquire();
    try { send(200, await handle(body)); } catch (e) { send(e.status || 500, { error: { message: String(e.message) } }); } finally { release(); }
  });
}).listen(PORT, "127.0.0.1", () => console.log(`claude-responses-bridge on 127.0.0.1:${PORT} model=${MODEL}`));
