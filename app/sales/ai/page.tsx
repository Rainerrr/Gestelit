import { Suspense } from "react";
import { AskPage } from "@/components/sales/ai/ask-page";

/** שאלו את הנתונים (spec §4.10): the phone home of the ask chat; desktop opens the left AskSheet instead (?ask=1). */
export default function SalesAiPage() {
  return (
    <Suspense fallback={null}>
      <AskPage />
    </Suspense>
  );
}
