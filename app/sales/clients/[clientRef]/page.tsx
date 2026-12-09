import { Suspense } from "react";
import { notFound } from "next/navigation";
import { normalizeSalesClientRef } from "@/lib/data/sales-client-reference";
import { CustomerPage } from "@/components/sales/customers/customer-page";

type PageProps = {
  params: Promise<{ clientRef: string }>;
};

/** Customer page (spec §4.7). The server decides full or limited mode; the page only renders what it gets. */
export default async function SalesClientProfilePage({ params }: PageProps) {
  const { clientRef } = await params;
  const normalized = normalizeSalesClientRef(clientRef);
  if (!normalized) notFound();
  return (
    <Suspense fallback={null}>
      <CustomerPage clientRef={normalized} />
    </Suspense>
  );
}
