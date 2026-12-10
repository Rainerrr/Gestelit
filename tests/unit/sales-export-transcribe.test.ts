import { beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";

vi.mock("server-only", () => ({}));

import { createSalesWorkbook, estimateWrappedRowHeight, MAX_ROW_HEIGHT } from "@/lib/reports/sales-workbook";
import type { SalesReportData } from "@/lib/data/sales-log";
import { transcribeSalesAudio, validateSalesAudio, SALES_TRANSCRIBE_MAX_BYTES } from "@/lib/sales/transcribe";

const longNote = "הלקוח ביקש הצעה לעלונים ולכרטיסי ביקור, עם אפשרות למינציה מט. ".repeat(12);

function report(): SalesReportData {
  const summaryAnalytics = {
    periodDays: 30, filteredCount: 1, isTruncated: false, funnel: { open: 1, won: 0, lost: 0, winRate: 0 },
    eventMix: [], daily: [], currencies: [], reps: [], icpSegments: [], opportunities: [],
    dataQuality: { total: 1, clientLinkRate: 100, valueCaptureRate: 0, contactCaptureRate: 0, nextActionRate: 100, outcomeClosureRate: 0, lostOutcomeCount: 0 },
  };
  return {
    generatedAt: "2026-12-09T12:00:00Z", dateFrom: "2026-11-10T00:00:00Z", dateTo: "2026-12-09T21:59:59Z",
    rows: [{
      id: "a1", sales_user_id: "rep-b", event_type: "call", event_at: "2026-12-08T10:00:00Z", salesperson: "רגב הילת",
      customer_name: "אריאל שלמוביץ'", customer_code: 50200, local_client_id: null, contact_person: null, contact_occurred: true,
      raw_note: longNote, ai_summary: null, ai_next_action: "לחזור עם מחיר", next_action_date: "2026-12-12",
      estimated_revenue: null, actual_revenue: null, currency: "ILS", status: "follow_up", source: "manual",
      customer_group: "פרטי", area: null, created_at: "2026-12-08T10:00:00Z", updated_at: "2026-12-08T10:00:00Z",
      account_manager: "מתי ברגר", touch_label: "שיחה 3", contact_reason: "הצעת מחיר",
    }],
    summary: {
      todayCount: 0, weekCount: 1, openFollowUps: 1, overdueFollowUps: 0, estimatedPipeline: 0, actualLoggedRevenue: 0,
      headlineCurrency: "ILS", binaMonthRevenue: 0, topClients: [], recentBinaSales: [],
      analytics: summaryAnalytics as SalesReportData["summary"]["analytics"],
    },
  };
}

describe("sales Excel export (A4)", () => {
  it("opens on the activity sheet with logger and account manager columns and full notes visible", async () => {
    const buffer = await createSalesWorkbook(report(), { scope: "personal", ownerName: "רגב הילת" });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    expect(workbook.worksheets[0].name).toBe("פירוט");
    expect(workbook.views?.[0]?.activeTab ?? 0).toBe(0);
    const sheet = workbook.getWorksheet("פירוט")!;
    const headers = (sheet.getRow(1).values as unknown[]).slice(1);
    expect(headers).toEqual(expect.arrayContaining(["רושם", "מנהל לקוח", "הערות", "צעד הבא", "מועד חזרה", "מהות", "סיבה"]));
    const column = (name: string) => headers.indexOf(name) + 1;
    const row = sheet.getRow(2);
    expect(row.getCell(column("רושם")).value).toBe("רגב הילת");
    expect(row.getCell(column("מנהל לקוח")).value).toBe("מתי ברגר");
    expect(row.getCell(column("מהות")).value).toBe("שיחה 3");
    expect(row.getCell(column("הערות")).value).toBe(longNote);
    expect(row.getCell(column("הערות")).alignment?.wrapText).toBe(true);
    expect(row.height).toBeGreaterThan(100);
    // §3.7: header in row 1, a סה״כ row with SUBTOTAL, sheets פירוט → סיכומים → פרטים.
    expect(sheet.getRow(3).getCell(1).value).toBe("סה״כ (פעילות אחת)");
    const pipeline = sheet.getRow(3).getCell(column("פייפליין")).value as { formula?: string };
    expect(pipeline.formula).toMatch(/^SUBTOTAL\(109,/);
    expect(workbook.worksheets.map((ws) => ws.name)).toEqual(["פירוט", "סיכום שלי", "סיכום לפי לקוח", "פרטים"]);
  });

  it("sizes rows to the wrapped text", () => {
    expect(estimateWrappedRowHeight([["קצר", 60]])).toBe(20);
    expect(estimateWrappedRowHeight([["א".repeat(66 * 5), 60]])).toBe(5 * 13 + 6);
    expect(estimateWrappedRowHeight([["שורה\nשורה\nשורה", 60]])).toBe(3 * 13 + 6);
    expect(estimateWrappedRowHeight([["א".repeat(100_000), 60]])).toBe(MAX_ROW_HEIGHT);
  });
});

describe("server voice transcription (B1)", () => {
  const audio = (type: string, size = 1000) => new File([new Uint8Array(size)], "blob", { type });
  beforeEach(() => {
    vi.unstubAllEnvs();
  });

  it("accepts MediaRecorder webm and mp4, rejects other types and oversized files", () => {
    expect(validateSalesAudio(audio("audio/webm;codecs=opus"))).toBe("webm");
    expect(validateSalesAudio(audio("audio/mp4"))).toBe("mp4");
    expect(() => validateSalesAudio(audio("image/png"))).toThrow("SALES_AUDIO_TYPE_INVALID");
    expect(() => validateSalesAudio(null)).toThrow("SALES_AUDIO_REQUIRED");
    expect(() => validateSalesAudio(audio("audio/webm", SALES_TRANSCRIBE_MAX_BYTES + 1))).toThrow("SALES_AUDIO_TOO_LARGE");
  });

  it("reports unavailable without an OpenAI key", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    expect(await transcribeSalesAudio(audio("audio/webm"))).toEqual({ unavailable: true, reason: "not_configured" });
  });

  it("sends Hebrew audio to the configured model and returns the text", async () => {
    vi.stubEnv("OPENAI_TRANSCRIBE_MODEL", "");
    const create = vi.fn().mockResolvedValue({ text: " דיברתי עם הלקוח " });
    const result = await transcribeSalesAudio(audio("audio/mp4"), { client: { audio: { transcriptions: { create } } } as never });
    expect(result).toEqual({ text: "דיברתי עם הלקוח" });
    const args = create.mock.calls[0][0];
    expect(args).toMatchObject({ model: "gpt-4o-mini-transcribe", language: "he" });
    expect(args.file.name).toBe("voice-note.mp4");
  });

  it("uses OPENAI_TRANSCRIBE_MODEL and turns provider errors into unavailable", async () => {
    vi.stubEnv("OPENAI_TRANSCRIBE_MODEL", "whisper-1");
    const create = vi.fn().mockRejectedValue(new Error("boom"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await transcribeSalesAudio(audio("audio/webm"), { client: { audio: { transcriptions: { create } } } as never }))
        .toEqual({ unavailable: true, reason: "failed" });
      expect(create.mock.calls[0][0].model).toBe("whisper-1");
    } finally { log.mockRestore(); }
  });
});
