import { isAuthorizedCronRequest } from "@/lib/auth/cron";
import { dispatch } from "@/lib/automations/dispatch";
export const runtime = "nodejs";
export async function POST(request: Request) {
  if (!isAuthorizedCronRequest(request))
    return Response.json({ error: "UNAUTHORIZED" }, { status: 401 });
  if (process.env.GESTELIT_AUTOMATIONS !== "cron")
    return Response.json({ error: "CRON_DISABLED" }, { status: 503 });
  try {
    return Response.json(await dispatch());
  } catch {
    return Response.json({ error: "DISPATCH_UNAVAILABLE" }, { status: 503 });
  }
}
