import { afterEach, describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { generateVAPIDKeys, generateRequestDetails } from "web-push";
import { briefingTime } from "@/lib/automations/schedule";
import { renderBriefing, type Briefing } from "@/lib/automations/briefing";
import {
  sendBriefing,
  endpoint,
  subscription,
} from "@/lib/automations/transport";
import { dispatch } from "@/lib/automations/dispatch";
import { POST as cron } from "@/app/api/cron/automations/route";
import { POST as update } from "@/app/api/account/automations/route";

const actor = {
  id: "00000000-0000-4000-8000-000000000001",
  full_name: "<script>alert()</script>",
  role: "sales" as const,
  email: "rep@example.org",
};
const report: Briefing = {
  actor,
  day: "2026-01-01",
  metrics: [{ label: "פגישות", value: 2 }],
  tasks: [
    { due: "2026-01-01", title: "היום", action: "לחזור ללקוח", path: "/sales" },
    {
      due: "2025-12-25",
      title: "<img src=x>",
      action: "לעדכן הצעה",
      path: "/sales",
    },
  ],
};
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
describe("daily briefing draft", () => {
  it.each([
    ["I want every morning at 9 to see what was done yesterday", "09:00"],
    ["כל בוקר ב־9 סיכום של אתמול", "09:00"],
    ["כל יום בשעה 8:45 דוח במייל", "08:45"],
    ["send the daily report at 7:15 pm", "19:15"],
    ["every day at 12 am email me", "00:00"],
    ["send me a report every morning at 9.", "09:00"],
    ["כל ערב ב-8 לשלוח דוח", "20:00"],
  ])("%s", (q, t) => expect(briefingTime(q)).toBe(t));
  it.each([
    "cancel daily report at 9",
    "email me at 9",
    "every day at 25:00 report",
    "כל יום ב-9 וב-17 דוח",
    "שלח כל יום ב9 מייל ל a@b.com",
    "every weekday at 9 email me",
    "daily report at 9:67",
    "daily report at 09:1",
    "מה היו המכירות אתמול?",
  ])("declines %s", (q) => expect(briefingTime(q)).toBeNull());
  it("escapes values, handles year boundaries and orders by urgency", () => {
    const { html, text } = renderBriefing(report, "https://example.com/");
    expect(html).not.toMatch(/<script|<img src=x/);
    expect(html.match(/<img /g)).toHaveLength(1);
    expect(html).toContain(
      "data:image/png;base64," +
        readFileSync("public/brand/gestelit-logo.png", "base64"),
    );
    expect(html).toContain("&lt;img");
    expect(html).toContain("31.12.2025");
    expect(text.indexOf("לעדכן")).toBeLessThan(text.indexOf("לחזור"));
    expect(html).toContain("https://example.com/account/automations");
    expect(
      renderBriefing({ ...report, tasks: [] }, "https://example.com").text,
    ).toContain("אין כרגע");
  });
});
it.each(["tasks", "metrics", "highlights"] as const)(
  "only renders the selected %s section in both formats",
  (section) => {
    const payload = {
      ...report,
      highlights: ["דוגמה לפעילות"],
      sections: [section],
    };
    const markers = {
      tasks: "לעדכן הצעה",
      metrics: "פגישות",
      highlights: "דוגמה לפעילות",
    };
    for (const mode of ["preview", "email"] as const) {
      const { html, text } = renderBriefing(
        payload,
        "https://example.com",
        mode,
      );
      for (const [key, value] of Object.entries(markers)) {
        expect(html.includes(value)).toBe(key === section);
        expect(text.includes(value)).toBe(key === section);
      }
      expect(html.includes("מה נעשה אתמול")).toBe(section !== "tasks");
      expect(html.includes("מה דחוף היום")).toBe(section === "tasks");
    }
  },
);
it("delivers inline HTML and plaintext to the account through a loopback capture server", async () => {
  vi.stubEnv("RESEND_API_KEY", "local-test").stubEnv(
    "RESEND_FROM",
    "app@example.org",
  );
  const received: string[] = [];
  const server = createServer(async (req, res) => {
    received.push(String(req.headers["idempotency-key"]));
    let body = "";
    for await (const part of req) body += part;
    received.push(body);
    res.end(JSON.stringify({ id: "local" }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw Error();
    await sendBriefing(report, "email/demo/2026-01-01", async (url, init) => {
      expect(url).toBe("https://api.resend.com/emails");
      return fetch("http://127.0.0.1:" + address.port, init);
    });
    expect(received[0]).toBe("email/demo/2026-01-01");
    expect(JSON.parse(received[1])).toMatchObject({
      to: [actor.email],
      attachments: [
        {
          filename: "gestelit-logo.png",
          content_id: "gestelit-logo",
          content: readFileSync("public/brand/gestelit-logo.png", "base64"),
        },
      ],
      html: expect.stringContaining('dir="rtl"'),
      text: expect.stringContaining("פגישות"),
    });
    expect(JSON.parse(received[1]).html).toContain('src="cid:gestelit-logo"');
    await expect(
      sendBriefing(
        report,
        "demo",
        async () => new Response("{}", { status: 429 }),
      ),
    ).rejects.toThrow("EMAIL_NOT_ACCEPTED");
  } finally {
    server.close();
  }
});
it("restricts push destinations and produces an encrypted Web Push request offline", () => {
  for (const value of [
    "http://web.push.apple.com/a",
    "https://web.push.apple.com:444/a",
    "https://fcm.googleapis.com.evil.test",
    "https://127.0.0.1/",
    "https://user@web.push.apple.com",
  ])
    expect(endpoint.safeParse(value).success).toBe(false);
  const keys = generateVAPIDKeys();
  const sub = subscription.parse({
    endpoint: "https://web.push.apple.com/demo",
    keys: {
      auth: Buffer.alloc(16).toString("base64url"),
      p256dh: keys.publicKey,
    },
  });
  const details = generateRequestDetails(sub, '{"kind":"alert"}', {
    vapidDetails: { subject: "mailto:dev@example.org", ...generateVAPIDKeys() },
  });
  expect(details.headers["Content-Encoding"]).toBe("aes128gcm");
  expect(details.body?.toString()).not.toContain("alert");
});
it("rejects forged destinations, role overrides and untrusted cron requests", async () => {
  vi.stubEnv("CRON_SECRET", "");
  expect((await cron(new Request("https://example.com"))).status).toBe(401);
  for (const extra of [
    { email: "bad@example.com" },
    { user_id: actor.id },
    { role: "admin" },
    { time: "24:00" },
    { sections: [] },
    { sections: ["metrics", "metrics"] },
    { sections: ["other"] },
    { topics: [] },
    { topics: ["hr"] },
  ]) {
    const res = await update(
      new Request("https://example.com", {
        method: "POST",
        body: JSON.stringify({
          action: "schedule",
          enabled: true,
          time: "09:00",
          ...extra,
        }),
        headers: { "Content-Type": "application/json" },
      }),
    );
    expect(res.status).toBe(400);
  }
});
it.each(["inactive", "downgraded", "paused", "retry", "last", "accepted"])(
  "dispatch rechecks access and records %s",
  async (mode) => {
    vi.stubEnv("RESEND_API_KEY", "local-test").stubEnv(
      "RESEND_FROM",
      "app@example.org",
    );
    const transport = vi.fn(async () => Response.json({ id: "local" }));
    vi.stubGlobal("fetch", transport);
    const state = vi.fn();
    const db = {
      rpc: (fn: string) =>
        fn === "claim_portal_deliveries"
          ? {
              data: [
                {
                  user_id: actor.id,
                  token: "demo",
                  lease: "lease",
                  attempts: mode === "last" ? 4 : 1,
                  kind: "email",
                  day: report.day,
                },
              ],
            }
          : fn === "get_daily_briefing"
            ? {
                data: { ...report, sections: ["metrics"] },
                error: ["retry", "last"].includes(mode),
              }
            : {
                maybeSingle: () => ({
                  data:
                    mode === "inactive"
                      ? null
                      : mode === "downgraded"
                        ? { ...actor, role: "purchasing" }
                        : actor,
                }),
              },
      from: () => ({
        select() {
          return this;
        },
        eq() {
          return this;
        },
        maybeSingle: () => ({ data: { email_enabled: mode !== "paused" } }),
        update(v: unknown) {
          state(v);
          return this;
        },
      }),
    };
    const result = await dispatch(
      db as unknown as Parameters<typeof dispatch>[0],
    );
    const expected =
      mode === "retry"
        ? "pending"
        : mode === "last"
          ? "failed"
          : mode === "accepted"
            ? "accepted"
            : "skipped";
    expect(result[expected]).toBe(1);
    expect(state).toHaveBeenCalledWith(
      expect.objectContaining({ state: expected }),
    );
    expect(transport).toHaveBeenCalledTimes(mode === "accepted" ? 1 : 0);
    if (mode === "accepted") {
      const init = (
        transport.mock.calls[0] as unknown as [string, RequestInit]
      )[1];
      const sent = JSON.parse(String(init.body));
      expect(sent.html).toContain("פגישות");
      expect(sent.html).not.toContain("לעדכן הצעה");
      expect(sent.text).not.toContain("לחזור ללקוח");
    }
  },
);
