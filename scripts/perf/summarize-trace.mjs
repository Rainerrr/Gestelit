#!/usr/bin/env node
/**
 * Summarise a PERF_TRACE JSONL file (lib/perf/server-trace.ts) into one row per API request path:
 * Supabase calls, the sequential depth (longest chain of calls that waited for each other = round trips on the
 * critical path) and the calls behind it.
 *
 *   node scripts/perf/summarize-trace.mjs [.next/perf-trace.jsonl] [--since <epoch ms>] [--json]
 */
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const file = args.find((arg) => !arg.startsWith("--") && !/^\d+$/.test(arg)) ?? ".next/perf-trace.jsonl";
const sinceIndex = args.indexOf("--since");
const since = sinceIndex >= 0 ? Number(args[sinceIndex + 1]) : 0;
const asJson = args.includes("--json");

const rows = readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((row) => row.at >= since);

const byRequest = new Map();
for (const row of rows) {
  if (!row.req) continue;
  const list = byRequest.get(row.req) ?? [];
  list.push(row);
  byRequest.set(row.req, list);
}

/** Longest chain of calls where each starts after the previous ended (1 ms slack). */
function depth(calls) {
  const sorted = [...calls].sort((a, b) => a.start - b.start);
  const best = sorted.map(() => 1);
  for (let i = 0; i < sorted.length; i += 1)
    for (let j = 0; j < i; j += 1) if (sorted[j].end <= sorted[i].start + 1) best[i] = Math.max(best[i], best[j] + 1);
  return Math.max(0, ...best);
}

const requests = [...byRequest.values()].map((calls) => ({
  path: calls[0].path,
  calls: calls.length,
  depth: depth(calls),
  spanMs: Math.round(Math.max(...calls.map((c) => c.end)) - Math.min(...calls.map((c) => c.start))),
  names: [...new Set(calls.map((c) => c.call))].join(", "),
}));

const byPath = new Map();
for (const request of requests) {
  const list = byPath.get(request.path) ?? [];
  list.push(request);
  byPath.set(request.path, list);
}
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};
const table = [...byPath.entries()].map(([path, list]) => ({
  path,
  n: list.length,
  calls: median(list.map((r) => r.calls)),
  depth: median(list.map((r) => r.depth)),
  spanMs: median(list.map((r) => r.spanMs)),
  names: list[0].names,
})).sort((a, b) => b.depth - a.depth || b.calls - a.calls);

if (asJson) console.log(JSON.stringify(table, null, 2));
else {
  console.log("| request | n | supabase calls | sequential depth | supabase span ms |");
  console.log("|---|---|---|---|---|");
  for (const row of table) console.log(`| ${row.path} | ${row.n} | ${row.calls} | ${row.depth} | ${row.spanMs} |`);
}
