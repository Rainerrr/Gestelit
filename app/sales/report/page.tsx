import { ReportPage } from "@/components/sales/report/report-page";

/**
 * /sales/report (spec §2.2, §4.4): the quick report as a standalone page, for deep links (bell, AI) and refresh.
 * Same form as the sheet; after send it routes to /sales.
 */
export default async function SalesReportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const one = (key: string) => {
    const value = query[key];
    return (Array.isArray(value) ? value[0] : value) || null;
  };
  return (
    <ReportPage
      params={{ client: one("client"), type: one("type"), resolves: one("resolves"), edit: one("edit"), voice: one("voice") === "1" }}
    />
  );
}
