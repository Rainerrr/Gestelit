import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { PortalUser } from "@/lib/auth/portal-session";
import { allowedItems, type ReportPlan } from "./items";
import { planSchema } from "./plan";

const schema = z.strictObject({
  plan: planSchema,
  revision: z.string().nullable(),
  expires: z.number(),
});
function signature(body: string, user: PortalUser) {
  const key =
    process.env.PORTAL_SESSION_SECRET ||
    process.env.ADMIN_SESSION_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw Error("NO_SIGNING_KEY");
  return createHmac("sha256", key)
    .update(
      JSON.stringify([
        "daily-report-v1",
        user.id,
        user.portal_role,
        user.email,
        user.session_version,
        body,
      ]),
    )
    .digest("base64url");
}
export function previewToken(
  user: PortalUser,
  plan: ReportPlan,
  revision: string | null,
) {
  const body = Buffer.from(
    JSON.stringify({ plan, revision, expires: Date.now() + 15 * 60_000 }),
  ).toString("base64url");
  return body + "." + signature(body, user);
}
export function verifyPreview(user: PortalUser, token: string) {
  const parts = token.split(".");
  const expected = Buffer.from(signature(parts[0], user)),
    given = Buffer.from(parts[1] ?? "");
  if (
    parts.length !== 2 ||
    given.length !== expected.length ||
    !timingSafeEqual(given, expected)
  )
    throw Error("STALE_PREVIEW");
  const draft = schema.parse(
    JSON.parse(Buffer.from(parts[0], "base64url").toString()),
  );
  if (
    draft.expires <= Date.now() ||
    draft.plan.items.some((id) => !allowedItems(user.portal_role).includes(id))
  )
    throw Error("STALE_PREVIEW");
  return draft;
}
