import { ForbiddenError, requireAdminPassword } from "@/lib/auth/permissions";
import { canAccessHr } from "@/lib/auth/hr-access";

/** Server-side gate for HR API routes: signed-in portal user with HR access (Q1: admin). */
export async function requireHrUser(request: Request) {
  const { user } = await requireAdminPassword(request);
  if (!canAccessHr(user)) throw new ForbiddenError("HR access required");
  return user;
}
