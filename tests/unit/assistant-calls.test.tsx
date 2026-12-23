// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CallList, callListRows, activityAge, todayCallRows } from "@/components/sales/ai/call-list";
import { salesActivityArtifact } from "@/lib/ai/tables/sales-activity-table";
import type { AiTableArtifact } from "@/lib/ai/tables/types";
vi.mock("@/lib/sales/data/clients", () => ({ getClientProfile: vi.fn() }));
const table: AiTableArtifact = {
  id: "test", title: "שיחות להיום", columns: [{ key: "customer_name", label: "לקוח" }],
  previewRows: [{ customer_name: "דפוס", customer_code: 32 }, { customer_name: "הכריכה", client_ref: "bina:88" }],
  totalRows: 2, downloadUrl: "/api/sales/ai/tables/test", expiresAt: "2026-12-23",
};
const question = "למי לחזור היום?";
afterEach(cleanup);
describe("Assistant call list", () => {
  it("tracks customer selection through the table toggle and links only to a draft", () => {
    const rows = callListRows(table, question);
    if (!rows) throw new Error("expected two contact rows");
    render(<CallList rows={rows} content="להתחיל עם הכריכה" table={table} />);
    const report = () => new URL(screen.getByRole("link", { name: /תיעוד שיחה/ }).getAttribute("href")!, "http://localhost").searchParams;
    expect(report().get("client")).toBe("bina:88");
    fireEvent.click(screen.getByRole("button", { name: "בחירת דפוס" }));
    fireEvent.click(screen.getByRole("button", { name: /טבלה ואקסל/ }));
    expect(screen.getByRole("table")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: /חזרה לרשימה/ }));
    expect(report().get("client")).toBe("bina:32");
    expect(report().get("report")).toBe("1");
    expect(report().get("type")).toBe("call");
  });
  it("keeps the full table when there are missing identities, amounts, incomplete rows or warnings", () => {
    for (const override of [
      { totalRows: 5 }, { truncated: true }, { note: "חסר מידע" },
      { columns: [{ key: "amount", label: "סכום" }] },
      { previewRows: [{ customer_name: "לקוח" }], totalRows: 1 },
      { downloadUrl: "/api/admin/ai/tables/test" },
    ]) expect(callListRows({ ...table, ...override }, question)).toBeNull();
  });
});

it("checks current profile access and identity before offering a call, and resets it on selection", async () => {
  const { getClientProfile } = await import("@/lib/sales/data/clients");
  const profile = vi.mocked(getClientProfile);
  type Profile = Awaited<ReturnType<typeof getClientProfile>>;
  const response = (access: "full" | "limited", ref: string) => ({
    access, client: { client_ref: ref, phone: "+1 202 555 0100" },
    activities: { rows: [{ clientRef: ref, contactPerson: "אורי", callbackDate: "2026-12-28", nextStep: "לבדוק אישור הגהה" }] },
  }) as Profile;
  profile.mockResolvedValueOnce(response("limited", "bina:32"))
    .mockResolvedValueOnce(response("full", "bina:32"))
    .mockResolvedValueOnce(response("full", "bina:32"));
  render(<CallList rows={callListRows(table, question)!} content="" table={table} />);
  expect(profile).not.toHaveBeenCalled();
  const reveal = () => fireEvent.click(screen.getByRole("button", { name: /הצגת טלפון/ }));
  reveal();
  await screen.findByText("אין מספר זמין");
  expect(screen.queryByText("אורי")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "בחירת הכריכה" }));
  reveal();
  await screen.findByText("אין מספר זמין");
  expect(screen.queryByText("אורי")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "בחירת דפוס" }));
  reveal();
  expect((await screen.findByRole("link", { name: /התקשרות אל דפוס/ })).getAttribute("href")).toBe("tel:+12025550100");
  expect(screen.getByText("אורי")).toBeTruthy();
  expect(screen.getByText("לבדוק אישור הגהה")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "בחירת הכריכה" }));
  expect(screen.queryByRole("link", { name: /התקשרות אל/ })).toBeNull();
  expect(screen.queryByText("אורי")).toBeNull();
});

it("uses the actual sales_activity export columns and carries the selected identity into follow-ups", () => {
  const activity = salesActivityArtifact({
    spec: { v: 1, scope: "personal", plan: { dataset: "sales_activity", columns: ["customer_name", "customer_code", "event_type", "event_at"] } },
    scope: "personal",
    truncated: false,
    rows: [
      { customer_name: "דפוס", customer_code: 32, event_type: "call", event_at: "2026-12-07" },
      { customer_name: "הכריכה", customer_code: 88, event_type: "meeting", event_at: "2026-12-12" },
    ],
  }, { id: "test" });
  const rows = callListRows(activity, question);
  expect(rows?.map(row => row.ref)).toEqual(["bina:32", "bina:88"]);
  const now = new Date("2026-12-20T22:30:00Z"); // Already 21 December in Israel.
  expect(activityAge(rows![1], now)).toBe("לפני 9 ימים");
  expect(activityAge({ ...rows![1], eventAt: "2026-12-22" }, now)).toBeNull();
  expect(activityAge({ ...rows![1], eventAt: "2026-11-31" }, now)).toBeNull();
  expect(activityAge({ ...rows![1], eventAt: null }, now)).toBeNull();
  expect(activityAge({ ...rows![1], eventAt: "19.12.2026" }, now)).toBe("לפני יומיים");
  expect(activityAge({ ...rows![1], eventAt: "2026-12-20T22:00:00Z" }, now)).toBe("היום");
  const ask = vi.fn();
  render(<CallList rows={rows!} table={activity} askedForToday content="דפוס" notes={["עברו חמישה ימים"]} onAsk={ask} />);
  expect(screen.getByRole("heading", { name: "הצעות לשיחות המשך" })).toBeDefined();
  expect(screen.getByText(/עברו חמישה ימים/)).toBeDefined();
  expect(screen.getByText(/פגישה מתועדת/)).toBeDefined();
  expect(screen.getByText(/שיחה מתועדת/)).toBeDefined();
  expect(screen.queryByText(/פגישה אחרונה/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "בחירת הכריכה" }));
  expect(screen.queryByText(/עברו חמישה ימים/)).toBeNull();
  expect(screen.getByRole("link", { name: "כרטיס לקוח הכריכה" }).getAttribute("href")).toBe("/sales/clients/bina%3A88");
  fireEvent.click(screen.getByRole("button", { name: "מתי דיברתי עם הכריכה?" }));
  expect(ask).toHaveBeenCalledWith("מתי דיברתי עם הכריכה?", "bina:88");
});

it("keeps the original table if identity is conflicting, invalid, or repeated", () => {
  for (const identity of [
    { customer_code: 32, client_ref: "bina:88" },
    { customer_code: 32, client_ref: "invalid" },
    { customer_code: null, client_ref: "local:------------------------------------" },
    { customer_code: 88, client_ref: null },
  ]) {
    expect(callListRows({ ...table, previewRows: [{ customer_name: "דפוס", ...identity }, table.previewRows[1]] }, question)).toBeNull();
  }
});

it("offers scoped personal callbacks from a prose answer without pretending it has a workbook", () => {
  const rows = todayCallRows({ date: "2026-12-09", rows: [
    { name: "הכריכה", ref: "bina:88", eventAt: "2026-12-01", type: "meeting", suggestedStep: "להציע מחיר" },
  ] });
  render(<CallList rows={rows} content="הסבר התשובה" date="2026-12-09" caveats={["מידע חלקי"]} />);
  expect(screen.queryByRole("button", { name: /אקסל/ })).toBeNull();
  expect(screen.getByText(/להציע מחיר/)).toBeDefined();
  expect(screen.getByRole("link", { name: "תיעוד שיחה עם הכריכה" }).getAttribute("href")).toContain("client=bina%3A88");
  fireEvent.click(screen.getByText("התשובה המלאה"));
  expect(screen.getByText("הסבר התשובה")).toBeDefined();
  expect(screen.getByText("מידע חלקי")).toBeDefined();
});

it("selects today's scheduled callback before a model suggestion for tomorrow without changing the exported order", () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date("2026-12-23T09:00:00Z"));
    const mixed = { ...table, columns: [...table.columns, { key: "next_action_date", label: "חזרה" }],
      previewRows: table.previewRows.map((row,i) => ({ ...row, next_action_date: i ? "2026-12-23" : "2026-12-24" })) };
    const rows = callListRows(mixed, question)!;
    render(<CallList rows={rows} content="דפוס" table={mixed} askedForToday suggestions={["שאלה על דפוס"]} onAsk={vi.fn()} />);
    expect(screen.getByRole("button", { name:"בחירת הכריכה" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByText("שאלה על דפוס")).toBeNull();
    expect(screen.getByText("1 לחזרה היום")).toBeTruthy();
    expect(screen.getByText("שיחות נוספות · ללא מועד להיום")).toBeTruthy();
    expect(rows[0].name).toBe("דפוס");
    fireEvent.click(screen.getByRole("button", { name:"בחירת דפוס" }));
    expect(screen.getByText("מועד חזרה · מחר")).toBeTruthy();
  } finally { vi.useRealTimers(); }
});
