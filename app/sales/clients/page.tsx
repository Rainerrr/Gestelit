import { Suspense } from "react";
import { ClientsPage } from "@/components/sales/customers/clients-page";

/** לקוחות (spec §4.6). Reads its filters from the URL, hence the Suspense boundary. */
export default function SalesClientsPage() {
  return (
    <Suspense fallback={null}>
      <ClientsPage />
    </Suspense>
  );
}
