// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CallList, callListRows } from "@/components/sales/ai/call-list";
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
    access, client: { client_ref: ref, phone: "+1 202 555 0100" }
  }) as Profile;
  profile.mockResolvedValueOnce(response("limited", "bina:32"))
    .mockResolvedValueOnce(response("full", "bina:32"))
    .mockResolvedValueOnce(response("full", "bina:32"));
  render(<CallList rows={callListRows(table, question)!} content="" table={table} />);
  expect(profile).not.toHaveBeenCalled();
  const reveal = () => fireEvent.click(screen.getByRole("button", { name: /הצגת טלפון/ }));
  reveal();
  await screen.findByText("אין מספר זמין");
  fireEvent.click(screen.getByRole("button", { name: "בחירת הכריכה" }));
  reveal();
  await screen.findByText("אין מספר זמין");
  fireEvent.click(screen.getByRole("button", { name: "בחירת דפוס" }));
  reveal();
  expect((await screen.findByRole("link", { name: /התקשרות אל דפוס/ })).getAttribute("href")).toBe("tel:+12025550100");
  fireEvent.click(screen.getByRole("button", { name: "בחירת הכריכה" }));
  expect(screen.queryByRole("link", { name: /התקשרות אל/ })).toBeNull();
});
