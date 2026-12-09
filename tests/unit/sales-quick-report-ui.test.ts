import { describe, expect, it } from "vitest";
import {
  applyOutcome,
  appendTranscript,
  buildCreateInput,
  buildPatch,
  buildQuoteInput,
  dayPhrase,
  derivedContactOccurred,
  derivedStatus,
  dirtyKey,
  emptyReport,
  finalNote,
  fromDraft,
  hasContent,
  missingStep,
  nextSunday,
  presetNoteFor,
  reportFromActivity,
  sendLabel,
  setFollowUp,
  setNote,
  setType,
  toDraft,
  type ReportState,
} from "@/components/sales/report/report-model";
import { dateFromText, hintsFromText, mergeHints } from "@/components/sales/report/report-ai";
import { duplicateKey } from "@/components/sales/report/new-client-form";
import type { ActivityView } from "@/lib/sales/data/activity";
import type { Hit } from "@/lib/sales/data/search";

const TODAY = "2026-12-09"; // Wednesday

const mine: Hit = { client_ref: "bina:7016", name: "גליל דפוס", code: 7016, local_client_id: null, group: null, owner_id: "u1", owner_name: "רוני", is_mine: true };
const other: Hit = { ...mine, client_ref: "bina:8120", name: "אריאל הדפסות", code: 8120, owner_id: "u2", owner_name: "שרה לוי", is_mine: false };

const withCustomer = (customer: Hit = mine): ReportState => ({ ...emptyReport(), customer });

describe("quick report: send label (spec §0.5)", () => {
  it("names the missing step, then sends", () => {
    let state = emptyReport();
    expect(missingStep(state)).toBe("customer");
    expect(sendLabel(state)).toBe("בחרו לקוח");
    state = { ...state, customer: mine };
    expect(sendLabel(state)).toBe("בחרו מה קרה או כתבו הערה");
    expect(sendLabel(setNote(state, "דיברנו על ההזמנה"))).toBe("שלח דיווח");
    expect(sendLabel(applyOutcome(state, "talked", TODAY))).toBe("שלח דיווח");
    expect(sendLabel(applyOutcome(state, "talked", TODAY), "edit")).toBe("שמירת שינויים");
  });
});

describe("quick report: outcome mapping (spec §5)", () => {
  it("לא ענה preselects מחר, follow_up, no contact, preset note", () => {
    const state = applyOutcome(withCustomer(), "no_answer", TODAY);
    expect(state.followUpChoice).toBe("1");
    expect(state.followUpDate).toBe("2026-12-10");
    expect(derivedStatus(state)).toBe("follow_up");
    expect(derivedContactOccurred(state)).toBe(false);
    expect(state.note).toBe("ניסיתי להשיג, לא ענה.");
  });

  it("שלחתי הצעה preselects 2 days; clearing the callback makes it open", () => {
    const state = applyOutcome(withCustomer(), "quote_sent", TODAY);
    expect(state.followUpChoice).toBe("2");
    expect(state.followUpDate).toBe("2026-12-11");
    expect(derivedStatus(state)).toBe("follow_up");
    expect(derivedStatus(setFollowUp(state, null, null, true))).toBe("open");
  });

  it("נקבעה פגישה has no date until one is picked; the preset names the date", () => {
    let state = applyOutcome(withCustomer(), "meeting_set", TODAY);
    expect(state.followUpDate).toBeNull();
    expect(state.note).toBe("נקבעה פגישה.");
    state = setFollowUp(state, "sunday", nextSunday(TODAY), true);
    expect(state.followUpDate).toBe("2026-12-13");
    expect(state.note).toBe("נקבעה פגישה ל-13.12.");
    expect(derivedStatus(state)).toBe("follow_up");
    expect(derivedContactOccurred({ ...state, type: "email" })).toBe(false);
  });

  it("labels and presets follow the type while the note is untouched", () => {
    let state = applyOutcome(withCustomer(), "talked", TODAY);
    expect(state.note).toBe("שוחחתי עם הלקוח.");
    state = setType(state, "meeting");
    expect(state.note).toBe("נפגשתי עם הלקוח.");
    state = setNote(state, "נפגשנו במשרד");
    state = setType(state, "email");
    expect(state.note).toBe("נפגשנו במשרד");
  });

  it("changing outcome drops the date the previous outcome set, keeps a date from פרטים נוספים", () => {
    let state = applyOutcome(withCustomer(), "no_answer", TODAY);
    state = applyOutcome(state, "talked", TODAY);
    expect(state.followUpDate).toBeNull();
    expect(derivedStatus(state)).toBe("open");
    state = setFollowUp(state, "7", "2026-12-16", false);
    state = applyOutcome(state, "won", TODAY);
    expect(state.followUpDate).toBe("2026-12-16");
    expect(derivedStatus(state)).toBe("won");
  });

  it("tapping the selected outcome clears it", () => {
    const state = applyOutcome(applyOutcome(withCustomer(), "no_answer", TODAY), "no_answer", TODAY);
    expect(state.outcome).toBeNull();
    expect(state.note).toBe("");
    expect(state.followUpDate).toBeNull();
  });

  it("note only: open, contact occurred; any date makes it follow_up", () => {
    const state = setNote(withCustomer(), "עדכון");
    expect(derivedStatus(state)).toBe("open");
    expect(derivedContactOccurred(state)).toBe(true);
    expect(derivedStatus(setFollowUp(state, "3", "2026-12-12", false))).toBe("follow_up");
  });

  it("לא נסגר appends the reason", () => {
    const state = { ...applyOutcome(withCustomer(), "lost", TODAY), lostReason: "מחיר" };
    expect(finalNote(state)).toBe("העסקה לא נסגרה. סיבה: מחיר.");
    expect(buildCreateInput(state).metadata).toEqual({ lostReason: "מחיר" });
  });
});

describe("quick report: payloads", () => {
  it("create input carries outcome, derived fields and resolves", () => {
    const state = { ...applyOutcome(withCustomer(), "won", TODAY), dealValue: "12,400" };
    const input = buildCreateInput(state, { resolves: "f1" });
    expect(input).toMatchObject({
      clientRef: "bina:7016", type: "call", outcome: "won", status: "won", contactOccurred: true,
      note: "הלקוח אישר. נכנסה עבודה.", closedValue: 12400, resolvesActivityId: "f1", source: "manual",
    });
  });

  it("quote is created only on own customers with a number or amount", () => {
    const base = applyOutcome(withCustomer(), "quote_sent", TODAY);
    expect(buildQuoteInput(base)).toBeNull();
    expect(buildQuoteInput({ ...base, quoteAmount: "5000" })).toEqual({ clientRef: "bina:7016", quoteNo: null, amount: 5000, currency: "ILS" });
    expect(buildQuoteInput({ ...applyOutcome(withCustomer(other), "quote_sent", TODAY), quoteNo: "88" })).toBeNull();
  });

  it("transcripts append and mark the report as voice", () => {
    const state = appendTranscript(applyOutcome(withCustomer(), "talked", TODAY), "קבענו לחזור ביום ראשון");
    expect(state.note).toBe("שוחחתי עם הלקוח.\nקבענו לחזור ביום ראשון");
    expect(buildCreateInput(state).source).toBe("voice");
  });

  it("edit: loads a row and patches the changed customer only when it changed", () => {
    const row = {
      id: "a1", at: "2026-12-08T08:00:00.000Z", type: "call", status: "follow_up", outcome: "no_answer", clientRef: "bina:7016",
      customerName: "גליל דפוס", customerCode: 7016, localClientId: null, customerGroup: null, note: "ניסיתי", aiSummary: null,
      nextStep: null, callbackDate: "2026-12-10", contactPerson: null, contactReason: null, contactOccurred: false, loggerId: "u1",
      loggerName: "רוני", ownerId: "u1", ownerName: "רוני", touchNo: 2, touchLabel: "שיחה 2", loggedByViewer: true, isOwnCustomer: true,
      canEdit: true, estimatedRevenue: null, actualRevenue: null, currency: "ILS", attachments: [],
    } as ActivityView;
    const state = reportFromActivity(row);
    expect(state.followUpDate).toBe("2026-12-10");
    expect(derivedStatus(state)).toBe("follow_up");
    const patch = buildPatch(state, row);
    expect(patch.clientRef).toBeUndefined();
    expect(patch.occurredAt).toBeUndefined();
    expect(buildPatch({ ...state, customer: other }, row).clientRef).toBe("bina:8120");
    expect(buildPatch({ ...state, statusOverride: "done" }, row).status).toBe("done");
  });
});

describe("quick report: dirty and drafts", () => {
  it("customer by ref only; draft round-trips", () => {
    const a = withCustomer();
    expect(dirtyKey(a)).toBe(dirtyKey({ ...a, customer: { client_ref: "bina:7016" } as Hit }));
    expect(hasContent(a)).toBe(false);
    const filled = applyOutcome(a, "no_answer", TODAY);
    expect(hasContent(filled)).toBe(true);
    expect(fromDraft(toDraft(filled), mine)).toEqual(filled);
  });

  it("preset note is not 'touched'", () => {
    const state = applyOutcome(withCustomer(), "talked", TODAY);
    expect(setNote(state, "שוחחתי עם הלקוח.").noteTouched).toBe(false);
    expect(presetNoteFor(null, "call")).toBe("");
  });
});

describe("quick report: voice suggestions", () => {
  it("reads outcomes and dates from Hebrew text", () => {
    expect(hintsFromText("התקשרתי והוא לא ענה, אנסה מחר", TODAY)).toEqual({ outcome: "no_answer", callbackDate: "2026-12-10" });
    expect(hintsFromText("קבענו פגישה ביום ראשון", TODAY)).toEqual({ outcome: "meeting_set", callbackDate: "2026-12-13" });
    expect(hintsFromText("שלחתי לו הצעה", TODAY).outcome).toBe("quote_sent");
    expect(dateFromText("נדבר בעוד 3 ימים", TODAY)).toBe("2026-12-12");
    expect(dateFromText("סתם עדכון", TODAY)).toBeNull();
  });

  it("AI fills gaps, the rules win", () => {
    const merged = mergeHints({ outcome: null, callbackDate: null }, { summary: null, nextActionDate: "2026-12-15", suggestedStatus: "won" }, TODAY);
    expect(merged).toEqual({ outcome: "won", callbackDate: "2026-12-15" });
    expect(mergeHints({ outcome: "no_answer", callbackDate: null }, { summary: null, nextActionDate: "2026-12-01", suggestedStatus: "won" }, TODAY))
      .toEqual({ outcome: "no_answer", callbackDate: null });
  });

  it("day phrases", () => {
    expect(dayPhrase("2026-12-10", TODAY)).toBe("מחר");
    expect(dayPhrase("2026-12-13", TODAY)).toBe("ביום א׳");
    expect(dayPhrase("2026-12-20", TODAY)).toBe("ב-20.12");
  });
});

describe("new customer: duplicate key", () => {
  it("ignores spelling, punctuation and בע״מ", () => {
    expect(duplicateKey("תיאטרון הבימה בע\"מ")).toBe(duplicateKey("תאטרון הבמה"));
    expect(duplicateKey("גליל-דפוס")).toBe(duplicateKey("גליל דפוס"));
  });
});
