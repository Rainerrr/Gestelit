// Server only. BINA uses POST for queries. No generic document/URL passthrough.
import { setTimeout as wait } from "node:timers/promises";

const endpoint = "https://webfiles.binaw.com/post/PostJsonDocV2.aspx";
const fields = "customer_code,customer_name,customer_group,salesperson";
const clean = (v) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() || null : null);
const codeOK = (n) => Number.isSafeInteger(n) && n > 0 && n <= 2147483647;

export function fromCard(card) {
  const code = Number(card?.custId);
  const name = clean(card?.custName);
  if (
    !codeOK(code) ||
    !name ||
    !("custGroup" in card) ||
    !("custSalesMan" in card) ||
    [name, card.custGroup, card.custSalesMan].some(
      (x) => x != null && (typeof x !== "string" || /\?\?|\uFFFD/.test(x)),
    )
  ) {
    throw Error("invalid_card");
  }
  return {
    customer_code: code,
    customer_name: name,
    customer_group: clean(card.custGroup),
    salesperson: clean(card.custSalesMan),
  };
}

export function differences(old, current, at) {
  const before = new Map(old.map((row) => [row.customer_code, row]));
  const changes = [];
  for (const row of current.values()) {
    const prev = before.get(row.customer_code);
    if (
      prev &&
      prev.customer_name === row.customer_name &&
      prev.customer_group === row.customer_group &&
      prev.salesperson === row.salesperson
    )
      continue;
    // Only supply master-owned columns. Excel-only status, bookkeeping and open date stay intact.
    changes.push({ ...row, source_filename: "BINA API 2626", source_updated_at: at, imported_at: at });
  }
  return changes;
}

export function makeReader(token, request = fetch) {
  if (!token) throw Error("missing_token");
  return async function read(filter = {}) {
    const { custId, custSalesMan, custGroup } = filter;
    const query = {};
    if (custId != null) {
      if (!codeOK(custId)) throw Error("invalid_code");
      query.custId = custId;
    } else if (custSalesMan !== undefined) {
      query.custSalesMan = custSalesMan || " "; // BINA's blank owner partition
    } else if (custGroup !== undefined) {
      query.custGroup = custGroup || " ";
    }
    const response = await request(endpoint, {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(60000),
      headers: { "Content-Type": "application/json; charset=utf-8", Accept: "application/json" },
      body: JSON.stringify({ tokenId: token, docType: 2626, ...query }),
    });
    if (!response.ok) throw Error("source_http_" + response.status);
    const body = await response.text();
    if (!body.trim() && Object.keys(query).length) return [];
    let cards;
    try {
      cards = JSON.parse(body);
    } catch {
      throw Error("source_format");
    }
    if (!Array.isArray(cards)) throw Error("source_format");
    const rows = cards.map(fromCard);
    if (
      rows.some(
        (row) =>
          (custId && row.customer_code !== custId) ||
          (query.custSalesMan && row.salesperson !== clean(query.custSalesMan)) ||
          (query.custGroup && row.customer_group !== clean(query.custGroup)),
      )
    )
      throw Error("filter_mismatch");
    return rows;
  };
}

export function directory(env, request = fetch) {
  const base = env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) throw Error("missing_directory");
  async function db(path, rows) {
    const res = await request(base + "/rest/v1/" + path, {
      method: rows ? "POST" : "GET",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(20000),
      headers: {
        apikey: key,
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: rows ? JSON.stringify(rows) : undefined,
    });
    if (!res.ok) throw Error("directory_http_" + res.status);
    return rows ? undefined : res.json();
  }
  return {
    async load(full) {
      const rows = [];
      let after = 0;
      do {
        const page = await db(
          "bina_client_index?select=" +
            fields +
            "&customer_code=gt." +
            after +
            (full ? "&order=customer_code.asc&limit=1000" : "&order=customer_code.desc&limit=1"),
        );
        if (!page.length) break;
        rows.push(...page);
        if (!full) break;
        after = page.at(-1).customer_code;
      } while (true);
      if (!rows.length) throw Error("empty_index");
      return rows;
    },
    async latestDocumentCode() {
      const rows = await db(
        "bina_sales_customer_cache?select=customer_code&order=customer_code.desc&limit=1",
      );
      return rows[0]?.customer_code ?? 0;
    },
    async save(rows) {
      for (let i = 0; i < rows.length; i += 200) {
        await db("bina_client_index?on_conflict=customer_code", rows.slice(i, i + 200));
        if (i + 200 < rows.length) await wait(1000);
      }
    },
  };
}

function merge(index, rows) {
  for (const row of rows) {
    const old = index.get(row.customer_code);
    if (old && JSON.stringify(old) !== JSON.stringify(row)) throw Error("inconsistent_snapshot");
    index.set(row.customer_code, row);
  }
}

// An unfiltered request stops at 3000. Cover the remaining known IDs by
// salesperson, including unassigned cards. Never treat missing cards as deletes.
export async function reconcile(old, read, current) {
  const first = await read({});
  if (!first.length) throw Error("empty_source");
  merge(current, first);
  if (first.length >= 3000 || current.size < old.length) {
    const counts = new Map();
    for (const row of old) {
      if (!current.has(row.customer_code))
        counts.set(row.salesperson, (counts.get(row.salesperson) || 0) + 1);
    }
    // A single owner filter is cheaper than looking up hundreds of customers.
    // Blank group also discovers new unclassified accounts and shortens the tail.
    merge(current, await read({ custGroup: " " }));
    for (const [name] of [...counts].sort((a, b) => b[1] - a[1])) {
      if (
        counts.get(name) >= 5 ||
        old.some((row) => row.salesperson === name && !current.has(row.customer_code))
      ) {
        merge(current, await read({ custSalesMan: name || " " }));
      }
    }
    for (const row of old) {
      if (!current.has(row.customer_code)) merge(current, await read({ custId: row.customer_code }));
    }
    // Catch gaps in the recent range, including previously unassigned IDs.
    const last = old.at(-1).customer_code;
    for (let id = last - 59, holes = 0; id < last && holes < 5; id++) {
      if (codeOK(id) && !current.has(id)) {
        holes++;
        merge(current, await read({ custId: id }));
      }
    }
  }
  const missing = old.filter((row) => !current.has(row.customer_code)).length;
  if (missing) throw Error("incomplete_coverage");
}

export async function syncCustomers({
  full = false,
  db = directory(process.env),
  source = makeReader(process.env.BINA_CUSTOMERS_TOKEN),
  pause = (ms = 0) => wait(ms),
  dry = false,
} = {}) {
  let calls = 0;
  const read = async (query) => {
    if (calls >= (full ? 48 : 8)) throw Error("call_limit");
    if (calls++) await pause(1800);
    return source(query);
  };
  const old = await db.load(full);
  const current = new Map();
  if (full) await reconcile(old, read, current);
  const anchor = old.at(-1);
  if (full) {
    const matches = old.filter((row) => current.get(row.customer_code)?.customer_name === row.customer_name);
    if (matches.length < old.length * 0.5) throw Error("anchor_mismatch");
  }
  // Sequential customer codes can have gaps. A document can reveal a higher ID.
  // Keep the fast path strictly bounded; the full pass also catches changes and gaps.
  const last = Math.max(anchor.customer_code, ...current.keys());
  const doc = await db.latestDocumentCode();
  let misses = 0;
  for (let id = last + 1; id <= last + 6 && (misses < 2 || id <= doc); id++) {
    const rows = await read({ custId: id });
    merge(current, rows);
    misses = rows.length ? 0 : misses + 1;
  }
  // Stay at the frontier when catching up after a long outage. Never jump over
  // a whole block of previously unseen cards based on one outlying document.
  if (doc > last + 6 && codeOK(doc) && misses >= 6) {
    merge(current, await read({ custId: doc }));
  }
  if (!full && current.size) {
    // Validate tenant identity only before committing new rows. An idle poll
    // needs no extra request for the anchor and performs no database writes.
    const [match] = await read({ custId: anchor.customer_code });
    if (
      !match ||
      match.customer_code !== anchor.customer_code ||
      match.customer_name !== anchor.customer_name
    ) {
      throw Error("anchor_mismatch");
    }
  }
  const changes = differences(old, current, new Date().toISOString());
  if (!dry && changes.length) await db.save(changes);
  return { full, calls, seen: current.size, changed: changes.length, dry };
}

// Render has a single always-on web instance. Run off the request path, away
// from cache warm-up. One in-flight job, no immediate retries on provider errors.
export function startCustomerSync() {
  const key = Symbol.for("gestelit.customerSync.running");
  if (globalThis[key]) return;
  globalThis[key] = true;
  const localHour = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jerusalem",
    hour: "2-digit",
    hourCycle: "h23",
  });
  let lastFull = 0;
  async function run() {
    const start = Date.now();
    const full = localHour.format(start) === "03" && start - lastFull > 20 * 3600000;
    if (full) lastFull = start;
    try {
      const result = await syncCustomers({ full });
      console.info("[customer-sync]", JSON.stringify({ ...result, ms: Date.now() - start }));
    } catch (e) {
      const reason = /^[a-z_]+[0-9]*$/.test(e?.message) ? e.message : "request_failed";
      console.error("[customer-sync]", JSON.stringify({ full, reason, ms: Date.now() - start }));
    } finally {
      const next = new Date();
      next.setUTCMinutes(17, 0, 0);
      while (+next < Date.now() + 10 * 60000) next.setUTCHours(next.getUTCHours() + 1);
      setTimeout(run, +next - Date.now()).unref();
    }
  }
  setTimeout(run, 45000).unref();
}
