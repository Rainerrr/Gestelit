import { NextResponse } from "next/server";
import { requireHrAccess } from "@/lib/auth/hr-guard";
import {
  ComplaintActionError,
  createComplaintAttachmentUrl,
  fetchComplaintDetail,
} from "@/lib/data/complaints";
import { hrRouteError, UUID_PATTERN } from "../../_route-utils";

export const dynamic = "force-dynamic";

/** Redirects to a 60-second signed link for the case photo. */
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    await requireHrAccess();
    const { id } = await context.params;
    if (!UUID_PATTERN.test(id)) throw new ComplaintActionError("NOT_FOUND");
    const detail = await fetchComplaintDetail(id);
    const path = detail?.complaint.attachment_path;
    if (!path) throw new ComplaintActionError("NOT_FOUND");
    const url = await createComplaintAttachmentUrl(path);
    return NextResponse.redirect(url, {
      status: 302,
      headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    });
  } catch (error) {
    return hrRouteError(error);
  }
}
