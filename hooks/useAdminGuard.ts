"use client";
import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { usePortal } from "@/contexts/PortalContext";
import { canOpenPage, landingForRole } from "@/lib/auth/portal-policy";
import { signInPathFor } from "@/lib/auth/next-path";
export const useAdminGuard = () => {
  const { user, loading, error } = usePortal(),
    path = usePathname(),
    router = useRouter();
  const hasAccess = !!user && canOpenPage(user.portal_role, path);
  useEffect(() => {
    if (!loading && !error && !hasAccess)
      router.replace(
        user
          ? landingForRole(user.portal_role)
          : signInPathFor(path, typeof window === "undefined" ? "" : window.location.search),
      );
  }, [user, loading, error, hasAccess, router, path]);
  return { hasAccess: !loading && !error && hasAccess, isValidating: loading };
};
