"use client";

import { PortalProvider } from "@/contexts/PortalContext";
import { ThemeProvider } from "@/components/providers/theme-provider";
import { LanguageProvider } from "@/contexts/LanguageContext";
import { WorkerSessionProvider } from "@/contexts/WorkerSessionContext";
import { ToastProvider } from "@/contexts/ToastContext";
import type { ReactNode } from "react";

type AppProvidersProps = {
  children: ReactNode;
};

export function AppProviders({ children }: AppProvidersProps) {
  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="light"
      storageKey="gestelit-operations-theme"
      enableSystem={false}
      disableTransitionOnChange
    >
      <LanguageProvider>
        <WorkerSessionProvider>
          <ToastProvider>
            <PortalProvider>{children}</PortalProvider>
          </ToastProvider>
        </WorkerSessionProvider>
      </LanguageProvider>
    </ThemeProvider>
  );
}
