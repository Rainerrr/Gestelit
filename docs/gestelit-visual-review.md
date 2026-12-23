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
