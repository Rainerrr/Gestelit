# BINA price quote history

Open /sales/quotes from Customers, or from an authorized customer’s Quotes section.
Search and AI read the same snapshot. Only a user’s current assigned matching cards
and their own shared-code quotes (approved exact salesperson aliases) are visible
in personal scope. Managers can browse the archive. A customer name is a search
term, never a grant. CRM references come from distinct 35→6 source links.
A draft is an editable, temporary copy. Download or copy it before closing.
The library never sends a quote, sets a sent date or schedules a reminder.

Run scripts/sync-bina-quotes.py with Python, pymssql and requests on a trusted
VPN-connected runner. Supply BINA_SQL_SERVER (host:port), BINA_SQL_DB,
BINA_SQL_USER (bina_readonly), BINA_SQL_PASSWORD, NEXT_PUBLIC_SUPABASE_URL and
SUPABASE_SERVICE_ROLE_KEY from protected runtime configuration. Use one runner.
Hourly runs refresh the two newest 2,000-ID printing partitions and the standard
quote series. The first run each 24h or --full checks the entire history.
Check the JSON success log and last update in the UI. An interrupted run leaves
the previous manifest active. Only a private Supabase Storage bucket receives
writes. Unchanged partitions are reused. Retain old partitions while a manifest
can still be cached. Never grant public bucket access or log source rows.

The cache shares immutable data across requests. Customer authorization is
re-read for each request. Historical quote amounts are ILS by company policy. VAT is never inferred.
Missing dates are excluded from bounded searches. Current prices, internal cost
breakdowns and production machine settings are outside this library.
