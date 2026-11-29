"use client";
import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { usePortal } from "@/contexts/PortalContext";
import { canOpenPage, landingForRole } from "@/lib/auth/portal-policy";
export const useAdminGuard = () => {
  const { user, loading, error } = usePortal(),
    path = usePathname(),
    router = useRouter();
  const hasAccess = !!user && canOpenPage(user.portal_role, path);
  useEffect(() => {
    if (!loading && !error && !hasAccess)
      router.replace(user ? landingForRole(user.portal_role) : "/sign-in");
  }, [user, loading, error, hasAccess, router]);
  return { hasAccess: !loading && !error && hasAccess, isValidating: loading };
};
