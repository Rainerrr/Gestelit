#!/usr/bin/env node
// Synthetic Hebrew seed for the LOCAL visual-check stack (tools/localstack).
//
//   node scripts/seed-visual-check.mjs [--env .env.test] [--allow-remote] [--dashboard-history]
//
// - --dashboard-history (opt-in) adds 24 months of invoices, intake, purchasing and sales activity for the
//   admin home dashboard (seedDashboardHistory below).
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
  // The owner is a portal admin. In the app, manage_portal_user (users screen) ends the default sales_rep grant
  // and grants sales_admin to every admin, which carries sales_team_view. Mirror that here, or the owner sees
  // sales as a rep and the team scope (dashboard, AI sales-activity table) is refused.
  const adminRoles = await must(
    db.from("sales_user_roles").select("id,role_key").eq("sales_user_id", ids.admin).is("valid_to", null),
    "sales_user_roles admin read",
  );
  if (!adminRoles.some((row) => row.role_key === "sales_admin")) {
    await must(db.from("sales_user_roles").insert({ sales_user_id: ids.admin, role_key: "sales_admin", reason: "visual_check_seed" }), "sales_user_roles admin insert");
  }
  const staleAdminRoles = adminRoles.filter((row) => row.role_key !== "sales_admin").map((row) => row.id);
  if (staleAdminRoles.length) {
    await must(db.from("sales_user_roles").update({ valid_to: new Date().toISOString() }).in("id", staleAdminRoles), "sales_user_roles admin end rep");
  }
  counts.sales_user_roles = 2;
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
  // job_item_progress is written below from the terminal step's reported totals (as the v6 RPC does);
  // `progress` still consumes the same random draws so every other seeded number stays the same.
  void progress;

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
      forced_closed_at: null, // the idle cleanup closes "active" rows after 5 min; a rerun reopens them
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
  await deriveFloorBalances(steps, events);
  return { jobs: jobs.length, sessions: sessions.length, events: events.length };
}

/**
 * What update_session_quantities_v6 maintains on a real floor: wip_balances per route step (good/scrap reported,
 * updated at the last report) and job_item_progress from the terminal step. Derived from the seeded status_events
 * so the jobs board, the drawer and the session pages reconcile. No random draws here.
 */
async function deriveFloorBalances(steps, events) {
  const byStep = new Map();
  for (const event of events) {
    if (!event.job_item_step_id) continue;
    const entry = byStep.get(event.job_item_step_id) ?? { good: 0, scrap: 0, at: null };
    entry.good += event.quantity_good ?? 0;
    entry.scrap += event.quantity_scrap ?? 0;
    const at = event.ended_at ?? null;
    if ((event.quantity_good || event.quantity_scrap) && at && (!entry.at || at > entry.at)) entry.at = at;
    byStep.set(event.job_item_step_id, entry);
  }
  const balances = [];
  const progress = new Map();
  for (const step of steps) {
    const totals = byStep.get(step.id) ?? { good: 0, scrap: 0, at: null };
    if (totals.good || totals.scrap) {
      balances.push({ id: uuid(`wip:${step.id}`), job_item_id: step.job_item_id, job_item_step_id: step.id, good_reported: totals.good, scrap_reported: totals.scrap, updated_at: totals.at ?? NOW.toISOString() });
    }
    if (step.is_terminal) progress.set(step.job_item_id, { job_item_id: step.job_item_id, completed_good: totals.good, completed_scrap: totals.scrap });
  }
  for (const step of steps) if (!progress.has(step.job_item_id)) progress.set(step.job_item_id, { job_item_id: step.job_item_id, completed_good: 0, completed_scrap: 0 });
  await upsert("wip_balances", balances, "job_item_id,job_item_step_id");
  await upsert("job_item_progress", [...progress.values()], "job_item_id");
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

// ---------------------------------------------------------------- meeting 8 Dec features
// Tables added by the 8 Dec meeting work (quotes, complaints, attendance, labour, landed cost,
// paper catalog). Same rules: synthetic, deterministic, idempotent.
const israelAt = (dayOffset, hhmm) => new Date(`${isoDate(dayOffset)}T${hhmm}:00+02:00`).toISOString(); // Dec = UTC+2

async function seedMeetingFeatures(userIds, floor, customers) {
  const { statusId, stationId } = floor;

  // Rated machine speeds (G16), good units per hour.
  const rated = { binding: 1000, offset: 3000, digital: 800, lamination: 1500, cutting: 2000, folding: 2500, shrink: 1200 };
  for (const [key, value] of Object.entries(rated)) {
    await must(db.from("stations").update({ rated_units_per_hour: value }).eq("id", stationId[key]), "rated speed");
  }

  // Labour example worker (plan 2.4 P6): arrived 7:00, machine on 7:04, finished 8:27 yesterday,
  // plus two CSV days for the deviation check (10% and 50%).
  await upsert("workers", [{ worker_code: "9011", full_name: "שחר רביבו", role: "worker", is_active: true, department: "ייצור" }], "worker_code");
  const [labWorker] = await must(db.from("workers").select("id").eq("worker_code", "9011"), "lab worker");
  await upsert("worker_stations", [{ id: uuid("ws:9011"), worker_id: labWorker.id, station_id: stationId.binding }], "id");
  const [labJob] = await must(db.from("jobs").select("id,job_number").is("release_at", null).order("job_number").limit(1), "lab job");
  const labSessions = [];
  const labEvents = [];
  const addSession = (key, day, from, to, timeline) => {
    const id = uuid(`lab-session:${key}`);
    labSessions.push({
      id, worker_id: labWorker.id, station_id: stationId.binding, job_id: labJob.id, status: "completed",
      current_status_id: statusId[timeline[timeline.length - 1][0]], started_at: israelAt(day, from),
      ended_at: israelAt(day, to), last_seen_at: israelAt(day, to), last_status_change_at: israelAt(day, timeline[timeline.length - 1][1]),
      start_checklist_completed: true, end_checklist_completed: true, total_good: timeline.reduce((s, t) => s + (t[3] ?? 0), 0),
      total_scrap: 0, worker_full_name_snapshot: "שחר רביבו", worker_code_snapshot: "9011", station_name_snapshot: "כריכה", station_code_snapshot: "VIS-BND",
    });
    timeline.forEach(([status, start, end, good], i) => labEvents.push({
      id: uuid(`lab-event:${key}:${i}`), session_id: id, status_definition_id: statusId[status],
      started_at: israelAt(day, start), ended_at: end ? israelAt(day, end) : null, quantity_good: good ?? 0, quantity_scrap: 0,
    }));
  };
  addSession("meeting", -1, "07:02", "08:27", [
    ["stop", "07:02", "07:04"], ["production", "07:04", "07:50", 500], ["setup", "07:50", "08:05"],
    ["stop", "08:05", "08:12"], ["production", "08:12", null, 200],
  ]);
  addSession("dev10", -2, "07:10", "10:46", [["setup", "07:10", "07:30"], ["production", "07:30", "10:46", 2600]]); // 216 of 240 min
  addSession("dev50", -3, "07:00", "09:00", [["setup", "07:00", "07:20"], ["production", "07:20", "09:00", 1300]]); // 120 of 240 min
  await upsert("sessions", labSessions, "id");
  await upsert("status_events", labEvents, "id");

  // In-app clock-ins: the first action of each worker-day (a few minutes before the first session).
  const seededSessions = await must(
    db.from("sessions").select("worker_id,started_at").in("worker_code_snapshot", [...WORKERS.map((w) => w[0])]),
    "sessions for clock-in",
  );
  const firstByDay = new Map();
  for (const s of seededSessions) {
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date(s.started_at));
    const k = `${s.worker_id}|${day}`;
    if (!firstByDay.has(k) || s.started_at < firstByDay.get(k)) firstByDay.set(k, s.started_at);
  }
  const allWorkerIds = [...floor.workers.map((w) => w.id), labWorker.id];
  await must(db.from("worker_attendance").delete().in("worker_id", allWorkerIds).eq("source", "app"), "attendance reset");
  const attendance = [...firstByDay.entries()].map(([k, first], i) => {
    const [worker_id, work_date] = k.split("|");
    return { worker_id, work_date, clock_in_at: new Date(Date.parse(first) - (3 + (i % 6)) * MIN).toISOString(), source: "app" };
  });
  attendance.push({ worker_id: labWorker.id, work_date: isoDate(-1), clock_in_at: israelAt(-1, "07:00"), source: "app" });
  await must(db.from("worker_attendance").insert(attendance), "attendance app");
  await upsert("worker_attendance", [-2, -3].map((day) => ({
    worker_id: labWorker.id, work_date: isoDate(day), clock_in_at: israelAt(day, "07:00"), clock_out_at: israelAt(day, "11:00"),
    source: "csv", external_id: `visual:9011:${isoDate(day)}`, import_batch: "visual-check-seed",
  })), "source,external_id");
  counts.worker_attendance = attendance.length + 2;
  await upsert("worker_hourly_rates", [...floor.workers, { id: labWorker.id }].map((w, i) => ({
    worker_id: w.id, hourly_rate: 42 + i * 3, effective_from: isoDate(-365),
  })), "worker_id,effective_from");

  // Supplier roles (G9/G10): Peresh is a subcontractor.
  await upsert("supplier_roles", [
    { supplier_code: 5001, role: "raw_material", origin_region: "local", updated_by: "visual-check-seed" },
    { supplier_code: 5002, role: "raw_material", origin_region: "import", updated_by: "visual-check-seed" },
    { supplier_code: 5003, role: "subcontractor", origin_region: "local", updated_by: "visual-check-seed" },
    { supplier_code: 5004, role: "raw_material", origin_region: "local", updated_by: "visual-check-seed" },
  ], "supplier_code");
  const { error: paperError } = await db.rpc("refresh_paper_item_catalog");
  if (paperError) throw new Error(`refresh_paper_item_catalog: ${paperError.message}`);
  // The procurement screen reads persisted invoice lines (B6), rebuilt after each BINA sync.
  const { error: linesError } = await db.rpc("refresh_procurement_invoice_lines");
  if (linesError) throw new Error(`refresh_procurement_invoice_lines: ${linesError.message}`);

  // Two import files (landed cost), created once.
  const existingFiles = await must(db.from("import_files").select("reference"), "import files read");
  const haveRef = new Set(existingFiles.map((f) => f.reference));
  const files = [
    { reference: "יבוא-2026-01 (דמה)", supplier_code: 5002, supplier_name: "גטר נייר (דמה)", incoterm: "FOB", origin_port: "Shanghai", paper_type: "כרומו", currency: "USD", fx_rate: 3.65, fx_date: isoDate(-60), total_tons: 24, order_date: isoDate(-75), status: "final",
      lines: [{ kind: "goods", stage: "final", amount: 21600, currency: "USD", fx_rate: 3.65 }, { kind: "freight", stage: "final", amount: 14200 }, { kind: "customs", stage: "final", amount: 3100 }, { kind: "deposit", amount: 5700 }] },
    { reference: "יבוא-2026-02 (דמה)", supplier_code: 5002, supplier_name: "גטר נייר (דמה)", incoterm: "CIF", origin_port: "Rotterdam", paper_type: "אופסט", currency: "EUR", fx_rate: 3.95, fx_date: isoDate(-20), total_tons: 18, order_date: isoDate(-30), status: "estimated",
      lines: [{ kind: "goods", amount: 15300, currency: "EUR", fx_rate: 3.95 }, { kind: "broker", amount: 1800 }] },
  ];
  for (const f of files.filter((x) => !haveRef.has(x.reference))) {
    const { lines, ...file } = f;
    const { error } = await db.rpc("save_import_file", { actor: userIds.purchasing, actor_role: "purchasing", file, lines });
    if (error) throw new Error(`save_import_file: ${error.message}`);
  }
  counts.import_files = files.length;

  // Quotes waiting for an answer (S3): 15 sent across the 5 reps + 4 with an outcome.
  const quoteDays = { repA: [-1, -2, -5], repB: [0, -3, -8], repC: [-4, -1, -1], repD: [-2, -6, -9], repE: [0, -1, -3] };
  const quotes = [];
  REP_KEYS.forEach((repKey, r) => {
    const own = customers.filter((c) => c.repKey === repKey);
    quoteDays[repKey].forEach((day, i) => {
      const c = own[i % own.length];
      quotes.push({
        id: uuid(`quote:${repKey}:${i}`), sales_user_id: userIds[repKey], client_ref: `bina:${c.code}`, customer_code: c.code,
        customer_name: c.name, quote_no: `Q-${8100 + r * 10 + i}`, description: TITLES[(r * 3 + i) % TITLES.length],
        amount: 2400 + r * 1150 + i * 730, currency: "ILS", sent_on: isoDate(day), status: "sent",
        status_changed_at: israelAt(day, "09:00"), source: "manual",
      });
    });
  });
  [["repA", "won"], ["repA", "lost"], ["repB", "won"], ["repC", "won"]].forEach(([repKey, status], i) => {
    const c = customers.find((x) => x.repKey === repKey);
    quotes.push({
      id: uuid(`quote:decided:${i}`), sales_user_id: userIds[repKey], client_ref: `bina:${c.code}`, customer_code: c.code,
      customer_name: c.name, quote_no: `Q-${8200 + i}`, description: TITLES[(i + 5) % TITLES.length], amount: 5200 + i * 900,
      currency: "ILS", sent_on: isoDate(-14 - i), status, status_changed_at: israelAt(-7 - i, "11:00"),
      lost_reason: status === "lost" ? "מחיר גבוה מהמתחרה" : null, source: "manual",
    });
  });
  await upsert("sales_quotes_manual", quotes, "id");

  // Employee complaints (H1): anonymous and named, mixed states. Created once (insert-only table rules).
  const complaintSpecs = [
    ["safety", "מגן הבטיחות במכונת החיתוך רופף כבר שבוע", true, null, "new"],
    ["conduct", "אחראי המשמרת מרים את הקול על עובדים חדשים", true, null, "received"],
    ["pay", "שעות נוספות של חודש נובמבר לא הופיעו בתלוש", false, ["רינה אלמוג", "0521234567", "9003"], "in_progress"],
    ["shifts", "סידור המשמרות מתפרסם מאוחר מדי ביום חמישי", false, ["משה קורן", "0549876543", null], "resolved"],
    ["equipment", "חסרות כפפות מתאימות בתחנת הלמינציה", true, null, "resolved"],
    ["other", "המזגן בחדר האוכל לא עובד", true, null, "new"],
    ["safety", "רצפה חלקה ליד מכונת האופסט אחרי ניקוי", false, ["דוד ישראלי", "0501112233", "9002"], "received"],
    ["conduct", "הערות לא נעימות בקבוצת הוואטסאפ של המשמרת", true, null, "in_progress"],
    ["pay", "לא קיבלתי החזר נסיעות על אוקטובר", false, ["אנה סמירנוב", "0533334444", "9006"], "new"],
    ["shifts", "בקשה לא לשבץ אותי במשמרת לילה בגלל לימודים", false, ["עדי שושן", "0587778888", "9007"], "resolved"],
    ["equipment", "המלגזה מצפצפת ולא נטענת עד הסוף", true, null, "received"],
    ["other", "אין מספיק מקומות חניה לעובדי משמרת בוקר", true, null, "new"],
  ];
  const refChars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const refFor = (i) => { const h = crypto.createHash("sha256").update(`complaint:${i}`).digest(); const c = (k) => refChars[h[k] % refChars.length]; return `${c(0)}${c(1)}${c(2)}${c(3)}-${c(4)}${c(5)}${c(6)}${c(7)}`; };
  const existingComplaints = await must(db.from("employee_complaints").select("public_ref"), "complaints read");
  const haveComplaint = new Set(existingComplaints.map((c) => c.public_ref));
  const workerByCode = Object.fromEntries(floor.workers.map((w) => [w.code, w.id]));
  for (const [i, [category, description, anonymous, who, target]] of complaintSpecs.entries()) {
    const public_ref = refFor(i);
    if (haveComplaint.has(public_ref)) continue;
    const row = { public_ref, category, description, is_anonymous: anonymous };
    if (!anonymous) Object.assign(row, { contact_name: who[0], contact_phone: who[1], worker_code_entered: who[2], worker_id: who[2] ? workerByCode[who[2]] ?? null : null });
    const [created] = await must(db.from("employee_complaints").insert(row).select("id"), "complaint insert");
    const step = async (args) => { const { error } = await db.rpc("update_employee_complaint", { p_complaint_id: created.id, p_actor: userIds.admin, ...args }); if (error) throw new Error(`complaint ${public_ref}: ${error.message}`); };
    if (target !== "new") await step({ p_action: "receive" });
    if (target === "in_progress" || target === "resolved") await step({ p_action: "status", p_to_status: "in_progress", p_note: "בבדיקה מול מנהל המשמרת" });
    if (target === "resolved") await step({ p_action: "status", p_to_status: "resolved", p_note: "טופל ונמסר מענה" });
  }
  counts.employee_complaints = complaintSpecs.length;

  // V1.11: a customer known only from BINA documents (no client-index row) and a local customer,
  // both handled by rep A, next to the client-index customers above.
  await upsert("bina_dfhazmrashi", [{
    bina_id: "91090", source_updated_at: ago(15 * MIN), synced_at: ago(10 * MIN),
    data: { MisparDFHazmana: 91090, ShemLako: "סדנת הכריכה הקטנה (דמה)", KodLako: 7090, Koteret: "חוברות הדרכה", HazmanatLako: "PO-1090",
      Status: "8", Status1: "8 . בדפוס", Kamut: 400, TarikRishum: binaDate(-12, 9), TarikKabala: binaDate(-12, 9), TarikAspaka: binaDate(6),
      Soken: "", MhirLako: 3200, MhirSofi: 3200, Sent2Prod: 1, MeusharLeYetsor: 1 },
  }], "bina_id");
  const docRef = "bina:7090";
  const docActive = await must(db.from("sales_account_assignments").select("id").eq("client_ref", docRef).is("valid_to", null), "doc assignment read");
  if (docActive.length === 0) {
    await must(db.from("sales_account_assignments").insert({ client_ref: docRef, customer_code: 7090, sales_user_id: userIds.repA, account_manager_name: PEOPLE.repA.full_name,
      ownership_source: "manual", ownership_confidence: "exact", reason: "visual_check_seed" }), "doc assignment insert");
  }
  const localId = uuid("local-client:repA");
  const localExists = await must(db.from("pending_bina_clients").select("id").eq("id", localId), "local client read");
  if (localExists.length === 0) {
    await must(db.from("pending_bina_clients").insert({ id: localId, customer_name: "קפה הפינה החדשה (דמה)", customer_group: "עסקים", status: "פעיל",
      city: "חיפה", contact_person: "מנהלת המקום", phone: "04-0000000", created_by_sales_user: userIds.repA, sync_status: "pending" }), "local client insert");
  }
}

// Customers out of touch for the לחידוש קשר view (spec §4.6): 3–6 months (attention), 6+ months (dormant) and
// never (unknown), across three reps. Their only contact is old, so they never move into "active" on a rerun.
const DORMANT_CUSTOMERS = [
  { code: 7201, name: "דפוס הגליל העליון", repKey: "repA", daysAgo: 120 },
  { code: 7202, name: "סטודיו קו ונייר", repKey: "repA", daysAgo: 230 },
  { code: 7203, name: "מרכז הספורט עמק", repKey: "repA", daysAgo: null },
  { code: 7204, name: "עמותת אור לנוער", repKey: "repC", daysAgo: 150 },
  { code: 7205, name: "גלריה בנמל", repKey: "repC", daysAgo: 260 },
  { code: 7206, name: "קפה ברחוב הראשי", repKey: "repB", daysAgo: 100 },
];

async function seedDormantCustomers(userIds) {
  await upsert(
    "bina_client_index",
    DORMANT_CUSTOMERS.map((c) => ({
      customer_code: c.code,
      customer_name: c.name,
      customer_group: "עסקים",
      status: "פעיל",
      bookkeeping_no: `VB-${c.code}`,
      salesperson: PEOPLE[c.repKey].full_name,
      opened_at: isoDate(-700),
      source_filename: "visual-check-seed.xlsx",
      source_updated_at: ago(3 * DAY),
    })),
    "customer_code",
  );
  const refs = DORMANT_CUSTOMERS.map((c) => `bina:${c.code}`);
  const active = await must(
    db.from("sales_account_assignments").select("id,client_ref").in("client_ref", refs).is("valid_to", null),
    "dormant assignments read",
  );
  const activeByRef = new Map(active.map((a) => [a.client_ref, a.id]));
  for (const c of DORMANT_CUSTOMERS) {
    const row = {
      client_ref: `bina:${c.code}`,
      customer_code: c.code,
      sales_user_id: userIds[c.repKey],
      account_manager_name: PEOPLE[c.repKey].full_name,
      ownership_source: "bina_index",
      ownership_confidence: "exact",
      reason: "visual_check_seed",
    };
    const id = activeByRef.get(row.client_ref);
    if (id) await must(db.from("sales_account_assignments").update(row).eq("id", id), "dormant assignment update");
    else await must(db.from("sales_account_assignments").insert(row), "dormant assignment insert");
  }
  await upsert(
    "sales_activity_logs",
    DORMANT_CUSTOMERS.filter((c) => c.daysAgo !== null).map((c) => ({
      id: uuid(`dormant-activity:${c.code}`),
      event_type: "call",
      event_at: new Date(TODAY_UTC - c.daysAgo * DAY + 10 * 3_600_000).toISOString(),
      salesperson: PEOPLE[c.repKey].full_name,
      sales_user_id: userIds[c.repKey],
      customer_name: c.name,
      customer_code: String(c.code),
      contact_person: "מנהל/ת הרכש",
      raw_note: "שיחת היכרות, ביקשו לחזור אליהם בהמשך השנה",
      status: "done",
      source: "manual",
      currency: "ILS",
      contact_occurred: true,
      portal_submitted_at: new Date(TODAY_UTC - c.daysAgo * DAY + 18 * 3_600_000).toISOString(),
    })),
    "id",
  );
  counts.dormant_customers = DORMANT_CUSTOMERS.length;
}


// ---------------------------------------------------------------- dashboard history (opt-in)
// `--dashboard-history`: 24 months of BINA customer invoices (36 customers), 12 months of work-order intake,
// 24 months of supplier invoice lines (10 suppliers) and 6 months of older sales activity, so the admin home
// dashboard (/admin) has trends, a year-over-year comparison and realistic rankings. Invented, deterministic
// (own PRNG, so the base seed above is unchanged), idempotent (fixed ids / natural keys).
const HISTORY_CUSTOMERS = [
  "דפוס אקדמי ירושלים", "רשת סופר השכונה", "קיבוץ גבעת הזיתים", "הוצאת מגדלור", "מועצה אזורית עמק השקמה",
  "בית חולים הגליל (דמה)", "רשת פארם בריא", "אוניברסיטת החוף", "חברת ביטוח אמנה", "בנק הערים (דמה)",
  "מותג אופנה תכלת", "יבואן יינות הגפן",
];
const HISTORY_SUPPLIERS = [
  { code: 5005, name: "דיו והדפסה בע״מ (דמה)" },
  { code: 5006, name: "פלטות אור (דמה)" },
  { code: 5007, name: "קרטונים הצפון (דמה)" },
  { code: 5008, name: "הובלות הדרך המהירה (דמה)" },
  { code: 5009, name: "כריכיית המרכז, קבלן משנה (דמה)" },
  { code: 5010, name: "נייר ים תיכון יבוא (דמה)" },
];
const HISTORY_ITEMS = [
  { code: "INK-CMYK", name: "דיו אופסט CMYK", unit: "ק\"ג", price: [38, 52], supplier: 5005 },
  { code: "PLT-CTP", name: "פלטת CTP 745x605", unit: "יח׳", price: [21, 27], supplier: 5006 },
  { code: "BOX-E", name: "קרטון גלי E למשלוח", unit: "יח׳", price: [2.1, 3.4], supplier: 5007 },
  { code: "TRN-LOC", name: "הובלה מקומית", unit: "נסיעה", price: [380, 620], supplier: 5008 },
  { code: "BND-HC", name: "כריכה קשה, עבודת קבלן", unit: "יח׳", price: [6.5, 9.5], supplier: 5009 },
  { code: "PAP-CR115", name: "נייר כרומו 115 גרם יבוא", unit: "ק\"ג", price: [4.4, 5.6], supplier: 5010 },
];
// Seasonality of a printing house (index 0 = January): holidays, school year, year-end calendars.
const SEASON = [0.86, 0.94, 1.14, 1.06, 0.98, 1.05, 0.9, 0.8, 1.2, 0.92, 1.04, 1.16];

async function seedDashboardHistory(customers, userIds) {
  const r = rng(20261212);
  const rpick = (list) => list[Math.floor(r() * list.length)];
  const rbetween = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
  const [ty, tm, td] = jerusalemToday.split("-").map(Number);
  const monthStart = (offset) => new Date(Date.UTC(ty, tm - 1 + offset, 1));
  const dayOffsetOf = (at) => Math.round((at.getTime() - TODAY_UTC) / DAY);

  // Customers: the base 24 plus 12, all in the client index (the dashboard links to /sales/clients/bina:<code>).
  const extra = HISTORY_CUSTOMERS.map((name, i) => ({ code: 7101 + i, name, repKey: REP_KEYS[i % REP_KEYS.length], repName: PEOPLE[REP_KEYS[i % REP_KEYS.length]].full_name }));
  await upsert("bina_client_index", extra.map((c, i) => ({
    customer_code: c.code, customer_name: c.name, customer_group: i % 2 ? "עסקים" : "מוסדות", status: "פעיל",
    bookkeeping_no: `VB-${c.code}`, salesperson: c.repName, opened_at: isoDate(-900 + i * 17),
    source_filename: "visual-check-seed.xlsx", source_updated_at: ago(3 * DAY),
  })), "customer_code");
  const all = [...customers, ...extra];
  // A few large accounts carry most of the revenue (Pareto), the long tail orders occasionally.
  const weight = all.map((_, i) => (i % 9 === 0 ? 9 : i % 5 === 0 ? 4 : i % 3 === 0 ? 2 : 1));
  const totalWeight = weight.reduce((a, b) => a + b, 0);
  const pickCustomer = () => {
    let x = r() * totalWeight;
    for (let i = 0; i < all.length; i++) if ((x -= weight[i]) < 0) return all[i];
    return all[all.length - 1];
  };

  // Customer invoices: 24 months back to the start of this month, this month up to yesterday.
  const invoices = [];
  let invoiceNo = 50001;
  for (let offset = -23; offset <= 0; offset++) {
    const start = monthStart(offset);
    const days = offset === 0 ? Math.max(0, td - 1) : new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
    const growth = offset <= -12 ? 0.88 : 1;
    const count = Math.round(42 * SEASON[start.getUTCMonth()] * growth * (days / 30));
    for (let k = 0; k < count; k++) {
      const at = new Date(start.getTime() + rbetween(0, Math.max(0, days - 1)) * DAY);
      const day = dayOffsetOf(at);
      const c = pickCustomer();
      const subtotal = Math.round((rbetween(9, 60) * 500 + rbetween(0, 499)) * (c.code % 9 === 0 ? 1.8 : 1));
      // Older invoices are almost all paid; the last ~3 months are a mix (the open-debt estimate).
      const paid = day < -110 ? r() < 0.985 : day < -60 ? r() < 0.75 : r() < 0.35;
      const terms = rpick([30, 45, 60, 60, 90]);
      invoices.push({ no: invoiceNo++, year: at.getUTCFullYear(), customer: c, day, subtotal, paid, terms });
    }
  }
  await upsert("bina_heshbonitrashi", invoices.map((v) => ({
    bina_id: `${v.no}:${v.year}`,
    synced_at: ago(10 * MIN),
    data: {
      MisparHeshbonit: v.no, ShnatAvoda: v.year, KodLako: v.customer.code, ShemLako: v.customer.name,
      TarikHeshbonit: binaDate(v.day, 11), TarikPiraon: binaDate(v.day + v.terms), MisparHazmana: null,
      SahSofi: v.subtotal, Mam: Math.round(v.subtotal * 0.18), SahhacolSofi: Math.round(v.subtotal * 1.18),
      Soken: v.customer.repName ?? "", Shulam: v.paid ? "1" : "0", MatbeaMatah: "ILS",
    },
  })), "bina_id", { chunk: 500 });

  // Work-order intake for the 12 months before the base seed's open orders: all shipped (closed).
  const orders = [];
  let orderNo = 92001;
  for (let offset = -12; offset <= -1; offset++) {
    const start = monthStart(offset);
    const days = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
    const count = Math.round(36 * SEASON[start.getUTCMonth()]);
    for (let k = 0; k < count; k++) {
      const received = dayOffsetOf(new Date(start.getTime() + rbetween(0, days - 1) * DAY));
      if (received > -30) continue; // keep the base seed's last month as it is
      const c = pickCustomer();
      const quantity = rpick([250, 500, 1000, 2000, 3000, 5000]);
      const price = Math.round(quantity * (0.8 + r() * 4));
      orders.push({
        bina_id: String(orderNo),
        source_updated_at: ago(20 * DAY),
        synced_at: ago(10 * MIN),
        data: {
          MisparDFHazmana: orderNo++, ShemLako: c.name, KodLako: c.code, Koteret: rpick(TITLES), HazmanatLako: `PO-H${orderNo}`,
          Status: "16", Status1: "16 . נשלח", Kamut: quantity,
          TarikRishum: binaDate(received, 9), TarikKabala: binaDate(received, 9), TarikAspaka: binaDate(received + rbetween(5, 14)),
          Soken: c.repName ?? "", MhirLako: price, MhirSofi: price, Sent2Prod: 1, MeusharLeYetsor: 1,
        },
      });
    }
  }
  await upsert("bina_dfhazmrashi", orders, "bina_id", { chunk: 500 });

  // Supplier invoices: 24 months, the base 4 suppliers plus 6 (ink, plates, boxes, transport, subcontractor, import).
  const supplierList = [...SUPPLIERS, ...HISTORY_SUPPLIERS];
  const itemsFor = (code) => {
    const own = HISTORY_ITEMS.filter((item) => item.supplier === code);
    return own.length ? own : ITEMS;
  };
  const headers = [];
  const lines = [];
  let record = 890001;
  let supplierInvoice = 4101;
  for (let offset = -23; offset <= 0; offset++) {
    const start = monthStart(offset);
    const days = offset === 0 ? Math.max(1, td - 1) : new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
    const count = Math.max(1, Math.round(11 * SEASON[start.getUTCMonth()] * (days / 30)));
    for (let k = 0; k < count; k++) {
      const supplier = supplierList[k % supplierList.length === 0 ? rbetween(0, 3) : rbetween(0, supplierList.length - 1)];
      const day = dayOffsetOf(new Date(start.getTime() + rbetween(0, days - 1) * DAY));
      const year = Number(binaDate(day).slice(0, 4));
      const no = supplierInvoice++;
      let subtotal = 0;
      const lineCount = rbetween(1, 4);
      for (let j = 0; j < lineCount; j++) {
        const item = rpick(itemsFor(supplier.code));
        const quantity = item.unit === "מטר" ? rbetween(4, 30) * 500 : item.unit === "נסיעה" ? rbetween(1, 6) : rbetween(10, 120) * 25;
        const price = Math.round((item.price[0] + r() * (item.price[1] - item.price[0])) * 100) / 100;
        const total = Math.round(quantity * price * 100) / 100;
        subtotal += total;
        lines.push({
          bina_id: String(record),
          synced_at: ago(10 * MIN),
          data: {
            RecordID: record++, KodSug: no, ShnatAvoda: year, KodSapak: supplier.code, KodParit: item.code, TeorParit: item.name,
            Yehida: item.unit, Kamut: quantity, Mhir: price, Sahacol: total, Matbea: "ILS", MisparTovin: 9900 + no, Shura: j + 1,
          },
        });
      }
      headers.push({
        bina_id: `${no}:${year}:${supplier.code}`,
        synced_at: ago(10 * MIN),
        data: {
          MisparHeshSapak: no, ShnatAvoda: year, KodSapak: supplier.code, ShemSapak: supplier.name, Tarik: binaDate(day, 10),
          TarikPiraon: binaDate(day + 45), SahSofi: Math.round(subtotal * 100) / 100, Mam: Math.round(subtotal * 18) / 100,
          SahhacolSofi: Math.round(subtotal * 118) / 100, MatbeaMatah: "ILS", Email: `billing${supplier.code}@supplier.test`,
        },
      });
    }
  }
  await upsert("bina_heshsapakrashi", headers, "bina_id", { chunk: 500 });
  await upsert("bina_heshsapaknigrar", lines, "bina_id", { chunk: 500 });
  const { error: linesError } = await db.rpc("refresh_procurement_invoice_lines");
  if (linesError) throw new Error(`refresh_procurement_invoice_lines: ${linesError.message}`);

  // Sales activity before the base seed's 5 weeks: closed outcomes only (no extra overdue follow-ups).
  const activity = [];
  const outcomes = [["call", "done"], ["call", "done"], ["meeting", "done"], ["email", "done"], ["sale", "won"], ["call", "lost"], ["meeting", "won"]];
  for (let day = -180; day <= -40; day++) {
    const weekday = new Date(TODAY_UTC + day * DAY).getUTCDay();
    if (weekday === 5 || weekday === 6) continue;
    const perDay = rbetween(0, 3);
    for (let k = 0; k < perDay; k++) {
      const c = pickCustomer();
      const repKey = c.repKey ?? rpick(REP_KEYS);
      const [event_type, status] = rpick(outcomes);
      activity.push({
        id: uuid(`activity-history:${day}:${k}`),
        event_type,
        event_at: new Date(TODAY_UTC + day * DAY + rbetween(8, 17) * 3_600_000).toISOString(),
        salesperson: PEOPLE[repKey].full_name,
        sales_user_id: userIds[repKey],
        customer_name: c.name,
        customer_code: String(c.code),
        contact_person: rpick(["רכז רכש", "מנהלת שיווק", "מנכ\"ל", "אחראית הפקה"]),
        raw_note: status === "won" ? "נסגרה הזמנה" : status === "lost" ? "ההצעה לא אושרה" : "שיחת מעקב שגרתית",
        status,
        source: "manual",
        currency: "ILS",
        actual_revenue: status === "won" ? rbetween(1500, 40000) : null,
        contact_occurred: true,
        portal_submitted_at: new Date(TODAY_UTC + day * DAY + 18 * 3_600_000).toISOString(),
      });
    }
  }
  await upsert("sales_activity_logs", activity, "id", { chunk: 500 });
  console.log(`dashboard history: ${invoices.length} customer invoices (${all.length} customers), ${orders.length} work orders, ${headers.length} supplier invoices / ${lines.length} lines, ${activity.length} sales activities`);
  return { invoices: invoices.length, orders: orders.length };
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
await seedDormantCustomers(userIds);
await seedMeetingFeatures(userIds, floor, customers);
const history = args.includes("--dashboard-history") ? await seedDashboardHistory(customers, userIds) : { invoices: 0, orders: 0 };
await seedSyncHealth([
  { source: "DFHazmRashi", storage: "bina_dfhazmrashi", count: orders.length + history.orders },
  { source: "DFShelita", storage: "bina_dfshelita", count: bina.shelita },
  { source: "HeshbonitRashi", storage: "bina_heshbonitrashi", count: bina.invoices + history.invoices },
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
