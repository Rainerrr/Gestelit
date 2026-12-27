# Customer directory

The single Render web instance starts the scheduler only when the server secret
`BINA_CUSTOMERS_TOKEN` is present. Remove it and restart to pause. Keep the
token out of the build and browser environment. Before adding a second replica,
move this task to a single scheduler or add a shared lease.

The vendor uses POST even for reads. The reader fixes the destination, rejects
redirects, allows only query type 2626, and discards contact and attachment fields.
Only Supabase receives upserts. The existing approved alias trigger assigns new
accounts and preserves manual ownership. Missing records are never deleted.

* After boot and hourly at :17, check the next IDs, allowing gaps and using
  the highest document customer code as a hint. At most eight serial queries.
* At 03:17 Israel time, reconcile known IDs using the unfiltered window, blank
  group, salesperson partitions and targeted reads. Require coverage of all
  known IDs. Stop after 48 requests. Writes are limited to changed master
  fields in batches of up to 200, preserving unrelated fields.
* Inspect Render logs for `[customer-sync]`. Check `full`, `seen`, `changed`,
  `calls`, `ms` and any `reason`. A failed fetch is not retried in a loop.
  Investigate missing or renamed cards at source if coverage fails. Never drop
  cards to make a check pass. Re-running after an interrupted write is safe.

The vendor's unfiltered listing stops at 3,000. There is no documented total,
cursor or changed-since filter. Coverage is measured against the existing index
and discovered cards. A nonsequential new code in an unknown partition with
no documents can escape discovery. Compare with a periodic authoritative export
or use vendor pagination when available.

With production server variables supplied securely, a non-writing check is
`node --input-type=module -e 'import {syncCustomers} from "./lib/server/bina-customer-sync.mjs"; console.log(await syncCustomers({full:true,dry:true}))'`.
