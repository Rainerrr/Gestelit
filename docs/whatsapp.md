# WhatsApp "גסטליט" (plan 4.1 / S7)

Built, tested, and **off**. Nothing is sent and the webhook answers 404 until all of these are set:

| Env | Meaning |
|-----|---------|
| `WHATSAPP_ENABLED` | `1` or `true` turns the channel on |
| `WHATSAPP_TOKEN` | Meta Cloud API access token |
| `WHATSAPP_PHONE_NUMBER_ID` | the business number's id |
| `WHATSAPP_APP_SECRET` | checks `X-Hub-Signature-256` on every webhook POST |
| `WHATSAPP_VERIFY_TOKEN` | Meta's one-time GET when the webhook is configured |
| `WHATSAPP_OTP_TEMPLATE` | optional: approved authentication template for link codes |
| `WHATSAPP_FOLLOWUP_TEMPLATE`, `WHATSAPP_QUOTE_TEMPLATE` | optional: S4 / S3 reminder templates |
| `WHATSAPP_LIMIT_PER_10_MIN`, `WHATSAPP_LIMIT_PER_DAY` | per-phone inbound limits (default 10 and 100) |

Webhook URL: `/api/whatsapp/webhook` (subscribe to `messages`).

## How identity works
- A portal user links their own number in **החשבון שלי**: a 6-digit code (10 minutes, 5 tries, 5 codes an hour) goes to that number; entering it marks the link verified. Every step is written to `portal_access_audit`.
- An inbound message is answered only when its phone has a verified, unrevoked link of an active user. Identity comes from that lookup, never from the message text.
- Sales users get `runSalesChat` in their own scope (team only if their roles grant `sales_team_view`); admin and purchasing users get the orchestrator with their role.
- Any other number gets one fixed, data-free refusal a day, and its text is not stored.
- Outbound (`lib/whatsapp/send.ts`) goes only to verified staff links; the only text an unverified number can receive is the fixed refusal. Customers never have a link.

## Tables
`portal_whatsapp_links`, `whatsapp_messages` (history, redelivery de-duplication and the persistent rate limit). Migration `20261210170000_whatsapp_portal_links.sql`.

## AI memory
`lib/whatsapp/memory-hook.ts` is the integration point for the memory package (`buildMemoryContext`).
