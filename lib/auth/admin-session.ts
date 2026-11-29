import { cookies } from "next/headers";
import { getPortalSessionUser } from "./portal-session";
/** Legacy shared-admin cookies no longer grant access. */
export function verifyAdminSessionToken(
  _token: string | null | undefined,
): boolean {
  void _token;
  return false;
}
export async function hasAdminSession(): Promise<boolean> {
  return (await getPortalSessionUser())?.portal_role === "admin";
}
export async function clearAdminSession(): Promise<void> {
  const jar = await cookies();
  jar.delete("admin_session");
  jar.delete("sales_session");
}
