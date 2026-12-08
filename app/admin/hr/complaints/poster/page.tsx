import { headers } from "next/headers";
import { complaintsFormUrl, resolveComplaintsOrigin } from "@/lib/complaints/public-url";
import { ComplaintsPoster } from "../_components/complaints-poster";

export const dynamic = "force-dynamic";

// Printable A4 poster. Access is enforced by the admin layout's portal gate
// (canOpenPage -> canAccessHr) like every other /admin/hr page.
export default async function ComplaintsPosterPage() {
  const requestHeaders = await headers();
  const origin = resolveComplaintsOrigin({
    nodeEnv: process.env.NODE_ENV,
    publicAppUrl: process.env.PUBLIC_APP_URL,
    renderExternalUrl: process.env.RENDER_EXTERNAL_URL,
    host: requestHeaders.get("host"),
  });
  return <ComplaintsPoster url={complaintsFormUrl(origin)} />;
}
