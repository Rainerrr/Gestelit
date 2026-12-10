import { describe, expect, it } from "vitest";
import { isWhatsAppEnabled, whatsAppLimits } from "@/lib/whatsapp/config";
import { chunkWhatsAppText, composeWhatsAppReply, toWhatsAppText } from "@/lib/whatsapp/format";
import { extractInboundMessages } from "@/lib/whatsapp/payload";
import { graphRecipient, maskPhone, normalizePhoneE164 } from "@/lib/whatsapp/phone";
import { signMetaBody, verifyMetaSignature, verifySubscription } from "@/lib/whatsapp/signature";

const fullEnv = {
  WHATSAPP_ENABLED: "1",
  WHATSAPP_TOKEN: "t",
  WHATSAPP_PHONE_NUMBER_ID: "123",
  WHATSAPP_APP_SECRET: "s",
  WHATSAPP_VERIFY_TOKEN: "v",
} as unknown as NodeJS.ProcessEnv;

describe("disabled mode", () => {
  it("is off when the flag is unset, even with every credential", () => {
    expect(isWhatsAppEnabled({ ...fullEnv, WHATSAPP_ENABLED: undefined })).toBe(false);
    expect(isWhatsAppEnabled({ ...fullEnv, WHATSAPP_ENABLED: "0" })).toBe(false);
    expect(isWhatsAppEnabled({ ...fullEnv, WHATSAPP_ENABLED: "yes" })).toBe(false);
  });
  it("is off when the flag is on but any credential is missing", () => {
    for (const key of ["WHATSAPP_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN"])
      expect(isWhatsAppEnabled({ ...fullEnv, [key]: "" })).toBe(false);
  });
  it("is on only with the flag and all credentials", () => {
    expect(isWhatsAppEnabled(fullEnv)).toBe(true);
    expect(isWhatsAppEnabled({ ...fullEnv, WHATSAPP_ENABLED: "true" })).toBe(true);
  });
  it("has sane default limits", () => {
    expect(whatsAppLimits({} as NodeJS.ProcessEnv)).toEqual({ per10Minutes: 10, perDay: 100, refusalsPerDay: 1 });
    expect(whatsAppLimits({ WHATSAPP_LIMIT_PER_DAY: "-3" } as unknown as NodeJS.ProcessEnv).perDay).toBe(100);
  });
});

describe("X-Hub-Signature-256", () => {
  const body = JSON.stringify({ object: "whatsapp_business_account", entry: [] });
  it("accepts the exact body signed with the app secret", () => {
    expect(verifyMetaSignature(body, signMetaBody(body, "secret"), "secret")).toBe(true);
    expect(verifyMetaSignature(body, signMetaBody(body, "secret").toUpperCase().replace("SHA256=", "sha256="), "secret")).toBe(true);
  });
  it("rejects a tampered body, another secret, and malformed or missing headers", () => {
    const header = signMetaBody(body, "secret");
    expect(verifyMetaSignature(body + " ", header, "secret")).toBe(false);
    expect(verifyMetaSignature(body, signMetaBody(body, "other"), "secret")).toBe(false);
    expect(verifyMetaSignature(body, header.replace("sha256=", "sha1="), "secret")).toBe(false);
    expect(verifyMetaSignature(body, "sha256=abc", "secret")).toBe(false);
    expect(verifyMetaSignature(body, null, "secret")).toBe(false);
    expect(verifyMetaSignature(body, header, undefined)).toBe(false);
    expect(verifyMetaSignature(body, header, "")).toBe(false);
  });
  it("echoes the subscription challenge only for our verify token", () => {
    const params = (token: string, mode = "subscribe", challenge = "12345") =>
      new URLSearchParams({ "hub.mode": mode, "hub.verify_token": token, "hub.challenge": challenge });
    expect(verifySubscription(params("v"), "v")).toBe("12345");
    expect(verifySubscription(params("x"), "v")).toBeNull();
    expect(verifySubscription(params("v", "unsubscribe"), "v")).toBeNull();
    expect(verifySubscription(params("v", "subscribe", "<script>"), "v")).toBeNull();
    expect(verifySubscription(params(""), undefined)).toBeNull();
  });
});

describe("phone mapping", () => {
  it.each([
    ["050-123-4567", "+972501234567"],
    ["0501234567", "+972501234567"],
    ["+972 50 123 4567", "+972501234567"],
    ["+972-050-1234567", "+972501234567"],
    ["00972501234567", "+972501234567"],
    ["+1 (555) 000-1111", "+15550001111"],
    ["972501234567", "+972501234567"],
  ])("normalises %s", (input, expected) => expect(normalizePhoneE164(input)).toBe(expected));
  it.each(["", "abc", "12", "+0501234567", "05012345678901234567", "050+1234567", "050;1234567", null, undefined, {}])(
    "rejects %s",
    (input) => expect(normalizePhoneE164(input)).toBeNull(),
  );
  it("maps Meta's digits-only sender to the stored E.164 form and back", () => {
    expect(normalizePhoneE164("+" + "972501234567")).toBe("+972501234567");
    expect(graphRecipient("+972501234567")).toBe("972501234567");
  });
  it("masks numbers for logs", () => {
    expect(maskPhone("+972501234567")).toBe("…4567");
    expect(maskPhone(null)).toBe("…");
  });
});

describe("inbound payload", () => {
  it("reads text, button and interactive messages and ignores status callbacks", () => {
    const messages = extractInboundMessages({
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            { value: { statuses: [{ id: "s1", status: "read" }] } },
            {
              value: {
                messages: [
                  { id: "m1", from: "972501234567", type: "text", text: { body: "  מה ההזמנה האחרונה של הבימה " } },
                  { id: "m2", from: "972501234567", type: "button", button: { text: "כן" } },
                  { id: "m3", from: "972501234567", type: "interactive", interactive: { list_reply: { title: "בחירה" } } },
                  { id: "m4", from: "972501234567", type: "image", image: { id: "x" } },
                  { from: "972501234567", type: "text", text: { body: "no id" } },
                ],
              },
            },
          ],
        },
      ],
    });
    expect(messages).toEqual([
      { id: "m1", from: "972501234567", type: "text", text: "מה ההזמנה האחרונה של הבימה" },
      { id: "m2", from: "972501234567", type: "button", text: "כן" },
      { id: "m3", from: "972501234567", type: "interactive", text: "בחירה" },
      { id: "m4", from: "972501234567", type: "image", text: "" },
    ]);
  });
  it("ignores other webhook objects and junk", () => {
    expect(extractInboundMessages({ object: "page", entry: [{ changes: [{ value: { messages: [{ id: "a", from: "1" }] } }] }] })).toEqual([]);
    expect(extractInboundMessages(null)).toEqual([]);
    expect(extractInboundMessages("x")).toEqual([]);
  });
});

describe("WhatsApp reply formatting", () => {
  it("turns markdown tables into one line per row (no pipes)", () => {
    const text = toWhatsAppText("## הזמנות\n| לקוח | סכום | תאריך |\n|---|---:|---|\n| הבימה | 1,200 | 3 בדצמבר |\n| אחר | | 4 בדצמבר |");
    expect(text).toBe("*הזמנות*\n• הבימה — סכום: 1,200 · תאריך: 3 בדצמבר\n• אחר — תאריך: 4 בדצמבר");
    expect(text).not.toContain("|");
  });
  it("converts bold, bullets, code and links", () => {
    expect(toWhatsAppText("**חשוב**\n- שורה\n* עוד\n`קוד` [מסך](/sales/dashboard) [אתר](https://x.test/a)", "https://app.test/"))
      .toBe("*חשוב*\n• שורה\n• עוד\nקוד מסך (https://app.test/sales/dashboard) אתר (https://x.test/a)");
    expect(toWhatsAppText("[מסך](/sales)")).toBe("מסך");
  });
  it("adds the next step and splits long replies on paragraph boundaries", () => {
    expect(composeWhatsAppReply("תשובה", "לבדוק את **הבימה**")).toBe("תשובה\n\n_הצעה להמשך:_ לבדוק את *הבימה*");
    expect(composeWhatsAppReply("תשובה", null)).toBe("תשובה");
    const parts = chunkWhatsAppText(["א".repeat(3000), "ב".repeat(3000), "ג".repeat(9000)].join("\n\n"));
    expect(parts.every((part) => part.length <= 3800)).toBe(true);
    expect(parts.join("").replace(/\n/g, "").length).toBe(15000);
  });
});
