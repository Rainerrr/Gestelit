import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { clientIpFromHeaders } from "@/lib/auth/client-ip";
import { parseClockInCorrection } from "@/lib/labor/clock-in-correction";
import { deviationNotificationText, groupByWorkDate } from "@/lib/labor/reconciliation";
import { floorStateLabel, FLOOR_STATES, type SalesJobRow } from "@/lib/sales/floor-state";
import { defaultPaperRange, paperRangeEvidence } from "@/lib/paper/summary";
import { ensureRangeOpening, procurementRangeFromResult, PROCUREMENT_TOOL_NAMES } from "@/lib/ai/procurement-answer-guards";
import { createInMemoryMemoryStore } from "@/lib/ai/memory/store";
import { createMemoryService } from "@/lib/ai/memory/service";
import { openMemoryTurn, MEMORY_SOURCE } from "@/lib/ai/memory/chat-hooks";
import { aiSourceLabel } from "@/lib/ai/source-labels";

const ROOT = path.resolve(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");
const USER = "11111111-1111-4111-8111-111111111111";

describe("client IP for rate limits", () => {
  const headers = (values: Record<string, string>) => new Headers(values);
  it("ignores the caller-controlled leftmost X-Forwarded-For entry", () => {
    const a = clientIpFromHeaders(headers({ "x-forwarded-for": "1.1.1.1, 198.51.100.7" }));
    const b = clientIpFromHeaders(headers({ "x-forwarded-for": "2.2.2.2, 198.51.100.7" }));
    expect(a).toBe("198.51.100.7");
    expect(b).toBe(a);
  });
  it("prefers the Cloudflare header, then X-Real-IP, then unknown", () => {
    expect(clientIpFromHeaders(headers({ "cf-connecting-ip": "203.0.113.5", "x-forwarded-for": "9.9.9.9, 10.0.0.1" }))).toBe("203.0.113.5");
    expect(clientIpFromHeaders(headers({ "x-real-ip": "203.0.113.9" }))).toBe("203.0.113.9");
    expect(clientIpFromHeaders(headers({}))).toBe("unknown");
  });
  it("is used by the complaint and sales login limiters", () => {
    expect(read("lib/complaints/rate-limit.ts")).toContain("clientIp");
    expect(read("lib/auth/sales-login-rate-limit.ts")).toContain("clientIp");
    expect(read("lib/complaints/rate-limit.ts")).not.toMatch(/split\(","\)\[0\]/);
  });
});

describe("worker login and clock-in", () => {
  it("does not record the clock-in from the code-only login", () => {
    const login = read("app/api/workers/login/route.ts");
    expect(login).not.toContain("recordAppClockIn");
    expect(read("app/api/sessions/route.ts")).toContain("recordAppClockIn");
  });
  it("returns an explicit column list without HR fields", () => {
    const workers = read("lib/data/workers.ts");
    const match = /WORKER_PUBLIC_COLUMNS = "([^"]+)"/.exec(workers);
    expect(match?.[1]).toBeTruthy();
    expect(match?.[1]).not.toContain("external_hr_id");
    expect(workers).toContain(".select(WORKER_PUBLIC_COLUMNS)");
  });
  it("validates an HR clock-in correction", () => {
    const ok = parseClockInCorrection({ workerId: USER, workDate: "2026-12-08", time: "06:45", note: "שכח לסמן" });
    expect(ok).toEqual({ ok: true, value: { workerId: USER, workDate: "2026-12-08", time: "06:45", note: "שכח לסמן" } });
    expect(parseClockInCorrection({ workerId: "x", workDate: "2026-12-08", time: "06:45", note: "ab" })).toEqual({ ok: false, error: "INVALID_WORKER" });
    expect(parseClockInCorrection({ workerId: USER, workDate: "08/12/2026", time: "06:45", note: "ab" })).toEqual({ ok: false, error: "INVALID_DATE" });
    expect(parseClockInCorrection({ workerId: USER, workDate: "2026-12-08", time: "25:00", note: "ab" })).toEqual({ ok: false, error: "INVALID_TIME" });
    expect(parseClockInCorrection({ workerId: USER, workDate: "2026-12-08", time: "06:45", note: " " })).toEqual({ ok: false, error: "CLOCK_IN_NOTE_REQUIRED" });
  });
});

describe("attendance deviation notification (Q1)", () => {
  it("carries only the date and a count, never a name or minutes", () => {
    const text = deviationNotificationText("2026-12-08", 3, 50);
    expect(text.title).toBe("סטיות נוכחות לבדיקה");
    expect(text.message).toBe("08.12.2026: 3 ימי עבודה מעל סף ההתראה (50%). הפרטים במסך הנוכחות.");
    expect(deviationNotificationText("2026-12-08", 1, 50).message).toContain("יום עבודה אחד");
    expect(read("lib/data/attendance-reconciliation.ts")).not.toContain("worker_name}");
  });
  it("groups alerting rows into one notification per day", () => {
    const groups = groupByWorkDate([
      { work_date: "2026-12-07", worker_id: "a" },
      { work_date: "2026-12-08", worker_id: "a" },
      { work_date: "2026-12-07", worker_id: "b" },
    ]);
    expect([...groups.keys()]).toEqual(["2026-12-07", "2026-12-08"]);
    expect(groups.get("2026-12-07")?.map((row) => row.worker_id)).toEqual(["a", "b"]);
  });
});

describe("scheduled floor state", () => {
  const row = (patch: Partial<SalesJobRow>) =>
    ({ floor_state: "scheduled", floor_station: null, completed_good: null, planned_quantity: null, ...patch }) as SalesJobRow;
  it("is a known state with a Hebrew label showing the Israel release date", () => {
    expect(FLOOR_STATES).toContain("scheduled");
    // 22:30 UTC on 14 Dec is already 15 Dec in Israel.
    expect(floorStateLabel(row({ release_at: "2026-12-14T22:30:00Z" }))).toBe("מתוכנן לשחרור לרצפה ב-15 בדצמבר 2026");
    expect(floorStateLabel(row({ release_at: null }))).toBe("מתוכנן לשחרור לרצפה בתאריך מאוחר יותר");
  });
  it("is explained to the sales AI", () => {
    expect(read("lib/ai/query/plan.ts")).toContain("scheduled = released with a later start date");
    expect(read("lib/data/sales-jobs.ts")).toContain('"release_at"');
  });
});

describe("paper answers state their range (Q8)", () => {
  it("uses the Israel business date for the default", () => {
    // 23:30 UTC on 31 Dec 2026 is already 1 Jan 2027 in Israel.
    expect(defaultPaperRange(new Date("2026-12-31T23:30:00Z"))).toEqual({ from: "2023-01-01", to: "2027-01-01" });
  });
  it("returns a label and a default note that the range guard reads", () => {
    const range = paperRangeEvidence({}, { from: "2022-01-01", to: "2026-12-09" });
    expect(range.label).toBe("1 בינואר 2022 עד 9 בדצמבר 2026");
    expect(range.note).toContain("ברירת מחדל לנייר");
    expect(paperRangeEvidence({ from: "2026-01-01", to: "2026-06-30" }, { from: "2026-01-01", to: "2026-06-30" }).note).toBe("טווח שנבחר בשאלה או במסך");
    expect(PROCUREMENT_TOOL_NAMES.has("get_paper_analysis")).toBe(true);
    const evidence = procurementRangeFromResult("get_paper_analysis", { range });
    expect(evidence?.label).toBe(range.label);
    expect(ensureRangeOpening("קנינו 12 טון כרומו מט.", [evidence!])).toMatch(/^\*\*טווח הנתונים: 1 בינואר 2022 עד 9 בדצמבר 2026\*\* \(ברירת מחדל לנייר/);
  });
});

describe("memory turns are not marked missing data", () => {
  it("reports used() after a write or a successful read, not after a miss", async () => {
    const service = createMemoryService(createInMemoryMemoryStore());
    const turn = await openMemoryTurn({ userId: USER, source: "chat", text: "תזכור", service });
    expect(turn.used()).toBe(false);
    await turn.runJson("memory_read", { title: "אין כזה" });
    expect(turn.used()).toBe(false);
    await turn.runJson("memory_write", { title: "הבימה", append: "מעדיפים משלוח בבוקר" });
    expect(turn.used()).toBe(true);
    expect(turn.written).toContain("הבימה");
  });
  it("cites the memory with a Hebrew label and skips the missing-data downgrade", () => {
    expect(aiSourceLabel(MEMORY_SOURCE)).toBe("הזיכרון שלי");
    const orchestrator = read("lib/ai/chat-orchestrator.ts");
    expect(orchestrator).toContain('normalized.confidence = memoryUsed ? "inferred" : "missing_data"');
    expect(read("lib/data/sales-chat.ts")).toContain("!memory.used()");
  });
  it("forgetting a page removes its title from the audit", async () => {
    const store = createInMemoryMemoryStore();
    const service = createMemoryService(store);
    const actor = { userId: USER, source: "chat" as const };
    await service.write(actor, { title: "דני כהן", append: "לקוח חשוב" });
    await service.forget(actor, { title: "דני כהן" });
    expect(store.events.some((event) => event.pageTitle === "דני כהן")).toBe(false);
    await service.write(actor, { title: "ספק נייר", append: "מחיר טוב" });
    await service.wipe(actor);
    expect(store.events.some((event) => event.pageTitle !== null)).toBe(false);
  });
});

describe("review fix migrations", () => {
  const sql = read("supabase/migrations/20261210200000_review_security_fixes.sql");
  it("locks notifications to the service role", () => {
    expect(sql).toContain("REVOKE ALL ON public.notifications FROM PUBLIC, anon, authenticated;");
    expect(sql).toMatch(/CREATE POLICY "Allow all for service role" ON public\.notifications\s+FOR ALL TO service_role/);
  });
  it("keeps HR rows when a worker is deleted", () => {
    for (const table of ["worker_attendance", "worker_hourly_rates", "attendance_reconciliations"])
      expect(sql).toMatch(new RegExp(`ALTER TABLE public\\.${table}[\\s\\S]*?ON DELETE RESTRICT`));
    expect(read("lib/data/admin-management.ts")).toContain('throwAdminError("WORKER_HAS_HR_RECORDS", 409)');
  });
});
