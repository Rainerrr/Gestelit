import { ForbiddenError } from "@/lib/auth/permissions";
import { getSalesSessionUser, type SalesScope } from "@/lib/auth/sales-session";
import { requireSalesAdmin } from "@/app/api/admin/sales-daily-log/_route-utils";

/**
 * Customer assignment (admin spec §5.22) is open to the portal admin and to sales users with sales_team_view.
 * Writes (POST) also need sales_client_manage. Admin passes through the named-account admin gate; anyone else is
 * checked against the persisted sales roles. A rep, purchasing, or a signed-out caller is refused; a failure to read
 * the sales roles fails closed (403), never open.
 */
export async function requireSalesCustomersAccess(request: Request, { write = false }: { write?: boolean } = {}) {
  try {
    return await requireSalesAdmin(request);
  } catch (adminError) {
    if (!(adminError instanceof ForbiddenError)) throw adminError;
    const needed: SalesScope[] = write ? ["sales_team_view", "sales_client_manage"] : ["sales_team_view"];
    const user = await getSalesSessionUser().catch(() => null);
    if (!user) throw adminError;
    if (!needed.every((scope) => user.scopes.includes(scope))) throw new ForbiddenError("Sales team access required");
    return { user };
  }
}
