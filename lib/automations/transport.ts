import { z } from "zod";
import { sendNotification } from "web-push";
import { type Briefing, renderBriefing, inlineLogo } from "./briefing";

export function emailReady() {
  return !!(
    process.env.RESEND_API_KEY?.trim() && process.env.RESEND_FROM?.trim()
  );
}
export function pushKey() {
  return process.env.VAPID_PRIVATE_KEY && process.env.VAPID_SUBJECT
    ? process.env.VAPID_PUBLIC_KEY || null
    : null;
}
export function appOrigin() {
  return new URL(
    process.env.PUBLIC_APP_URL ||
      process.env.RENDER_EXTERNAL_URL ||
      "https://gestelit.onrender.com",
  ).origin;
}

export async function sendBriefing(
  report: Briefing,
  token: string,
  transport: typeof fetch = fetch,
) {
  if (!emailReady() || !z.email().safeParse(report.actor.email).success)
    throw Error("EMAIL_CONFIG");
  const response = await transport("https://api.resend.com/emails", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(12000),
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + process.env.RESEND_API_KEY!.trim(),
      "Idempotency-Key": token,
    },
    body: JSON.stringify({
      from: process.env.RESEND_FROM,
      to: [report.actor.email],
      ...renderBriefing(report, appOrigin(), "email"),
      attachments: [inlineLogo()],
    }),
  });
  if (!response.ok || !(await response.json()).id)
    throw Error("EMAIL_NOT_ACCEPTED");
}

export const endpoint = z
  .string()
  .url()
  .max(2000)
  .refine((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.port &&
      !url.password &&
      !url.username &&
      !url.hash &&
      ([
        "fcm.googleapis.com",
        "updates.push.services.mozilla.com",
        "web.push.apple.com",
      ].includes(url.hostname) ||
        url.hostname.endsWith(".notify.windows.com") ||
        url.hostname.endsWith(".push.apple.com"))
    );
  });
export const subscription = z.object({
  endpoint,
  keys: z.object({
    auth: z.string().regex(/^[\w-]{22}$/),
    p256dh: z.string().regex(/^[\w-]{87}$/),
  }),
});
export async function pushAlert(
  device: z.infer<typeof subscription>,
  kind: "priority" | "alert",
  path: string,
) {
  const publicKey = pushKey();
  if (!publicKey) throw Error("PUSH_CONFIG");
  try {
    await sendNotification(
      subscription.parse(device),
      JSON.stringify({ kind, path }),
      {
        TTL: 900,
        timeout: 10000,
        urgency: "normal",
        topic: "gestelit-" + kind,
        vapidDetails: {
          publicKey,
          privateKey: process.env.VAPID_PRIVATE_KEY!,
          subject: process.env.VAPID_SUBJECT!,
        },
      },
    );
    return "accepted";
  } catch (error) {
    if (
      error instanceof Error &&
      "statusCode" in error &&
      [404, 410].includes(Number(error.statusCode))
    )
      return "expired";
    throw Error("PUSH_NOT_ACCEPTED");
  }
}
