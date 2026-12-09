/**
 * Role rules for the UI (spec §6). The server enforces the same rules; these only decide what renders.
 */

type UserLike = { scopes?: readonly string[] | null } | null | undefined;

/** Manager or owner = has sales_team_view. */
export function isManager(user: UserLike) {
  return Boolean(user?.scopes?.includes("sales_team_view"));
}

/** Any of the ownership flags the different endpoints use. */
type ClientLike = { is_mine?: boolean | null; is_own?: boolean | null; is_own_customer?: boolean | null; isMine?: boolean | null } | null | undefined;

const ownsClient = (client: ClientLike) =>
  Boolean(client && (client.is_mine || client.is_own || client.is_own_customer || client.isMine));

/** Money and job cells: managers always; reps only on their own customers (H13). */
export function canSeeMoney(user: UserLike, client: ClientLike) {
  return isManager(user) || ownsClient(client);
}

type ActivityLike = {
  can_edit?: boolean | null;
  canEdit?: boolean | null;
  logged_by_viewer?: boolean | null;
  loggedByViewer?: boolean | null;
  logger_sales_user_id?: string | null;
  loggerId?: string | null;
  sales_user_id?: string | null;
} | null | undefined;

/** Only the logger may edit an activity (managers included). */
export function canEditActivity(user: ({ id?: string } & NonNullable<UserLike>) | null | undefined, row: ActivityLike) {
  if (!row || !user) return false;
  if (row.can_edit != null) return row.can_edit;
  if (row.canEdit != null) return row.canEdit;
  if (row.logged_by_viewer != null) return row.logged_by_viewer;
  if (row.loggedByViewer != null) return row.loggedByViewer;
  const logger = row.logger_sales_user_id ?? row.loggerId ?? row.sales_user_id ?? null;
  return Boolean(user.id && logger && logger === user.id);
}
