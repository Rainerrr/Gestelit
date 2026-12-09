import { Suspense } from "react";
import { OpenInvoicesPage } from "./_components/open-invoices-page";

/** חשבוניות פתוחות (admin spec §5.16). Admin and purchasing (lib/nav/app-nav.ts). */
export default function Page() {
  return (
    <Suspense fallback={null}>
      <OpenInvoicesPage />
    </Suspense>
  );
}
