/**
 * Customer "open debt", "overdue" and "debt age" come from BINA's Shulam (paid) flag on
 * customer invoices. Receipts are recorded only in Hashavshevet and are not synced, so an
 * invoice stays "open" until someone ticks Shulam in BINA: the figures likely overstate.
 * Supplier balances come from BINA's debts table (balance), not from this flag.
 */
export const CUSTOMER_DEBT_CAVEAT_HE = "הערכה לפי סימון 'שולם' בבינה; קבלות נרשמות בחשבשבת ואינן מסונכרנות";
export const CUSTOMER_DEBT_NOTE = `Customer open debt / overdue / debt age (kind customer_invoice, paid_status open_inferred) is an ESTIMATE from BINA's Shulam flag; receipts are recorded only in Hashavshevet and are not synced, so it likely overstates. Never present it as firm customer receivables; say: ${CUSTOMER_DEBT_CAVEAT_HE}. Supplier debt rows (kind debt) use BINA's balance and are not affected.`;
