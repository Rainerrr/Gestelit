import OperationsPage from "@/app/admin/operations/page";
import { PortalGate } from "@/contexts/PortalContext";
export default function PurchasingPage() {
  return (
    <PortalGate>
      <OperationsPage purchasingOnly />
    </PortalGate>
  );
}
