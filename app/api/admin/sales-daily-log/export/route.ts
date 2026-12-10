import { requireSalesAdmin, salesListParams, salesRouteError } from "../_route-utils";
import { fetchSalesReportData } from "@/lib/data/sales-log";
import { createSalesWorkbook, salesWorkbookFilename, salesWorkbookResponse, type SalesWorkbookOptions } from "@/lib/reports/sales-workbook";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    await requireSalesAdmin(request);
    const filters = salesListParams(request);
    const report = await fetchSalesReportData(filters);
    const options: SalesWorkbookOptions = { scope: "admin", area: "יומן מכירות", filters };
    const workbook = await createSalesWorkbook(report, options);
    return salesWorkbookResponse(workbook, salesWorkbookFilename(report, options));
  } catch (error) {
    return salesRouteError(error, "SALES_EXPORT_FAILED");
  }
}
