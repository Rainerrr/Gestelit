# Visual review for the print shop

Compare the rendered product with actual application screenshots at each design review. Put each pair at a comparable scale. Start with the decision the person needs to make. Record which interaction is easier in the reference, what Gestelit changes for a Hebrew print shop, and what the current API cannot answer.

| Person and decision | Screens to compare | What to check in Gestelit |
| --- | --- | --- |
| Manager deciding which department needs help | [ePRO job board](https://www.printmis.com/en/print-production-planning-software) and [Linear Insights](https://linear.app/docs/insights) | The busiest late stage is legible. The graph connects to the matching orders. On a phone, late jobs, faults and today's deliveries fit before the fixed navigation. |
| Planner deciding which order to investigate | [Katana schedule](https://support.katanamrp.com/en/articles/5914378-how-to-use-the-make-screen-schedule) | Identify the customer, work order and delivery date together. Distinguish already late orders from the separate seven-day window. Shop-floor work can overlap BINA orders. |
| Manager asking about a selected stage | [Linear Agent](https://linear.app/docs/linear-agent) | The desktop assistant opens on the left and keeps the source visible. Check the selected stage in the editable question before sending. A stale snapshot must never trigger a new query. |
| Rep preparing a call on a phone | [Attio mobile](https://attio.com/help/reference/tools-and-extensions/attio-on-mobile) and [HubSpot sales workspace](https://knowledge.hubspot.com/prospecting/use-guided-execution-in-the-sales-workspace) | Show the basis for contact. Activity age alone cannot establish a follow-up date. Changing accounts clears phone and contact details. Check limited access, missing numbers and a failed profile request. |
| Operator choosing a machine | [Odoo Shop Floor](https://www.odoo.com/documentation/19.0/applications/inventory_and_mrp/manufacturing/shop_floor/shop_floor_overview.html) and [PrintVis](https://printvis.com/shop-floor-management/) | Scan by department, machine code and availability. Busy machines stay locked. Confirm the selected machine at shift opening. Queue length does not establish due time. |

## Before sign-off

- Capture 320 and 390 pixel phones plus a 1440 pixel desktop in Hebrew. Check the Russian operator path. Keep the real logo, Rubik and the house purple identifiable in light and dark mode.
- Record one continuous path per role with reduced motion off. Repeat the most important transitions with reduced motion on. Check that sticky controls never cover the last action.
- Review loading, recovery, stale data, permission denial, empty queues and lengthy customer names. Preserve drafts when a request fails.
- Show the captures to an independent reviewer without sharing earlier scores. Ask which decision still requires a detour. Compare the revised screen at the same dimensions.
- Separate fixture-based UI checks from live BINA, model and role verification. Use synthetic records for shareable previews.

## Mobbin review, December 2026

The [web dashboards](https://mobbin.com/explore/web/screens/dashboard), [analytics dashboards](https://mobbin.com/explore/web/screens/analytics-dashboard) and [CRM](https://mobbin.com/explore/web/app-categories/crm) collections each supplied ten public screen previews for the design sample. These are design references. They provide no measures of conversion, task time or production volume.

| Reference | Decision for Gestelit |
| --- | --- |
| Twenty and Stripe | Keep the current operational question above the reporting period. Size the ratio against the count of open BINA orders. Use common-scale stage bars in the adjacent ledger. |
| Framer and Seline | Use a shared baseline for reading trends. Keep the comparison period in the report heading and give the plot more space than its controls. |
| Attio | Show the selected record and its actions together. Display the actual callback date when known. Never infer a callback from the age of a meeting. |
| [Programa and Shopify](https://mobbin.com/explore/web/screens/warehouse-dashboard) | Group time-sensitive records by the action required. In the factory, prioritize an available machine and a search by station code. |

Review at normal zoom. Confirm that the highlighted stage persists when opening the assistant, changing a customer clears private contact data, and the floor queue is requested only when explicitly opened. A missing denominator must never render a zero-percent dial.

## Shared components

| Responsibility | Implementation | Usage |
| --- | --- | --- |
| Color and motion | `app/globals.css`, `components/kit/tokens.ts` | Rubik for Hebrew. Graphite for body text. Use the role-specific state tokens and a text label for every status. Reserve `--action-gradient` and `--action-shadow` for primary buttons. |
| Containers | `Card`, `--sheet-radius`, `--sheet-shadow` | One surface for related work. Use dividers inside, including when the selected row opens supporting details. |
| Navigation | `SideNav`, `SheetRibbon`, `PrintSignature`, `NavGlyph` | The original logo is the identity. Contour lines belong in unused rail space. The mobile header carries the same ink colors. |
| Stage comparisons | `DashboardBrief`, `StageWheel`, `FloorExceptions` | The ring measures late / open. The bars compare late counts with the largest late count. Keep the floor queue on a separate read and label unknown overlap. |
| Assistance | `AssistantSignal`, `SheetContours`, `StageSelector` | Show the source and selection beside the answer. Keep evidence accessible in narrow layouts. Preserve text when the request fails. |
| Sales | `CallList`, `InkRibbon` | Dates and actions belong to the selected account. Separate today's callbacks from other suggestions. Keep underlying evidence and exported table order intact. |
| Factory | `PressIllustration`, `StationGroup` | Place the original CMYK illustration at entry and machine selection. Keep icons secondary to the station name and machine code. |

Motion should explain what changed. Animate the selected segment, a change of value or an opening panel rather than every field independently. Support reduced motion. Never use a decorative stroke as the only representation of a number.
