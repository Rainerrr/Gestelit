import { ForbiddenError, UnauthorizedError } from "./permissions";
import { getPortalSessionUser, type PortalUser } from "./portal-session";
import { canAccessHr } from "./hr-access";

/** Server guard for every HR API route. */
export async function requireHrAccess(): Promise<PortalUser> {
  const user = await getPortalSessionUser();
  if (!user) throw new UnauthorizedError("Sign in required");
  if (!canAccessHr(user)) throw new ForbiddenError("Module access denied");
  return user;
}
