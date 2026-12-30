# BINA purchasing and imports

The SQL Server source is BinaW1, accessed by bina_readonly. The extractor uses SELECT only. It needs BINA_SQL_SERVER, BINA_SQL_DB, BINA_SQL_USER and BINA_SQL_PASSWORD. Use the existing protected Mac runner and the Gestelit VPN. Keep credentials and downloaded files out of the repository.

- Run scripts/sync-bina-purchasing.py without flags to read and count only. With --publish it writes compressed, content-addressed files to the private Gestelit Supabase bucket bina-procurement-v1 and verifies changed objects before replacing index.json. Server-side reads verify hashes and counts. Index cache lifetime is two minutes.
- The com.82labs.gestelit.purchasing LaunchAgent checks hourly while the Mac is available. The current and previous work years and directories refresh each run. The first run, a year change, --full or a 24-hour gap since the last full read refreshes history, movements and allocations. Check PurchaseSync/status.log in the Gestelit Application Support directory and compare synced and full in the index. A disconnected VPN leaves the previous data in place.
- A drop greater than 3% in a prior partition stops publication. Check source coverage before retrying. To recover from incorrect data, suspend the runner, verify a saved prior index against its objects and restore that index, or republish a corrected full read. Rolling back the application image leaves the archive and supplier roles intact.
- scripts/seed-bina-supplier-roles.py previews the mapping. The optional --apply inserts only missing roles in Gestelit. Existing assignments take precedence. Review remaining suppliers on the suppliers page.

## Checks

Compare document dates in Asia/Jerusalem, independently of work-year partition. Check counts and sums per supplier against the live invoice feed. Ambiguous lines remain in storage. Only reconciled invoices with a known ILS basis use Sahacol as an ILS amount. Keep Mhir and the original currency separate. Paper units derived from dimensions or price and exchange rate are estimates.

Use get_purchase_advisor only through the admin or purchasing role. Test orders, requests, and an invoice by document number. Compare import_register with the import page and alerts with the purchasing page. Import orders require an explicit title. Invoice links require matching supplier and order number. Overseas raw material invoices can exist without linked orders. Never add order and invoice totals. Final cost needs separate freight, handling and other costs. Empty import files cannot establish zero overruns.

Price signals compare matching SKU, description and unit within 180 days, similar quantities and at least a 5% price difference. Stock is the latest snapshot even for historical date filters. Check physical quantities and obtain a current quote before ordering. These views generate no orders or emails.

## Paper import tracking

The title after trimming must equal ייבוא. Count positive item lines and ignore comments. An item starting with Y or y is complete, independent of invoices. An order with both prefixes is partial. Older entries without Y need review. The screen uses order dates and reconciles against linked invoices through today. Keep the invoice-date register separate.

Use sheets × width in cm × height in cm × grams per square metre / 10,000,000,000. The three confirmed 2026 tonnage orders are keyed by vendor, year, order, SKU and quantity. Use the last three numeric SKU groups for GSM, length and width, ignoring the family and Y prefix. Conflicting descriptions are flagged and never override a code. Review other small quantities. The Python reader extracts only currency and price bands from Hearot. Unknown bands and missing prices stay blank. Estimate each line before rounding the total. Compare by vendor, order, normalized item and invoice rate. Duplicate items, unknown exchange rates or incomplete links cannot support a full cost comparison. No shipping status or landed cost can be inferred.
