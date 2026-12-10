import { headers } from "next/headers";
import { resolveComplaintsOrigin } from "@/lib/complaints/public-url";
import { StationPosters } from "./_components/station-posters";

export const dynamic = "force-dynamic";

// R12: the bare print page has no PageHeader, so the screen name goes in the metadata title.
export const metadata = { title: "פוסטרים עם QR לתחנות · Gestelit" };

// Printable A4 station posters (B8, admin spec §5.9). Each QR opens the worker login with ?station=CODE, so posters
// printed from the old /admin/manage/stations/posters stay valid. Access: canOpenPage (nav config: תחנות).
// The origin rule is the same one the complaints poster uses. The shell renders this page bare (print).
export default async function StationPostersPage({ searchParams }: { searchParams: Promise<{ station?: string }> }) {
  const requestHeaders = await headers();
  const { station } = await searchParams;
  const origin = resolveComplaintsOrigin({
    nodeEnv: process.env.NODE_ENV,
    publicAppUrl: process.env.PUBLIC_APP_URL,
    renderExternalUrl: process.env.RENDER_EXTERNAL_URL,
    host: requestHeaders.get("host"),
  });
  return <StationPosters origin={origin} only={typeof station === "string" ? station : undefined} />;
}
