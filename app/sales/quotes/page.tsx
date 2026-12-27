import { Suspense } from "react";
import { QuoteLibrary } from "@/components/sales/customers/quote-library";

export default function QuoteHistoryPage() {
  return (
    <Suspense>
      <QuoteLibrary />
    </Suspense>
  );
}
