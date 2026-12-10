export const XLSX_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** The xlsx download response: ASCII fallback name plus the Hebrew name (RFC 5987). No exceljs here. */
export function xlsxResponse(body: Uint8Array, filename: string) {
  // Hebrew is stripped from the fallback: keep what is left (dates, Latin words) behind a neutral "gestelit-" prefix,
  // never a name that starts with "-" ("-1.1.2026-10.12.2026.xlsx").
  const stem = filename.replace(/\.xlsx$/i, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-+/g, "-").replace(/^[-.]+|[-.]+$/g, "");
  const ascii = `${/^gestelit/i.test(stem) ? stem : ["gestelit", stem].filter(Boolean).join("-")}.xlsx`;
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": XLSX_CONTENT_TYPE,
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control": "no-store",
    },
  });
}
