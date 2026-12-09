import { headers } from "next/headers";
import { resolveComplaintsOrigin } from "@/lib/complaints/public-url";
import { StationPosters } from "./_components/station-posters";

export const dynamic = "force-dynamic";

// Printable A4 station posters (B8). Each QR opens the worker login with
// ?station=CODE. Access is enforced by the admin layout's portal gate
// (canOpenPage: /admin/* is admin-only), and the station list comes from the
// admin stations API. The origin rule is the same one the complaints poster uses.
export default async function StationPostersPage() {
  const requestHeaders = await headers();
  const origin = resolveComplaintsOrigin({
    nodeEnv: process.env.NODE_ENV,
    publicAppUrl: process.env.PUBLIC_APP_URL,
    renderExternalUrl: process.env.RENDER_EXTERNAL_URL,
    host: requestHeaders.get("host"),
  });
  return <StationPosters origin={origin} />;
}
