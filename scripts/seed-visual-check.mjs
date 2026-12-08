#!/usr/bin/env node
// Synthetic Hebrew seed for the LOCAL visual-check stack (tools/localstack).
//
//   node scripts/seed-visual-check.mjs [--env .env.test] [--allow-remote]
//
// - Reads ONLY the given env file (default ./.env.test), never .env.local.
// - Refuses to run against the production project, and against any non-local host
//   unless --allow-remote is passed (for a dedicated test branch only).
// - Every name, customer, supplier and number here is invented. Nothing is copied
//   from production.
// - Idempotent: rows use deterministic ids / natural keys and are upserted, so a
//   second run leaves the same row counts. Dates are relative to "now", so a rerun
//   refreshes them (active sessions get a fresh heartbeat).
import crypto from "node:crypto";
import path from "node:path";
import { createRequire } from "node:module";
import { assertTestSupabaseUrl } from "../tools/localstack/guard.mjs";

const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const envFile = path.resolve(args.includes("--env") ? args[args.indexOf("--env") + 1] : ".env.test");
require("dotenv").config({ path: envFile, override: true, quiet: true });
const { createClient } = require("@supabase/supabase-js");

const SUPABASE_URL = assertTestSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL, {
  allowRemote: args.includes("--allow-remote"),
});
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SERVICE_KEY) throw new Error(`SUPABASE_SERVICE_ROLE_KEY missing in ${envFile}`);
const db = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});

// ---------------------------------------------------------------- helpers
export const VISUAL_PASSWORD = "Visual-Check-2026";
const NOW = new Date();
const DAY = 86_400_000;
const MIN = 60_000;

function uuid(key) {
  const h = crypto.createHash("sha1").update(`gestelit-visual:${key}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h.slice(16, 18), 16) & 0x3f) | 0x80).toString(16)}${h.slice(18, 20)}-${h.slice(20, 32)}`;
}
// Small deterministic PRNG so every run produces the same shapes.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(20261208);
const pick = (list) => list[Math.floor(rand() * list.length)];
const between = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));

const jerusalemToday = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Jerusalem",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(NOW); // YYYY-MM-DD
const TODAY_UTC = Date.parse(`${jerusalemToday}T00:00:00Z`);
// BINA sends naive local timestamps; the views parse them as written.
const binaDate = (dayOffset, hour = 0) =>
  new Date(TODAY_UTC + dayOffset * DAY + hour * 3_600_000).toISOString().slice(0, 19);
const isoDate = (dayOffset) => new Date(TODAY_UTC + dayOffset * DAY).toISOString().slice(0, 10);
const ago = (ms) => new Date(NOW.getTime() - ms).toISOString();

function hashPassword(password, salt = crypto.randomBytes(16).toString("base64url")) {
  return `scrypt$${salt}$${crypto.scryptSync(password, salt, 64).toString("base64url")}`;
}
function verifyPassword(password, stored) {
  const [scheme, salt, key] = String(stored ?? "").split("$");
  return scheme === "scrypt" && !!salt && hashPassword(password, salt).split("$")[2] === key;
}

const counts = {};
async function upsert(table, rows, onConflict, { chunk = 200 } = {}) {
  for (let i = 0; i < rows.length; i += chunk) {
    const { error } = await db.from(table).upsert(rows.slice(i, i + chunk), { onConflict });
    if (error) throw new Error(`${table}: ${error.code ?? ""} ${error.message}`);
  }
  counts[table] = (counts[table] ?? 0) + rows.length;
}
async function must(promise, label) {
  const { data, error } = await promise;
  if (error) throw new Error(`${label}: ${error.code ?? ""} ${error.message}`);
  return data;
}

// ---------------------------------------------------------------- reference data
const PEOPLE = {
  admin: { email: "admin@visual.test", full_name: "יעל שפירא", portal_role: "admin", phone: "050-0000001" },
  manager: { email: "manager@visual.test", full_name: "דנה אברהם", portal_role: "sales", phone: "050-0000002", salesRole: "sales_manager" },
  purchasing: { email: "purchasing@visual.test", full_name: "טל פרידמן", portal_role: "purchasing", phone: "050-0000003" },
  repA: { email: "rep.a@visual.test", full_name: "רוני כהן", portal_role: "sales", phone: "050-0000011" },
  repB: { email: "rep.b@visual.test", full_name: "מאיה לוי", portal_role: "sales", phone: "050-0000012" },
  repC: { email: "rep.c@visual.test", full_name: "אבי מזרחי", portal_role: "sales", phone: "050-0000013" },
  repD: { email: "rep.d@visual.test", full_name: "שירן פרץ", portal_role: "sales", phone: "050-0000014" },
  repE: { email: "rep.e@visual.test", full_name: "עומר ביטון", portal_role: "sales", phone: "050-0000015" },
};
const REP_KEYS = ["repA", "repB", "repC", "repD", "repE"];

const STATIONS = [
  { key: "prepress", name: "קדם דפוס", code: "VIS-PRE", station_type: "prepress", machine: "תחנת CTP" },
  { key: "digital", name: "דפוס דיגיטלי", code: "VIS-DIG", station_type: "digital_press", machine: "מכונה דיגיטלית 1" },
  { key: "offset", name: "אופסט", code: "VIS-OFS", station_type: "offset", machine: "מכונת אופסט 4 צבעים" },
  { key: "lamination", name: "למינציה", code: "VIS-LAM", station_type: "lamination", machine: "מכונת למינציה" },
  { key: "cutting", name: "חיתוך", code: "VIS-CUT", station_type: "cutting", machine: "גיליוטינה" },
  { key: "folding", name: "קיפול", code: "VIS-FLD", station_type: "folding", machine: "מקפלת" },
  { key: "binding", name: "כריכה", code: "VIS-BND", station_type: "binding", machine: "מכונת כריכה דבק" },
  { key: "shrink", name: "שרינק ואריזה", code: "VIS-SHR", station_type: "shrink", machine: "מנהרת שרינק" },
];
const PRESETS = [
  { key: "book", name: "ספר בכריכה", description: "קדם דפוס, אופסט, קיפול, כריכה, אריזה", steps: ["prepress", "offset", "folding", "binding", "shrink"] },
  { key: "cards", name: "כרטיסי ביקור", description: "דיגיטלי, למינציה, חיתוך", steps: ["digital", "lamination", "cutting"] },
  { key: "leaflet", name: "עלון מקופל", description: "אופסט, קיפול, חיתוך", steps: ["offset", "folding", "cutting"] },
  { key: "catalog", name: "קטלוג בכריכה", description: "דיגיטלי, למינציה, כריכה", steps: ["digital", "lamination", "binding"] },
];
const WORKERS = [
  ["9001", "אליה בן דוד", "binding"], // W1 at כריכה
  ["9002", "נועם גבאי", "offset"], // W2 at another route station
  ["9003", "סהר אוחיון", "digital"],
  ["9004", "ליאור חדד", "lamination"],
  ["9005", "יונתן אזולאי", "cutting"],
  ["9006", "מורן דהן", "folding"],
  ["9007", "עדי שושן", "prepress"],
  ["9008", "בר מלכה", "binding"],
  ["9009", "רז אטיאס", "shrink"],
  ["9010", "גל ששון", "offset"],
];
const STATUS_DEFS = [
  { key: "production", label_he: "ייצור", label_ru: "Производство", color_hex: "#10b981", machine_state: "production", report_type: "none", is_protected: true },
  { key: "malfunction", label_he: "תקלה", label_ru: "Неисправность", color_hex: "#ef4444", machine_state: "stoppage", report_type: "malfunction", is_protected: true },
  { key: "stop", label_he: "עצירה", label_ru: "Остановка", color_hex: "#f97316", machine_state: "stoppage", report_type: "general", is_protected: true },
  { key: "other", label_he: "אחר", label_ru: "Другое", color_hex: "#94a3b8", machine_state: "stoppage", report_type: "none", is_protected: true },
  { key: "setup", label_he: "הכנה", label_ru: "Наладка", color_hex: "#3b82f6", machine_state: "setup", report_type: "none", is_protected: false },
  { key: "material", label_he: "המתנה לחומר", label_ru: "Ожидание материала", color_hex: "#f59e0b", machine_state: "stoppage", report_type: "none", is_protected: false },
];
const CUSTOMERS = [
  "תיאטרון הבמה", "הוצאת עלי זית", "מכללת הנגב הדרומי", "רשת מאפיות השקד", "סטודיו כחול לבן",
  "עמותת יד ביד בקהילה", "גלריה תמרים", "קפה השדרה", "בית ספר אלונים", "מוזיאון העמק",
  "חברת נוף ירוק", "מרכז ספורט הכרמל", "יקב גבעות", "משתלות השרון", "מסעדת הנמל",
  "הוצאת דף חדש", "קבוצת אופק נדל\"ן", "מרפאת שן ובריאות", "פסטיבל אור", "חנות הספרים המרכזית",
  "עיריית כפר הדמה", "תנועת נוער מעלה", "מכון כושר פלוס", "אגודת הצלמים",
];
const TITLES = [
  "ספר שירים 120 עמ׳", "כרטיסי ביקור מצופים", "עלון A4 מקופל", "קטלוג מוצרים 48 עמ׳", "תוכניית הצגה",
  "פלאיירים A5", "מחברות ממותגות", "יומן שנתי", "חוברת הדרכה", "הזמנות לאירוע",
  "תפריטים מצופים", "פוסטרים 50x70", "דוח שנתי", "מדבקות עגולות", "קופסאות קרטון",
];
// status code + BINA text (the raw "NN . text" shape the views and the plan use)
const WO_STATUSES = [
  ...Array(4).fill(["1", "1 . חדשה"]),
  ...Array(4).fill(["3", "3 . גרפיקה"]),
  ...Array(4).fill(["5", "5 . קדם דפוס"]),
  ...Array(6).fill(["8", "8 . בדפוס"]),
  ...Array(4).fill(["10", "10 . גימור"]),
  ...Array(5).fill(["12", "12 . כריכה"]),
  ...Array(3).fill(["14", "14 . מוכן למשלוח"]),
  ...Array(8).fill(["16", "16 . נשלח"]),
  ...Array(2).fill(["17", "17 . מבוטלת"]),
];
const SUPPLIERS = [
  { code: 5001, name: "נוי למינציה (דמה)" },
  { code: 5002, name: "גטר נייר (דמה)" },
  { code: 5003, name: "פרש ציפויים (דמה)" },
  { code: 5004, name: "אחים שחר חומרי דפוס (דמה)" },
];
const ITEMS = [
  { code: "LAM-M32", name: "למינציה מט 32 מיקרון", unit: "מטר", price: [0.6, 0.9] },
  { code: "LAM-G32", name: "למינציה מבריקה 32 מיקרון", unit: "מטר", price: [0.5, 0.8] },
  { code: "PAP-CR170", name: "נייר כרומו 170 גרם", unit: "ק\"ג", price: [5.5, 7.5] },
  { code: "PAP-OF80", name: "נייר אופסט 80 גרם", unit: "ק\"ג", price: [4.2, 5.4] },
  { code: "BRD-350", name: "קרטון ביצוע 350 גרם", unit: "", price: [8, 11] }, // unit missing on purpose
];

// ---------------------------------------------------------------- seed steps
async function seedPortalUsers() {
  const existing = await must(
    db.from("sales_users").select("id,email,password_hash").in("email", Object.values(PEOPLE).map((p) => p.email)),
    "sales_users read",
  );
  const byEmail = new Map(existing.map((row) => [row.email, row]));
  const rows = Object.values(PEOPLE).map((p) => {
    const prev = byEmail.get(p.email);
    return {
      id: prev?.id ?? uuid(`user:${p.email}`),
      email: p.email,
      full_name: p.full_name,
      phone: p.phone,
      portal_role: p.portal_role,
      is_active: true,
      // Keep a verifying hash so a rerun does not bump session_version.
      password_hash: prev && verifyPassword(VISUAL_PASSWORD, prev.password_hash) ? prev.password_hash : hashPassword(VISUAL_PASSWORD),
    };
  });
  await upsert("sales_users", rows, "email");
  const users = await must(db.from("sales_users").select("id,email,full_name").in("email", rows.map((r) => r.email)), "sales_users ids");
  const ids = {};
  for (const [key, p] of Object.entries(PEOPLE)) ids[key] = users.find((u) => u.email === p.email).id;

  // Manager role on top of the default sales_rep role the insert trigger adds.
  const managerRoles = await must(
    db.from("sales_user_roles").select("id").eq("sales_user_id", ids.manager).eq("role_key", "sales_manager").is("valid_to", null),
    "sales_user_roles read",
  );
  if (managerRoles.length === 0) {
    await must(db.from("sales_user_roles").insert({ sales_user_id: ids.manager, role_key: "sales_manager", reason: "visual_check_seed" }), "sales_user_roles insert");
  }
  counts.sales_user_roles = 1;
  return ids;
}

async function seedFloor() {
  await upsert(
    "status_definitions",
    STATUS_DEFS.map((s) => ({
      id: uuid(`status:${s.key}`),
      scope: "global",
      station_id: null,
      label_he: s.label_he,
      label_ru: s.label_ru,
      color_hex: s.color_hex,
      machine_state: s.machine_state,
      report_type: s.report_type,
      is_protected: s.is_protected,
    })),
    "id",
  );
  const statusId = Object.fromEntries(STATUS_DEFS.map((s) => [s.key, uuid(`status:${s.key}`)]));

  await upsert(
    "stations",
    STATIONS.map((s) => ({
      id: uuid(`station:${s.key}`),
      name: s.name,
      code: s.code,
      station_type: s.station_type,
      is_active: true,
      start_checklist: [],
      end_checklist: [],
      station_reasons: [],
    })),
    "code",
  );
  const stationRows = await must(db.from("stations").select("id,code").in("code", STATIONS.map((s) => s.code)), "stations ids");
  const stationId = Object.fromEntries(STATIONS.map((s) => [s.key, stationRows.find((r) => r.code === s.code).id]));
  const stationByKey = Object.fromEntries(STATIONS.map((s) => [s.key, s]));

  await upsert(
    "bina_station_mappings",
    STATIONS.map((s) => ({
      operation_key: s.machine,
      source_table: "DFShelita",
      machine_name: s.machine,
      station_id: stationId[s.key],
      confidence: "exact",
      is_active: true,
      note: "visual-check seed",
    })),
    "operation_key",
  );

  await upsert(
    "workers",
    WORKERS.map(([code, name]) => ({ worker_code: code, full_name: name, role: "worker", is_active: true, department: "ייצור" })),
    "worker_code",
  );
  const workerRows = await must(db.from("workers").select("id,worker_code,full_name").in("worker_code", WORKERS.map((w) => w[0])), "workers ids");
  const workers = WORKERS.map(([code, name, station]) => ({ code, name, station, id: workerRows.find((r) => r.worker_code === code).id }));
  await upsert(
    "worker_stations",
    workers.map((w) => ({ id: uuid(`ws:${w.code}`), worker_id: w.id, station_id: stationId[w.station] })),
    "id",
  );

  await upsert(
    "pipeline_presets",
    PRESETS.map((p) => ({ id: uuid(`preset:${p.key}`), name: p.name, description: p.description, is_active: true })),
    "id",
  );
  await upsert(
    "pipeline_preset_steps",
    PRESETS.flatMap((p) =>
      p.steps.map((st, i) => ({
        id: uuid(`preset-step:${p.key}:${i}`),
        pipeline_preset_id: uuid(`preset:${p.key}`),
        station_id: stationId[st],
        position: i + 1,
        requires_first_product_approval: false,
      })),
    ),
    "id",
  );
  return { statusId, stationId, stationByKey, workers };
}

async function seedCustomers(userIds) {
  const customers = CUSTOMERS.map((name, i) => {
    // The last two customers have no account manager (for the "no account manager" count).
    const repKey = i >= CUSTOMERS.length - 2 ? null : REP_KEYS[i % REP_KEYS.length];
    return { code: 7001 + i, name, repKey, repName: repKey ? PEOPLE[repKey].full_name : null };
  });
  await upsert(
    "bina_client_index",
    customers.map((c, i) => ({
      customer_code: c.code,
      customer_name: c.name,
      customer_group: i % 3 === 0 ? "מוסדות" : i % 3 === 1 ? "עסקים" : "תרבות",
      status: "פעיל",
      bookkeeping_no: `VB-${c.code}`,
      salesperson: c.repName,
      opened_at: isoDate(-400 - i * 11),
      source_filename: "visual-check-seed.xlsx",
      source_updated_at: ago(3 * DAY),
    })),
    "customer_code",
  );
  await upsert(
    "sales_owner_aliases",
    REP_KEYS.map((k) => ({ source_name: PEOPLE[k].full_name, sales_user_id: userIds[k] })),
    "source_name",
  );
  // One active assignment per client_ref (partial unique index): update or insert.
  const refs = customers.filter((c) => c.repKey).map((c) => `bina:${c.code}`);
  const active = await must(
    db.from("sales_account_assignments").select("id,client_ref").in("client_ref", refs).is("valid_to", null),
    "assignments read",
  );
  const activeByRef = new Map(active.map((a) => [a.client_ref, a.id]));
  for (const c of customers.filter((x) => x.repKey)) {
    const row = {
      client_ref: `bina:${c.code}`,
      customer_code: c.code,
      sales_user_id: userIds[c.repKey],
      account_manager_name: c.repName,
      ownership_source: "bina_index",
      ownership_confidence: "exact",
      reason: "visual_check_seed",
    };
    const id = activeByRef.get(row.client_ref);
    if (id) await must(db.from("sales_account_assignments").update(row).eq("id", id), "assignment update");
    else await must(db.from("sales_account_assignments").insert(row), "assignment insert");
  }
  counts.sales_account_assignments = refs.length;
  return customers;
}

function buildWorkOrders(customers) {
  const orders = [];
  for (let i = 0; i < 40; i++) {
    const [code, text] = WO_STATUSES[i];
    const customer = customers[i % customers.length];
    const open = !["16", "17"].includes(code);
    const received = -between(3, 28);
    let due = open ? between(1, 14) : Math.min(received + between(5, 12), -1);
    if (open && i % 9 === 0) due = 0; // due today
    else if (open && i % 7 === 3) due = -between(1, 5); // late
    const quantity = pick([100, 250, 500, 1000, 1500, 2000, 3000, 5000]);
    orders.push({
      id: 91001 + i,
      code,
      text,
      open,
      customer,
      title: TITLES[i % TITLES.length],
      quantity,
      received,
      due,
      price: Math.round(quantity * (0.8 + rand() * 4)),
      preset: PRESETS[i % PRESETS.length],
    });
  }
  return orders;
}

async function seedBina(orders, customers, floor) {
  await upsert(
    "bina_dfhazmrashi",
    orders.map((o) => ({
      bina_id: String(o.id),
      source_updated_at: ago(15 * MIN),
      synced_at: ago(10 * MIN),
      data: {
        MisparDFHazmana: o.id,
        ShemLako: o.customer.name,
        KodLako: o.customer.code,
        Koteret: o.title,
        HazmanatLako: `PO-${o.id - 90000}`,
        Status: o.code,
        Status1: o.text,
        Kamut: o.quantity,
        TarikRishum: binaDate(o.received, 9),
        TarikKabala: binaDate(o.received, 9),
        TarikAspaka: binaDate(o.due),
        Soken: o.customer.repName ?? "",
        MhirLako: o.price,
        MhirSofi: o.price,
        Sent2Prod: ["1", "3"].includes(o.code) ? 0 : 1,
        MeusharLeYetsor: ["1"].includes(o.code) ? 0 : 1,
      },
    })),
    "bina_id",
  );

  // Production-control rows (route) for orders already on the floor.
  const shelita = [];
  for (const o of orders.filter((x) => ["8", "10", "12", "14", "16"].includes(x.code))) {
    const currentIdx = { 8: 1, 10: 2, 12: 3, 14: 99, 16: 99 }[o.code];
    o.preset.steps.forEach((st, idx) => {
      const done = idx < currentIdx;
      const running = idx === currentIdx;
      shelita.push({
        bina_id: `VIS-SH-${o.id}-${idx + 1}`,
        synced_at: ago(10 * MIN),
        data: {
          RecordId: Number(`${o.id}${idx + 1}`),
          MisparRashi: o.id,
          MisparAvoda: idx + 1,
          ShemAvoda: o.title,
          ShemLako: o.customer.name,
          Mekona: floor.stationByKey[st].machine,
          Kamut: o.quantity,
          KamutBafoal: done ? o.quantity : running ? Math.round(o.quantity * 0.45) : 0,
          TarikKabala: binaDate(o.received, 9),
          TarikAspaka: binaDate(o.due),
          TarikStart: done || running ? binaDate(o.received + idx + 1, 8) : null,
          TarikEnd: done ? binaDate(o.received + idx + 1, 15) : null,
          Status: done ? "2" : running ? "1" : "0",
        },
      });
    });
  }
  await upsert("bina_dfshelita", shelita, "bina_id");

  // Deliveries + customer invoices for shipped orders, plus older invoices for the sales KPIs.
  const shipped = orders.filter((o) => o.code === "16");
  await upsert(
    "bina_mishloahrashi",
    shipped.map((o, i) => ({
      bina_id: `${60001 + i}:2026`,
      synced_at: ago(10 * MIN),
      data: {
        MisparMishloah: 60001 + i,
        ShnatAvoda: 2026,
        KodLako: o.customer.code,
        ShemLako: o.customer.name,
        TarikMishloah: binaDate(o.due, 10),
        NishlahBeTarik: binaDate(o.due, 12),
        Nitkabel: 1,
        HevratMishloah: "שליחויות הדמה",
        MisparHazmana: o.id,
        SahhacolSofi: Math.round(o.price * 1.18),
      },
    })),
    "bina_id",
  );
  const invoices = [];
  shipped.forEach((o, i) => invoices.push({ no: 40001 + i, customer: o.customer, day: o.due, order: o.id, subtotal: o.price, paid: i % 3 === 0 }));
  for (let i = 0; i < 26; i++) {
    const c = customers[(i * 5) % customers.length];
    invoices.push({ no: 40101 + i, customer: c, day: -between(2, 120), order: null, subtotal: between(800, 24000), paid: i % 2 === 0 });
  }
  await upsert(
    "bina_heshbonitrashi",
    invoices.map((v) => ({
      bina_id: `${v.no}:2026`,
      synced_at: ago(10 * MIN),
      data: {
        MisparHeshbonit: v.no,
        ShnatAvoda: 2026,
        KodLako: v.customer.code,
        ShemLako: v.customer.name,
        TarikHeshbonit: binaDate(v.day, 11),
        TarikPiraon: binaDate(v.day + 60),
        MisparHazmana: v.order,
        SahSofi: v.subtotal,
        Mam: Math.round(v.subtotal * 0.18),
        SahhacolSofi: Math.round(v.subtotal * 1.18),
        Soken: v.customer.repName ?? "",
        Shulam: v.paid ? "1" : "0",
        MatbeaMatah: "ILS",
      },
    })),
    "bina_id",
  );
  return { shelita: shelita.length, invoices: invoices.length, deliveries: shipped.length };
}

async function seedProcurement() {
  const headers = [];
  const lines = [];
  let record = 880001;
  // 12 supplier invoices from Jan 2025 to now (inside the 24-month default range), 30 lines in total.
  const plan = [
    [5001, -560, ["LAM-M32", "LAM-G32", "LAM-M32"]],
    [5002, -470, ["LAM-M32", "PAP-CR170"]],
    [5003, -400, ["LAM-G32", "LAM-G32"]],
    [5004, -330, ["PAP-OF80", "BRD-350", "PAP-CR170"]],
    [5001, -250, ["LAM-M32", "LAM-G32"]],
    [5002, -190, ["LAM-M32", "PAP-OF80", "BRD-350"]],
    [5001, -120, ["LAM-M32", "LAM-M32", "LAM-G32"]],
    [5003, -95, ["LAM-G32", "PAP-CR170"]],
    [5002, -60, ["LAM-M32", "LAM-G32", "PAP-CR170"]],
    [5004, -40, ["PAP-OF80", "BRD-350"]],
    [5001, -21, ["LAM-M32", "LAM-G32", "BRD-350"]],
    [5002, -6, ["LAM-M32", "PAP-OF80"]],
  ];
  plan.forEach(([supplierCode, day, itemCodes], idx) => {
    const supplier = SUPPLIERS.find((s) => s.code === supplierCode);
    const invoiceNo = 3101 + idx;
    const year = Number(binaDate(day).slice(0, 4));
    let subtotal = 0;
    itemCodes.forEach((itemCode, j) => {
      const item = ITEMS.find((it) => it.code === itemCode);
      const quantity = item.unit === "מטר" ? between(2, 12) * 500 : between(4, 30) * 25;
      const price = Math.round((item.price[0] + rand() * (item.price[1] - item.price[0])) * 100) / 100;
      const total = Math.round(quantity * price * 100) / 100;
      subtotal += total;
      lines.push({
        bina_id: String(record),
        synced_at: ago(10 * MIN),
        data: {
          RecordID: record++,
          KodSug: invoiceNo,
          ShnatAvoda: year,
          KodSapak: supplierCode,
          KodParit: item.code,
          TeorParit: item.name,
          Yehida: item.unit,
          Kamut: quantity,
          Mhir: price,
          Sahacol: total,
          Matbea: idx === 3 && j === 0 ? "USD" : "ILS",
          MisparTovin: 7700 + idx,
          Shura: j + 1,
        },
      });
    });
    headers.push({
      bina_id: `${invoiceNo}:${year}:${supplierCode}`,
      synced_at: ago(10 * MIN),
      data: {
        MisparHeshSapak: invoiceNo,
        ShnatAvoda: year,
        KodSapak: supplierCode,
        ShemSapak: supplier.name,
        Tarik: binaDate(day, 10),
        TarikPiraon: binaDate(day + 45),
        SahSofi: Math.round(subtotal * 100) / 100,
        Mam: Math.round(subtotal * 18) / 100,
        SahhacolSofi: Math.round(subtotal * 118) / 100,
        MatbeaMatah: "ILS",
        Email: `billing${supplierCode}@supplier.test`,
      },
    });
  });
  await upsert("bina_heshsapakrashi", headers, "bina_id");
  await upsert("bina_heshsapaknigrar", lines, "bina_id");
}

async function seedJobsAndSessions(orders, floor) {
  const { statusId, stationId, workers } = floor;
  const floorOrders = orders.filter((o) => ["5", "8", "10", "12", "14"].includes(o.code)).slice(0, 16);
  const jobs = floorOrders.map((o) => ({
    id: uuid(`job:${o.id}`),
    job_number: String(o.id),
    customer_name: o.customer.name,
    description: o.title,
    due_date: isoDate(o.due),
    is_test: false,
  }));
  await upsert("jobs", jobs, "job_number");
  const jobRows = await must(db.from("jobs").select("id,job_number").in("job_number", jobs.map((j) => j.job_number)), "jobs ids");
  const jobId = Object.fromEntries(jobRows.map((r) => [r.job_number, r.id]));

  const items = [];
  const steps = [];
  const progress = [];
  for (const o of floorOrders) {
    const itemId = uuid(`item:${o.id}`);
    items.push({ id: itemId, job_id: jobId[String(o.id)], name: o.title, planned_quantity: o.quantity, is_active: true, pipeline_preset_id: uuid(`preset:${o.preset.key}`), is_pipeline_locked: o.code !== "5" });
    o.preset.steps.forEach((st, i) =>
      steps.push({ id: uuid(`step:${o.id}:${i}`), job_item_id: itemId, station_id: stationId[st], position: i + 1, is_terminal: i === o.preset.steps.length - 1, requires_first_product_approval: false }),
    );
    const doneShare = { 5: 0, 8: 0.2, 10: 0.5, 12: 0.7, 14: 1 }[o.code];
    progress.push({ job_item_id: itemId, completed_good: Math.round(o.quantity * doneShare), completed_scrap: doneShare ? between(0, 12) : 0 });
    o.itemId = itemId;
  }
  await upsert("job_items", items, "id");
  await upsert("job_item_steps", steps, "id");
  await upsert("job_item_progress", progress, "job_item_id");

  // 60 sessions over the last 7 days; the first 8 are active right now.
  const sessions = [];
  const events = [];
  const stationsWithWork = (order) => order.preset.steps;
  for (let n = 0; n < 60; n++) {
    const active = n < 8;
    // A worker can hold one active session: active rows use 8 distinct workers at their own station.
    const activeWorker = active ? workers[n] : null;
    const order = activeWorker
      ? floorOrders.filter((o) => o.preset.steps.includes(activeWorker.station))[n % 2] ??
        floorOrders.find((o) => o.preset.steps.includes(activeWorker.station))
      : floorOrders[n % floorOrders.length];
    const stepIdx = activeWorker ? order.preset.steps.indexOf(activeWorker.station) : n % stationsWithWork(order).length;
    const stationKey = stationsWithWork(order)[stepIdx];
    const worker = activeWorker ?? workers.find((w) => w.station === stationKey) ?? workers[n % workers.length];
    const station = STATIONS.find((s) => s.key === stationKey);
    const startedMs = active ? NOW.getTime() - between(40, 300) * MIN : NOW.getTime() - (between(1, 7) * DAY + between(0, 8) * 3_600_000);
    const sessionId = uuid(`session:${n}`);
    // status timeline: setup -> production -> (stoppage) -> production
    const timeline = [
      ["setup", between(10, 30)],
      ["production", between(45, 150)],
      ...(n % 4 === 0 ? [[n % 8 === 0 ? "malfunction" : "material", between(10, 40)], ["production", between(30, 90)]] : []),
    ];
    let cursor = startedMs;
    let totalGood = 0;
    let lastStatus = "setup";
    timeline.forEach(([key, minutes], i) => {
      const isLast = i === timeline.length - 1;
      const end = cursor + minutes * MIN;
      const open = active && isLast;
      const good = key === "production" ? between(Math.ceil(order.quantity * 0.04), Math.ceil(order.quantity * 0.15)) : 0;
      totalGood += good;
      lastStatus = key;
      events.push({
        id: uuid(`event:${n}:${i}`),
        session_id: sessionId,
        status_definition_id: statusId[key],
        started_at: new Date(cursor).toISOString(),
        ended_at: open ? null : new Date(Math.min(end, NOW.getTime() - MIN)).toISOString(),
        quantity_good: open ? 0 : good,
        quantity_scrap: key === "production" && !open ? between(0, 6) : 0,
        note: key === "malfunction" ? "תקלה בהזנת גיליונות" : key === "material" ? "ממתינים לגליל למינציה" : null,
        job_item_id: order.itemId,
        job_item_step_id: uuid(`step:${order.id}:${stepIdx}`),
      });
      cursor = end;
    });
    const endedMs = Math.min(cursor, NOW.getTime() - MIN);
    sessions.push({
      id: sessionId,
      worker_id: worker.id,
      station_id: stationId[stationKey],
      job_id: jobId[String(order.id)],
      job_item_id: order.itemId,
      job_item_step_id: uuid(`step:${order.id}:${stepIdx}`),
      status: active ? "active" : "completed",
      current_status_id: statusId[lastStatus],
      last_status_change_at: events[events.length - 1].started_at,
      started_at: new Date(startedMs).toISOString(),
      current_job_item_started_at: new Date(startedMs).toISOString(),
      ended_at: active ? null : new Date(endedMs).toISOString(),
      last_seen_at: active ? NOW.toISOString() : new Date(endedMs).toISOString(),
      active_instance_id: active ? `visual-${n}` : null,
      total_good: totalGood,
      total_scrap: between(0, 10),
      start_checklist_completed: true,
      end_checklist_completed: !active,
      worker_full_name_snapshot: worker.name,
      worker_code_snapshot: worker.code,
      station_name_snapshot: station.name,
      station_code_snapshot: station.code,
    });
  }
  await upsert("sessions", sessions, "id");
  await upsert("status_events", events, "id");
  return { jobs: jobs.length, sessions: sessions.length, events: events.length };
}

async function seedSalesActivity(customers, userIds) {
  const notes = [
    ["call", "שיחה על הזמנה חוזרת של עלונים לקראת האירוע", "follow_up"],
    ["meeting", "פגישה במשרדי הלקוח, הוצגו דוגמאות נייר ולמינציה", "open"],
    ["sale", "נסגרה הזמנה של קטלוג 48 עמודים", "won"],
    ["lead", "פנייה חדשה דרך האתר לגבי מחברות ממותגות", "new"],
    ["follow_up", "לחזור עם הצעת מחיר מעודכנת לכריכה קשה", "follow_up"],
    ["call", "הלקוח ביקש לדחות את מועד האספקה בשבוע", "done"],
    ["meeting", "סיור במפעל עם מנהלת הרכש של הלקוח", "open"],
    ["sale", "אושרה הזמנה של כרטיסי ביקור מצופים", "won"],
    ["call", "הצעה לא אושרה, המחיר גבוה מהמתחרה", "lost"],
  ];
  const rows = [];
  for (let i = 0; i < 45; i++) {
    const c = customers[(i * 7) % (customers.length - 2)];
    const [event_type, raw_note, status] = notes[i % notes.length];
    const repKey = c.repKey ?? REP_KEYS[i % REP_KEYS.length];
    const day = -between(0, 35);
    const followUp = status === "follow_up" || status === "open";
    rows.push({
      id: uuid(`activity:${i}`),
      event_type,
      event_at: new Date(TODAY_UTC + day * DAY + between(7, 17) * 3_600_000).toISOString(),
      salesperson: PEOPLE[repKey].full_name,
      sales_user_id: userIds[repKey],
      customer_name: c.name,
      customer_code: String(c.code),
      contact_person: pick(["רכז רכש", "מנהלת שיווק", "מנכ\"ל", "אחראית הפקה"]),
      raw_note,
      status,
      source: "manual",
      currency: "ILS",
      estimated_revenue: event_type === "sale" || followUp ? between(1500, 40000) : null,
      actual_revenue: status === "won" ? between(1500, 40000) : null,
      next_action_date: followUp ? isoDate(day + between(1, 10)) : null, // some land in the past = overdue
      contact_occurred: true,
      portal_submitted_at: new Date(TODAY_UTC + day * DAY + 18 * 3_600_000).toISOString(),
    });
  }
  // customer_code column type differs between schema versions; let PostgREST coerce.
  await upsert("sales_activity_logs", rows, "id");
}

async function seedSyncHealth(tables) {
  const runId = uuid("sync-run:latest");
  await upsert(
    "bina_sync_runs",
    [{
      id: runId,
      source_synced_at: ago(12 * MIN),
      received_at: ago(11 * MIN),
      finished_at: ago(10 * MIN),
      status: "success",
      sync_mode: "incremental",
      extractor_version: "visual-check-seed",
      table_count: tables.length,
      sent_count: tables.reduce((s, t) => s + t.count, 0),
      upserted_count: tables.reduce((s, t) => s + t.count, 0),
      failed_count: 0,
      metadata: { seed: "visual-check" },
    }],
    "id",
  );
  await upsert(
    "bina_sync_table_runs",
    tables.map((t) => ({
      id: uuid(`sync-table:${t.source}`),
      run_id: runId,
      source_table: t.source,
      storage_table: t.storage,
      status: "success",
      sent_count: t.count,
      upserted_count: t.count,
      failed_count: 0,
      metadata: { seed: "visual-check" },
    })),
    "id",
  );
}

// ---------------------------------------------------------------- main
const started = Date.now();
console.log(`seeding ${SUPABASE_URL} (env ${envFile})`);
const userIds = await seedPortalUsers();
const floor = await seedFloor();
const customers = await seedCustomers(userIds);
const orders = buildWorkOrders(customers);
const bina = await seedBina(orders, customers, floor);
await seedProcurement();
const floorCounts = await seedJobsAndSessions(orders, floor);
await seedSalesActivity(customers, userIds);
await seedSyncHealth([
  { source: "DFHazmRashi", storage: "bina_dfhazmrashi", count: orders.length },
  { source: "DFShelita", storage: "bina_dfshelita", count: bina.shelita },
  { source: "HeshbonitRashi", storage: "bina_heshbonitrashi", count: bina.invoices },
  { source: "MishloahRashi", storage: "bina_mishloahrashi", count: bina.deliveries },
  { source: "HeshSapakRashi", storage: "bina_heshsapakrashi", count: counts.bina_heshsapakrashi },
  { source: "HeshSapakNigrar", storage: "bina_heshsapaknigrar", count: counts.bina_heshsapaknigrar },
]);

for (const [table, n] of Object.entries(counts)) console.log(`  ${table.padEnd(28)} ${n}`);
console.log(`work orders by status: ${Object.entries(orders.reduce((m, o) => ((m[o.text] = (m[o.text] ?? 0) + 1), m), {})).map(([k, v]) => `${k}=${v}`).join(", ")}`);
console.log(`open orders due today: ${orders.filter((o) => o.open && o.due === 0).length}, late: ${orders.filter((o) => o.open && o.due < 0).length}`);
console.log(`floor: ${floorCounts.jobs} jobs, ${floorCounts.sessions} sessions (8 active), ${floorCounts.events} status events`);
console.log(`logins (password ${VISUAL_PASSWORD}): ${Object.entries(PEOPLE).map(([k, p]) => `${k}=${p.email}`).join(" ")}`);
console.log(`SEED OK in ${((Date.now() - started) / 1000).toFixed(1)}s`);
