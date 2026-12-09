"use client";

import type { ReactNode } from "react";

/**
 * @deprecated The portal AppShell (components/kit/shell/app-shell.tsx) now hosts NotificationProvider for every
 * portal page. Kept as a pass-through so old imports compile; deleted by the sweep (S).
 */
export const AdminProviders = ({ children }: { children: ReactNode }) => <>{children}</>;
