-- Integration review fix: the seeded paper rules matched 'matt', 'gloss' and 'silk'
-- anywhere in an item name, so matte/gloss lamination film (the meeting's K8 items) was
-- classified as כרומו מט / כרומו מבריק and counted in the paper totals.
-- Exclusions run first (priority 10). Catalog rows that were seeded by pattern, never
-- confirmed and now resolve to an exclusion are re-classified; confirmed or hand-edited
-- rows are never touched. Re-runnable.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '120s';

INSERT INTO public.paper_item_rules (match_field, match_kind, pattern, paper_type, finish, is_paper, priority, note) VALUES
 ('item_name','contains','למינציה','לא נייר הדפסה',NULL,false,10,'חומר למינציה'),
 ('item_name','contains','laminat','לא נייר הדפסה',NULL,false,10,'חומר למינציה'),
 ('item_name','contains','film','לא נייר הדפסה',NULL,false,10,'פילם'),
 ('item_name','contains','פילם','לא נייר הדפסה',NULL,false,10,'פילם'),
 ('item_name','contains','bopp','לא נייר הדפסה',NULL,false,10,'פילם BOPP')
ON CONFLICT (match_field, match_kind, pattern) DO NOTHING;

DELETE FROM public.paper_item_catalog c
 WHERE c.source = 'pattern'
   AND c.confirmed_at IS NULL
   AND c.is_paper
   AND (public.paper_rule_for(c.item_code, c.item_name)).is_paper IS FALSE;

-- Re-adds the removed items under the exclusion rule (is_paper = false).
SELECT public.refresh_paper_item_catalog();

COMMIT;
