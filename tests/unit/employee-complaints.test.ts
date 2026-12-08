import { describe, expect, it } from "vitest";
import {
  buildComplaintInsertRow,
  buildComplaintsCsv,
  canTransitionComplaint,
  COMPLAINT_STATUSES,
  COMPLAINT_TRANSITIONS,
  complaintTransitionNeedsNote,
  csvCell,
  generatePublicRef,
  normalizePhone,
  normalizePublicRef,
  parseComplaintAction,
  validateComplaintSubmission,
  type ComplaintEventRecord,
  type ComplaintRecord,
} from "@/lib/complaints/rules";
import {
  prepareComplaintImage,
  sniffComplaintImageType,
  stripJpegMetadata,
  stripPngMetadata,
} from "@/lib/complaints/image-metadata";
import { jerusalemDayStartIso, parseComplaintFilters } from "@/lib/complaints/filters";
import { complaintRateLimitKey } from "@/lib/complaints/rate-limit";

describe("complaint submission validator", () => {
  it("accepts a complete anonymous complaint", () => {
    const result = validateComplaintSubmission({
      category: "safety",
      description: "  מגן חסר במכונת החיתוך  ",
      mode: "anonymous",
    });
    expect(result).toEqual({
      ok: true,
      value: { isAnonymous: true, category: "safety", description: "מגן חסר במכונת החיתוך" },
    });
  });

  it("requires an explicit anonymous or named choice", () => {
    const result = validateComplaintSubmission({ category: "pay", description: "תיאור מספיק" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.mode).toBeTruthy();
  });

  it("rejects unknown categories and too-short or too-long descriptions", () => {
    const short = validateComplaintSubmission({ category: "x", description: "קצר", mode: "anonymous" });
    expect(short.ok).toBe(false);
    if (!short.ok) {
      expect(short.errors.category).toBeTruthy();
      expect(short.errors.description).toBeTruthy();
    }
    const long = validateComplaintSubmission({ category: "other", description: "א".repeat(4001), mode: "anonymous" });
    expect(long.ok).toBe(false);
  });

  it("requires name and a valid phone for a named complaint; worker code is optional", () => {
    const missing = validateComplaintSubmission({ category: "pay", description: "תיאור מספיק", mode: "named" });
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.errors.name).toBeTruthy();
      expect(missing.errors.phone).toBeTruthy();
      expect(missing.errors.workerCode).toBeUndefined();
    }
    const ok = validateComplaintSubmission({
      category: "pay",
      description: "תיאור מספיק",
      mode: "named",
      name: "  דנה   כהן ",
      phone: "050-123 4567",
      workerCode: "",
    });
    expect(ok).toEqual({
      ok: true,
      value: {
        isAnonymous: false,
        category: "pay",
        description: "תיאור מספיק",
        contactName: "דנה כהן",
        contactPhone: "0501234567",
        workerCode: null,
      },
    });
  });

  it("rejects worker codes with unexpected characters", () => {
    const r = validateComplaintSubmission({
      category: "pay", description: "תיאור מספיק", mode: "named", name: "דנה", phone: "0501234567", workerCode: "12;drop",
    });
    expect(r.ok).toBe(false);
  });

  it("normalises phone numbers", () => {
    expect(normalizePhone("+972 (50) 123-4567")).toBe("+972501234567");
    expect(normalizePhone("12")).toBeNull();
    expect(normalizePhone("abc1234567")).toBeNull();
  });
});

describe("anonymity strip", () => {
  it("drops name, phone and worker code from an anonymous payload", () => {
    const result = validateComplaintSubmission({
      category: "conduct",
      description: "יחס פוגעני מצד ממונה",
      mode: "anonymous",
      name: "דני",
      phone: "0501234567",
      workerCode: "1234",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).not.toHaveProperty("contactName");
    expect(result.value).not.toHaveProperty("contactPhone");
    expect(result.value).not.toHaveProperty("workerCode");
    const row = buildComplaintInsertRow(result.value, {
      publicRef: "ABCD-2345",
      matchedWorkerId: "should-never-be-used",
      attachmentPath: null,
    });
    expect(row).toMatchObject({
      is_anonymous: true,
      worker_id: null,
      contact_name: null,
      contact_phone: null,
      worker_code_entered: null,
    });
  });

  it("keeps identity and the matched worker on a named payload", () => {
    const result = validateComplaintSubmission({
      category: "shifts", description: "שינוי משמרת ללא הודעה", mode: "named",
      name: "דני", phone: "0501234567", workerCode: "1234",
    });
    if (!result.ok) throw new Error("expected ok");
    const row = buildComplaintInsertRow(result.value, {
      publicRef: "ABCD-2345", matchedWorkerId: "worker-1", attachmentPath: "2026/12/x.jpg",
    });
    expect(row).toMatchObject({
      is_anonymous: false, worker_id: "worker-1", contact_name: "דני",
      contact_phone: "0501234567", worker_code_entered: "1234", attachment_path: "2026/12/x.jpg",
    });
  });
});

describe("status transitions", () => {
  it("allows the HR path new -> received -> resolved and reopening", () => {
    expect(canTransitionComplaint("new", "received")).toBe(true);
    expect(canTransitionComplaint("received", "resolved")).toBe(true);
    expect(canTransitionComplaint("resolved", "in_progress")).toBe(true);
  });

  it("blocks skipping receipt and leaving closed", () => {
    expect(canTransitionComplaint("new", "resolved")).toBe(false);
    expect(canTransitionComplaint("new", "in_progress")).toBe(false);
    for (const to of COMPLAINT_STATUSES) expect(canTransitionComplaint("closed", to)).toBe(false);
  });

  it("never allows a self-transition", () => {
    for (const s of COMPLAINT_STATUSES) expect(COMPLAINT_TRANSITIONS[s]).not.toContain(s);
  });

  it("requires a note for closing and for resolving without a summary", () => {
    expect(complaintTransitionNeedsNote("closed", "x")).toBe(true);
    expect(complaintTransitionNeedsNote("resolved", null)).toBe(true);
    expect(complaintTransitionNeedsNote("resolved", "טופל")).toBe(false);
    expect(complaintTransitionNeedsNote("in_progress", null)).toBe(false);
  });

  it("matches the transition table in the migration", async () => {
    const { readFileSync } = await import("node:fs");
    const sql = readFileSync("supabase/migrations/20261210110000_employee_complaints.sql", "utf8");
    const pairs = [...sql.matchAll(/\('([a-z_]+)','([a-z_]+)'\)/g)]
      .map((m) => `${m[1]}>${m[2]}`)
      .filter((p) => !p.includes("image"));
    const expected = Object.entries(COMPLAINT_TRANSITIONS).flatMap(([from, tos]) => tos.map((to) => `${from}>${to}`));
    expect(new Set(pairs)).toEqual(new Set(expected));
  });

  it("parses HR actions", () => {
    expect(parseComplaintAction({ action: "receive" })).toEqual({ ok: true, value: { action: "receive" } });
    expect(parseComplaintAction({ action: "status", toStatus: "bogus" }).ok).toBe(false);
    expect(parseComplaintAction({ action: "note", note: "  " })).toEqual({ ok: false, error: "NOTE_REQUIRED" });
    expect(parseComplaintAction({ action: "assign", assignedTo: "not-a-uuid" }).ok).toBe(false);
    expect(parseComplaintAction({ action: "assign", assignedTo: "" })).toEqual({ ok: true, value: { action: "assign", assignedTo: null } });
    expect(parseComplaintAction({ action: "delete" }).ok).toBe(false);
  });
});

describe("public reference", () => {
  it("generates the human-friendly format and normalises input", () => {
    let i = 0;
    const ref = generatePublicRef(() => i++ % 32);
    expect(ref).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(normalizePublicRef(" abcd 2345 ")).toBe("ABCD-2345");
    expect(normalizePublicRef("ABCD-2345")).toBe("ABCD-2345");
    expect(normalizePublicRef("ABCD-0000")).toBeNull(); // 0 is not in the alphabet
    expect(normalizePublicRef("<script>")).toBeNull();
  });
});

describe("CSV export", () => {
  const base: ComplaintRecord = {
    id: "c1", public_ref: "ABCD-2345", category: "safety", description: "מגן חסר, \"דחוף\"",
    is_anonymous: true, worker_id: null, contact_name: null, contact_phone: null, worker_code_entered: null,
    attachment_path: null, status: "resolved", received_by: "u1", assigned_to: "u2",
    received_at: "2026-12-09T08:00:00Z", resolved_at: "2026-12-09T12:00:00Z", resolution_note: "=הוחלף מגן",
    created_at: "2026-12-09T07:00:00Z", updated_at: "2026-12-09T12:00:00Z",
  };
  const events: ComplaintEventRecord[] = [
    { event_type: "created", actor_id: null, from_status: null, to_status: "new", note: null, details: {}, at: "2026-12-09T07:00:00Z" },
    { event_type: "received", actor_id: "u1", from_status: "new", to_status: "received", note: null, details: {}, at: "2026-12-09T08:00:00Z" },
    { event_type: "assigned", actor_id: "u1", from_status: null, to_status: null, note: null, details: { assigned_to: "u2" }, at: "2026-12-09T08:05:00Z" },
    { event_type: "status_changed", actor_id: "u2", from_status: "received", to_status: "resolved", note: "הוחלף מגן", details: {}, at: "2026-12-09T12:00:00Z" },
  ];
  const names = {
    user: (id: string | null | undefined) => ({ u1: "הילה", u2: "יובל" })[id as "u1" | "u2"] ?? "",
    worker: () => "עובד",
  };

  it("includes the timeline with actors and notes, BOM and escaped quotes", () => {
    const csv = buildComplaintsCsv([base], new Map([["c1", events]]), names);
    expect(csv.startsWith("﻿\"מספר פנייה\"")).toBe(true);
    const row = csv.split("\r\n")[1];
    expect(row).toContain('"ABCD-2345"');
    expect(row).toContain('"מגן חסר, ""דחוף"""');
    expect(row).toContain("הפנייה נפתחה");
    expect(row).toContain("הילה · קיבל/ה את הפנייה");
    expect(row).toContain("שויך/ה לטיפול: יובל");
    expect(row).toContain("יובל · סטטוס: התקבלה ← טופלה · הוחלף מגן");
    expect(row).toContain("\"'=הוחלף מגן\""); // formula neutralised
  });

  it("never writes identity columns for an anonymous case", () => {
    const leaked = { ...base, contact_name: "דני", contact_phone: "0501234567", worker_code_entered: "77", worker_id: "w1" };
    const csv = buildComplaintsCsv([leaked], new Map(), names);
    expect(csv).not.toContain("דני");
    expect(csv).not.toContain("0501234567");
    expect(csv).toContain('"אנונימית"');
  });

  it("writes identity for a named case", () => {
    const named = { ...base, is_anonymous: false, contact_name: "דני", contact_phone: "0501234567", worker_code_entered: "77", worker_id: "w1" };
    const csv = buildComplaintsCsv([named], new Map(), names);
    expect(csv).toContain('"דני","0501234567","77","עובד"');
  });

  it("neutralises formula prefixes", () => {
    expect(csvCell("+972")).toBe("\"'+972\"");
    expect(csvCell("@SUM(A1)")).toBe("\"'@SUM(A1)\"");
    expect(csvCell(null)).toBe('""');
  });
});

describe("photo metadata strip", () => {
  const jpegWithExif = () => {
    const seg = (marker: number, payload: number[]) => [0xff, marker, ((payload.length + 2) >> 8) & 0xff, (payload.length + 2) & 0xff, ...payload];
    const gps = Array.from(new TextEncoder().encode("Exif\0\0GPS-32.08,34.78"));
    return Uint8Array.from([
      0xff, 0xd8,
      ...seg(0xe0, Array.from(new TextEncoder().encode("JFIF\0"))),
      ...seg(0xe1, gps),
      ...seg(0xfe, Array.from(new TextEncoder().encode("comment"))),
      ...seg(0xdb, [0, 1, 2, 3]),
      ...seg(0xda, [9, 9, 9]),
      0x11, 0x22, 0xff, 0x00, 0x33,
      0xff, 0xd9,
    ]);
  };

  it("removes EXIF and comments from JPEG and keeps image data", () => {
    const input = jpegWithExif();
    const out = stripJpegMetadata(input);
    const text = new TextDecoder("latin1").decode(out);
    expect(text).not.toContain("GPS");
    expect(text).not.toContain("comment");
    expect(text).toContain("JFIF");
    expect(Array.from(out.slice(-7))).toEqual([0x11, 0x22, 0xff, 0x00, 0x33, 0xff, 0xd9]);
    expect(sniffComplaintImageType(out)).toBe("image/jpeg");
  });

  it("removes text and EXIF chunks from PNG", () => {
    const chunk = (type: string, data: number[]) => {
      const len = data.length;
      return [(len >>> 24) & 255, (len >>> 16) & 255, (len >>> 8) & 255, len & 255, ...Array.from(new TextEncoder().encode(type)), ...data, 0, 0, 0, 0];
    };
    const png = Uint8Array.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      ...chunk("IHDR", Array(13).fill(1)),
      ...chunk("tEXt", Array.from(new TextEncoder().encode("Author\0Dani"))),
      ...chunk("eXIf", [1, 2, 3]),
      ...chunk("IDAT", [5, 6, 7]),
      ...chunk("IEND", []),
    ]);
    const out = stripPngMetadata(png);
    const text = new TextDecoder("latin1").decode(out);
    expect(text).not.toContain("Dani");
    expect(text).not.toContain("eXIf");
    expect(text).toContain("IHDR");
    expect(text).toContain("IDAT");
    expect(text).toContain("IEND");
  });

  it("rejects files that are not JPEG or PNG regardless of the claimed type", () => {
    expect(() => prepareComplaintImage(new TextEncoder().encode("<svg onload=alert(1)>"))).toThrow("INVALID_FILE_TYPE");
    expect(() => prepareComplaintImage(new Uint8Array(5 * 1024 * 1024 + 1))).toThrow("FILE_TOO_LARGE");
  });
});

describe("filters and rate-limit key", () => {
  it("parses only known filter values and converts dates to Israel midnight", () => {
    const f = parseComplaintFilters(new URLSearchParams("status=received&category=nope&from=2026-12-01&to=2026-12-09"));
    expect(f.status).toBe("received");
    expect(f.category).toBeNull();
    expect(f.fromIso).toBe("2026-11-30T22:00:00.000Z");
    expect(f.toIso).toBe("2026-12-09T22:00:00.000Z");
    expect(jerusalemDayStartIso("2026-07-01")).toBe("2026-06-30T21:00:00.000Z");
  });

  it("hashes the IP with a secret and the day; the IP never appears in the key", () => {
    const day = new Date("2026-12-09T10:00:00Z");
    const key = complaintRateLimitKey("10.1.2.3", day, "secret");
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(key).not.toContain("10.1.2.3");
    expect(complaintRateLimitKey("10.1.2.3", new Date("2026-12-10T10:00:00Z"), "secret")).not.toBe(key);
    expect(complaintRateLimitKey("10.1.2.3", day, "other")).not.toBe(key);
  });
});

describe("poster URL", () => {
  it("uses PUBLIC_APP_URL first, Render in production, the host locally", async () => {
    const { resolveComplaintsOrigin, complaintsFormUrl } = await import("@/lib/complaints/public-url");
    expect(resolveComplaintsOrigin({ nodeEnv: "production", publicAppUrl: "https://staging.example.test/x" })).toBe("https://staging.example.test");
    expect(resolveComplaintsOrigin({ nodeEnv: "production", renderExternalUrl: "https://gestelit-staging.onrender.com" })).toBe("https://gestelit-staging.onrender.com");
    expect(complaintsFormUrl(resolveComplaintsOrigin({ nodeEnv: "production" }))).toBe("https://gestelit.onrender.com/complaints");
    expect(resolveComplaintsOrigin({ nodeEnv: "development", host: "localhost:3100" })).toBe("http://localhost:3100");
    expect(resolveComplaintsOrigin({ nodeEnv: "development", host: "evil.test/<x>" })).toBe("http://localhost:3000");
  });
});
