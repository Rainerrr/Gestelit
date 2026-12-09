import { getPortalSessionUser } from "@/lib/auth/portal-session";
import { isTableExportId } from "@/lib/ai/tables/store";
import { loadAiTableView, type AiTableView } from "@/lib/ai/tables/view";
import { AiTablePage } from "./_components/ai-table-page";

export const dynamic = "force-dynamic";

/**
 * "⤢ פתיחה כטבלה" (admin spec §5.25): the full table behind a ✦ answer. Owner only; the stored spec is re-run on
 * every view (and by "רענון"), so the numbers are current. Page-view is read-only (R14: no POST on view).
 */
export default async function AskTablePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getPortalSessionUser();
  const view: AiTableView = !user ? { status: "forbidden" } : !isTableExportId(id) ? { status: "not_found" } : await loadAiTableView(id, { id: user.id, role: user.portal_role });
  return <AiTablePage id={id} view={view} />;
}
