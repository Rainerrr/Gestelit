/**
 * Hebrew labels for AI evidence sources (plan G8). The chat shows the label;
 * the technical view/table name stays available only as a tooltip.
 * tests/unit/ai-source-labels.test.ts fails when a tool cites a source that
 * has no label here.
 */
export const AI_SOURCE_LABELS: Record<string, string> = {
  bina_quote_history: "הצעות מחיר מבינה",
  // Procurement
  mart_procurement_invoice_lines: "שורות חשבוניות ספק (BINA)",
  procurement_data_check: "בדיקת נתוני רכש",
  mart_bina_purchase_flow: "בקשות רכש ותעודות קליטה (BINA)",
  supplier_capabilities: "יכולות ומחירוני ספקים",
  supplier_roles: "סיווג ספקים",
  bina_purchasing_archive: "מסמכי רכש ויבוא מבינה",
  import_files: "תיקי ייבוא",
  import_cost_lines: "שורות עלות ייבוא",
  landed_cost_defaults: "ברירות מחדל לעלות ייבוא",
  paper_item_catalog: "סיווג סוגי נייר",
  operations_tasks: "משימות הנהלה",
  mart_bina_supplier_aging: "יתרות ספקים (BINA)",
  // Production and floor
  bina_dfhazmrashi: "פקודות עבודה (BINA)",
  bina_dfshelita: "מסלולי תחנות (BINA)",
  mart_bina_work_order_status: "סטטוס פקודות עבודה (BINA)",
  mart_bina_incoming_work_orders: "פקודות עבודה נכנסות (BINA)",
  mart_bina_material_readiness: "מוכנות חומרים לפקודות עבודה",
  mart_bina_route_suggestions: "מסלולי תחנות מוצעים",
  mart_gestelit_bina_reconciliation: "השוואת BINA לעבודות במערכת",
  stg_bina_production_rows: "שורות ייצור (BINA)",
  jobs: "עבודות במערכת",
  job_items: "מוצרים בעבודות",
  job_item_steps: "תחנות במסלול המוצר",
  job_item_progress: "התקדמות מוצרים",
  "jobs + job_item_progress": "עבודות והתקדמות במערכת",
  wip_balances: "יתרות בין תחנות",
  sessions: "משמרות עבודה",
  status_events: "סטטוסים במשמרות",
  reports: "דיווחי רצפה",
  labor_worker_days: "נוכחות ושעות לפי יום",
  attendance: "החתמות נוכחות",
  mart_job_labor: "שעות עבודה לפי פק״ע",
  hourly_rates: "תעריפי שכר שעתי",
  stations: "תחנות ותחזוקה",
  // Finance, sales and deliveries
  mart_bina_finance: "חשבוניות וחובות (BINA; חוב לקוחות משוער לפי סימון שולם)",
  mart_bina_finance_transactions: "תנועות כספיות (BINA; חוב לקוחות משוער לפי סימון שולם)",
  mart_bina_finance_summary_by_currency_confidence: "סיכום כספי לפי מטבע",
  mart_bina_sales_status: "חשבוניות לקוח (BINA)",
  mart_bina_delivery_status: "תעודות משלוח (BINA)",
  mart_sales_activity_scoped: "פעילויות מכירה",
  mart_sales_bina_orders: "פקודות עבודה של לקוחות",
  mart_sales_job_status: "פקודות עבודה ומצב ברצפה",
  mart_sales_bina_invoices: "חשבוניות לקוחות",
  mart_sales_client_activity: "פעילות לפי לקוח",
  mart_sales_client_activity_scoped: "פעילות לפי לקוח",
  mart_sales_client_dormancy: "תיק לקוחות והיסטוריית פנייה",
  sales_activity_logs: "יומן מכירות",
  // Overview, quality and sync
  mart_bina_overview_kpis: "סיכום תפעולי (BINA)",
  mart_bina_cross_domain_risk: "סיכונים חוצי תחומים",
  mart_bina_data_quality: "איכות נתונים",
  mart_bina_sync_coverage: "כיסוי הסנכרון",
  mart_bina_sync_health: "תקינות הסנכרון",
  mart_bina_metric_trust: "אמינות מדדים",
  rpc_bina_dashboard_summary: "סיכום לוח הבקרה",
  semantic_bina_metrics: "מדדים מאושרים",
  bina_source_contracts: "הגדרות מקורות BINA",
  bina_sync_runs: "ריצות סנכרון",
  bina_sync_table_runs: "סנכרון לפי טבלה",
  bina_sync_log: "יומן סנכרון",
  assistant_draft: "טיוטה שנוצרה בשיחה",
  "semantic-catalog": "מפת כיסוי הנתונים",
  "stg_*": "נתוני BINA מעובדים",
  "mart_*": "דוחות BINA מסוכמים",
};

export function aiSourceLabel(source: string | null | undefined): string {
  if (!source) return "מקור נתונים";
  // Sources already named in Hebrew (e.g. the user's memory, "הזיכרון שלי") are shown as is.
  if (/[א-ת]/.test(source)) return source;
  return AI_SOURCE_LABELS[source] ?? "מקור נתונים נוסף";
}
