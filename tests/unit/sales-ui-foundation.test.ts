import { describe, expect, it } from "vitest";
import * as fmt from "@/lib/sales/format";
import { closeOverlayHref, newClientHref, pageParam, readOverlay, reportHref } from "@/lib/sales/overlay-links";
import { applyFilterPatch, parseFilters, type FilterSchema } from "@/lib/sales/url-state";
import { customerIdentity, periodParams, summarizeRows, toActivityView } from "@/lib/sales/data/activity";
import { classifyDue } from "@/lib/sales/data/jobs";
import { canEditActivity, canSeeMoney, isManager } from "@/lib/sales/permissions";
import { activityScopeOptions, OUTCOMES, outcomeLabel } from "@/lib/sales/labels";
import { activeNavKey, bottomTabs, navItems } from "@/components/sales/ui/nav-config";

describe("sales format (H15)", () => {
  it("formats money as '12,400 ₪' without bidi marks or '(ILS)'", () => {
    expect(fmt.money(12400)).toBe("12,400 ₪");
    expect(fmt.money(null)).toBe("—");
    expect(fmt.money(12400, "ILS")).not.toContain("ILS");
    expect(fmt.moneyCompact(103_400)).toBe("103K ₪");
    expect(fmt.moneyCompact(1_250_000)).toBe("1.3M ₪");
  });

  it("formats dates d.m.yyyy and job numbers without separators", () => {
    expect(fmt.date("2026-12-09")).toBe("9.12.2026");
    expect(fmt.date("2026-12-09T08:42:00Z")).toBe("9.12.2026");
    expect(fmt.time("2026-12-09T08:42:00Z")).toBe("10:42");
    expect(fmt.jobNo(91040)).toBe("91040");
    expect(fmt.customerCode(7016)).toBe("7016");
  });

  it("relative dates under 7 days, full date beyond", () => {
    const now = new Date("2026-12-09T10:00:00Z");
    expect(fmt.relative("2026-12-09T08:42:00Z", now)).toBe("היום 10:42");
    expect(fmt.relative("2026-12-08", now)).toBe("אתמול");
    expect(fmt.relative("2026-12-06", now)).toBe("לפני 3 ימים");
    expect(fmt.relative("2026-11-20", now)).toBe("20.11.2026");
    expect(fmt.dayHeader("2026-12-07", now)).toBe("יום שני 7.12");
  });

  it("drops the numeric BINA status prefix and builds touch labels", () => {
    expect(fmt.binaStatusLabel("17 . מבוטלת")).toBe("מבוטלת");
    expect(fmt.binaStatusLabel("בתהליך")).toBe("בתהליך");
    expect(fmt.touchLabel("call", 3)).toBe("שיחה 3");
    expect(fmt.touchLabel("email")).toBe("מייל");
  });
});

describe("overlay links (§2.2)", () => {
  it("opens the report on the current route and closes back to it", () => {
    const href = reportHref("/sales/clients?q=גל", { client: "bina:7016", resolves: "f1" });
    // q collides with the ask overlay's q, so the page's value is parked as pg_q while the overlay is open.
    expect(href).toBe("/sales/clients?pg_q=%D7%92%D7%9C&report=1&client=bina%3A7016&resolves=f1");
    expect(closeOverlayHref(href)).toBe("/sales/clients?q=%D7%92%D7%9C");
  });

  it("parks colliding page params while the overlay is open and restores them", () => {
    const href = reportHref("/sales/activity?client=bina:1&period=month", { client: "bina:2" });
    const params = new URLSearchParams(href.split("?")[1]);
    expect(params.get("client")).toBe("bina:2");
    expect(pageParam(params, "client")).toBe("bina:1");
    expect(pageParam(params, "period")).toBe("month");
    const closed = new URLSearchParams(closeOverlayHref(href).split("?")[1]);
    expect(closed.get("client")).toBe("bina:1");
    expect(closed.has("report")).toBe(false);
  });

  it("one overlay at a time", () => {
    const href = newClientHref("דפוס", reportHref("/sales", { client: "bina:1" }));
    const params = new URLSearchParams(href.split("?")[1]);
    expect(readOverlay(params)).toEqual({ kind: "newClient", params: { name: "דפוס", back: null } });
    expect(params.has("report")).toBe(false);
  });
});

describe("url filters", () => {
  const schema = {
    period: { kind: "enum", values: ["today", "week", "month"], default: "week" },
    page: { kind: "number", default: 1 },
    logger: { kind: "list" },
    from_ai: { kind: "boolean" },
  } satisfies FilterSchema;

  it("parses with defaults and omits defaults when writing", () => {
    expect(parseFilters(schema, new URLSearchParams("period=bogus&logger=a,b"))).toEqual({ period: "week", page: 1, logger: ["a", "b"], from_ai: false });
    expect(applyFilterPatch(schema, new URLSearchParams("period=month&page=3"), { period: "week" }, { resetKeys: ["page"] })).toBe("");
  });
});

describe("activity adapter", () => {
  it("maps period chips and client refs to the API contract", () => {
    expect(periodParams("90d")).toEqual({ period: "90" });
    expect(periodParams("custom", "2026-11-01", "2026-11-30")).toEqual({ period: "custom", dateFrom: "2026-11-01", dateTo: "2026-11-30" });
    expect(customerIdentity("bina:7016")).toEqual({ customer_code: "7016" });
    expect(customerIdentity("local:abc")).toEqual({ local_client_id: "abc" });
    expect(() => customerIdentity("name:foo")).toThrow();
  });

  it("normalises feed, profile and raw rows", () => {
    const view = toActivityView({
      id: "1", event_at: "2026-12-09T08:00:00Z", event_type: "call", status: "follow_up", customer_code: 7016,
      customer_name: "גליל", raw_note: "x", salesperson: "רוני", sales_user_id: "u1", metadata: { quickOutcome: "no_answer" },
    });
    expect(view.clientRef).toBe("bina:7016");
    expect(view.loggerName).toBe("רוני");
    expect(view.outcome).toBe("no_answer");
    const summary = summarizeRows([view], 1);
    expect(summary).toMatchObject({ total: 1, byType: { call: 1 }, byOutcome: { no_answer: 1 }, exact: true, source: "rows" });
  });

  it("classifies job due dates", () => {
    expect(classifyDue({ is_open: true, is_late: true, is_due_today: false, due_date: null, due_at: null })).toBe("late");
    expect(classifyDue({ is_open: false, is_late: true, is_due_today: false, due_date: null, due_at: null })).toBeNull();
    expect(classifyDue({ is_open: true, is_late: false, is_due_today: false, due_date: "2999-01-01", due_at: null })).toBe("upcoming");
  });
});

describe("roles (§6) and navigation (§2.1)", () => {
  const rep = { id: "u1", scopes: ["sales_personal_view"] };
  const manager = { id: "m1", scopes: ["sales_personal_view", "sales_team_view"] };

  it("money gate and edit rule", () => {
    expect(isManager(manager)).toBe(true);
    expect(canSeeMoney(rep, { is_own: false })).toBe(false);
    expect(canSeeMoney(rep, { is_mine: true })).toBe(true);
    expect(canSeeMoney(manager, { is_own: false })).toBe(true);
    expect(canEditActivity(manager, { can_edit: false })).toBe(false);
    expect(canEditActivity(rep, { logger_sales_user_id: "u1" })).toBe(true);
  });

  it("reps never get team", () => {
    expect(activityScopeOptions(false).map((o) => o.value)).toEqual(["my-customers", "mine"]);
    expect(navItems({ isManager: false }).map((i) => i.key)).toEqual(["today", "clients", "activity", "jobs", "settings"]);
    expect(bottomTabs({ isManager: false }).map((t) => t.key)).toEqual(["today", "clients", "report", "activity", "jobs"]);
    expect(bottomTabs({ isManager: true }).map((t) => t.key)).toEqual(["today", "team", "report", "activity", "jobs"]);
    expect(activeNavKey("/sales")).toBe("today");
    expect(activeNavKey("/sales/clients/bina%3A1")).toBe("clients");
  });

  it("outcome labels adapt to the type and keep their slot", () => {
    expect(outcomeLabel("talked", "meeting")).toBe("נפגשנו");
    expect(outcomeLabel("no_answer", "meeting")).toBe("לא התקיימה");
    expect(Object.values(OUTCOMES).map((o) => o.slot)).toEqual([1, 2, 3, 4, 5, 6]);
  });
});
