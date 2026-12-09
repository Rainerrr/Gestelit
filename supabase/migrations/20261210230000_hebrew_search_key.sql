-- Hebrew-tolerant search key (one rule, identical to lib/search/hebrew.ts heSearchKey).
-- Parity fixture: tests/sql/hebrew-search-key.sql (asserted here in SQL and in tests/unit/hebrew-search.test.ts).
-- Key: ASCII A-Z lower-cased; Hebrew points/cantillation U+0591-U+05C7 dropped; final letters -> regular;
-- quotes/geresh/gershayim, maqaf/hyphens/dashes, dots, commas, parentheses, whitespace and invisible direction
-- marks dropped; the vowel letters yod and vav dropped everywhere; digits, Latin and anything else kept.
-- One translate() call: pure, IMMUTABLE, collation independent, no extension needed.
--
-- PostgREST computed fields "<column>_search_key(<relation>)" let the app filter lists by the key
-- (e.g. customer_name_search_key=like.*key*) without changing any view. No trigram indexes: every searched
-- relation here is a view (not indexable by expression) or a small app table; the searches already scan.
BEGIN; SET LOCAL lock_timeout='3s';
CREATE OR REPLACE FUNCTION public.he_search_key(value text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT translate(value,
    U&'ABCDEFGHIJKLMNOPQRSTUVWXYZךםןףץ\0591\0592\0593\0594\0595\0596\0597\0598\0599\059A\059B\059C\059D\059E\059F\05A0\05A1\05A2\05A3\05A4\05A5\05A6\05A7\05A8\05A9\05AA\05AB\05AC\05AD\05AE\05AF\05B0\05B1\05B2\05B3\05B4\05B5\05B6\05B7\05B8\05B9\05BA\05BB\05BC\05BD\05BE\05BF\05C0\05C1\05C2\05C3\05C4\05C5\05C6\05C7''\0022\0060\00B4\2018\2019\201C\201D\05F3\05F4\002D\2010\2011\2012\2013\2014\2015\2212\002E\002C\0028\0029\0009\000A\000B\000C\000D\0020\00A0\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\200B\200C\200D\200E\200F\2028\2029\202A\202B\202C\202D\202E\202F\2066\2067\2068\2069\FEFFיו',
    U&'abcdefghijklmnopqrstuvwxyzכמנפצ')
$$;
COMMENT ON FUNCTION public.he_search_key(text) IS 'Hebrew-tolerant search key; same rule as lib/search/hebrew.ts heSearchKey (parity fixture tests/sql/hebrew-search-key.sql).';
REVOKE ALL ON FUNCTION public.he_search_key(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.he_search_key(text) TO service_role, authenticated, anon;

-- Tolerant containment for SQL searches: false for a key shorter than 3 (too broad: "רוני" -> "רנ" is inside "מורן").
CREATE OR REPLACE FUNCTION public.he_key_contains(haystack text, needle text)
RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT length(public.he_search_key(needle)) >= 3
     AND strpos(public.he_search_key(COALESCE(haystack, '')), public.he_search_key(needle)) > 0
$$;
REVOKE ALL ON FUNCTION public.he_key_contains(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.he_key_contains(text, text) TO service_role, authenticated, anon;

CREATE OR REPLACE FUNCTION public.customer_name_search_key(r public.mart_sales_job_status) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.customer_name) $$;
REVOKE ALL ON FUNCTION public.customer_name_search_key(public.mart_sales_job_status) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customer_name_search_key(public.mart_sales_job_status) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.title_search_key(r public.mart_sales_job_status) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.title) $$;
REVOKE ALL ON FUNCTION public.title_search_key(public.mart_sales_job_status) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.title_search_key(public.mart_sales_job_status) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.entity_label_search_key(r public.mart_bina_cross_domain_risk) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.entity_label) $$;
REVOKE ALL ON FUNCTION public.entity_label_search_key(public.mart_bina_cross_domain_risk) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.entity_label_search_key(public.mart_bina_cross_domain_risk) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.risk_reason_search_key(r public.mart_bina_cross_domain_risk) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.risk_reason) $$;
REVOKE ALL ON FUNCTION public.risk_reason_search_key(public.mart_bina_cross_domain_risk) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.risk_reason_search_key(public.mart_bina_cross_domain_risk) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.customer_name_search_key(r public.mart_bina_work_order_decision_facts) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.customer_name) $$;
REVOKE ALL ON FUNCTION public.customer_name_search_key(public.mart_bina_work_order_decision_facts) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customer_name_search_key(public.mart_bina_work_order_decision_facts) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.title_search_key(r public.mart_bina_work_order_decision_facts) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.title) $$;
REVOKE ALL ON FUNCTION public.title_search_key(public.mart_bina_work_order_decision_facts) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.title_search_key(public.mart_bina_work_order_decision_facts) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.next_action_reason_search_key(r public.mart_bina_work_order_decision_facts) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.next_action_reason) $$;
REVOKE ALL ON FUNCTION public.next_action_reason_search_key(public.mart_bina_work_order_decision_facts) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.next_action_reason_search_key(public.mart_bina_work_order_decision_facts) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.customer_name_search_key(r public.mart_bina_work_order_status) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.customer_name) $$;
REVOKE ALL ON FUNCTION public.customer_name_search_key(public.mart_bina_work_order_status) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customer_name_search_key(public.mart_bina_work_order_status) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.title_search_key(r public.mart_bina_work_order_status) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.title) $$;
REVOKE ALL ON FUNCTION public.title_search_key(public.mart_bina_work_order_status) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.title_search_key(public.mart_bina_work_order_status) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.customer_order_ref_search_key(r public.mart_bina_work_order_status) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.customer_order_ref) $$;
REVOKE ALL ON FUNCTION public.customer_order_ref_search_key(public.mart_bina_work_order_status) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customer_order_ref_search_key(public.mart_bina_work_order_status) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.customer_name_search_key(r public.mart_bina_incoming_work_orders) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.customer_name) $$;
REVOKE ALL ON FUNCTION public.customer_name_search_key(public.mart_bina_incoming_work_orders) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customer_name_search_key(public.mart_bina_incoming_work_orders) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.title_search_key(r public.mart_bina_incoming_work_orders) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.title) $$;
REVOKE ALL ON FUNCTION public.title_search_key(public.mart_bina_incoming_work_orders) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.title_search_key(public.mart_bina_incoming_work_orders) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.customer_order_ref_search_key(r public.mart_bina_incoming_work_orders) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.customer_order_ref) $$;
REVOKE ALL ON FUNCTION public.customer_order_ref_search_key(public.mart_bina_incoming_work_orders) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customer_order_ref_search_key(public.mart_bina_incoming_work_orders) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.supplier_name_search_key(r public.mart_bina_purchase_flow) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.supplier_name) $$;
REVOKE ALL ON FUNCTION public.supplier_name_search_key(public.mart_bina_purchase_flow) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_name_search_key(public.mart_bina_purchase_flow) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.item_name_search_key(r public.mart_bina_purchase_flow) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.item_name) $$;
REVOKE ALL ON FUNCTION public.item_name_search_key(public.mart_bina_purchase_flow) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.item_name_search_key(public.mart_bina_purchase_flow) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.supplier_name_search_key(r public.mart_bina_supplier_aging) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.supplier_name) $$;
REVOKE ALL ON FUNCTION public.supplier_name_search_key(public.mart_bina_supplier_aging) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_name_search_key(public.mart_bina_supplier_aging) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.party_name_search_key(r public.mart_bina_finance_transactions) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.party_name) $$;
REVOKE ALL ON FUNCTION public.party_name_search_key(public.mart_bina_finance_transactions) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.party_name_search_key(public.mart_bina_finance_transactions) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.salesperson_search_key(r public.mart_bina_finance_transactions) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.salesperson) $$;
REVOKE ALL ON FUNCTION public.salesperson_search_key(public.mart_bina_finance_transactions) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.salesperson_search_key(public.mart_bina_finance_transactions) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.customer_name_search_key(r public.mart_bina_sales_status) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.customer_name) $$;
REVOKE ALL ON FUNCTION public.customer_name_search_key(public.mart_bina_sales_status) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customer_name_search_key(public.mart_bina_sales_status) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.salesperson_search_key(r public.mart_bina_sales_status) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.salesperson) $$;
REVOKE ALL ON FUNCTION public.salesperson_search_key(public.mart_bina_sales_status) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.salesperson_search_key(public.mart_bina_sales_status) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.customer_name_search_key(r public.mart_bina_delivery_status) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.customer_name) $$;
REVOKE ALL ON FUNCTION public.customer_name_search_key(public.mart_bina_delivery_status) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customer_name_search_key(public.mart_bina_delivery_status) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.carrier_search_key(r public.mart_bina_delivery_status) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.carrier) $$;
REVOKE ALL ON FUNCTION public.carrier_search_key(public.mart_bina_delivery_status) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.carrier_search_key(public.mart_bina_delivery_status) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.customer_name_search_key(r public.mart_sales_activity_scoped) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.customer_name) $$;
REVOKE ALL ON FUNCTION public.customer_name_search_key(public.mart_sales_activity_scoped) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customer_name_search_key(public.mart_sales_activity_scoped) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.salesperson_search_key(r public.mart_sales_activity_scoped) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.salesperson) $$;
REVOKE ALL ON FUNCTION public.salesperson_search_key(public.mart_sales_activity_scoped) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.salesperson_search_key(public.mart_sales_activity_scoped) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.raw_note_search_key(r public.mart_sales_activity_scoped) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.raw_note) $$;
REVOKE ALL ON FUNCTION public.raw_note_search_key(public.mart_sales_activity_scoped) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.raw_note_search_key(public.mart_sales_activity_scoped) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.ai_summary_search_key(r public.mart_sales_activity_scoped) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.ai_summary) $$;
REVOKE ALL ON FUNCTION public.ai_summary_search_key(public.mart_sales_activity_scoped) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ai_summary_search_key(public.mart_sales_activity_scoped) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.ai_next_action_search_key(r public.mart_sales_activity_scoped) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.ai_next_action) $$;
REVOKE ALL ON FUNCTION public.ai_next_action_search_key(public.mart_sales_activity_scoped) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ai_next_action_search_key(public.mart_sales_activity_scoped) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.customer_name_search_key(r public.sales_activity_logs) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.customer_name) $$;
REVOKE ALL ON FUNCTION public.customer_name_search_key(public.sales_activity_logs) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customer_name_search_key(public.sales_activity_logs) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.contact_person_search_key(r public.sales_activity_logs) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.contact_person) $$;
REVOKE ALL ON FUNCTION public.contact_person_search_key(public.sales_activity_logs) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contact_person_search_key(public.sales_activity_logs) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.raw_note_search_key(r public.sales_activity_logs) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.raw_note) $$;
REVOKE ALL ON FUNCTION public.raw_note_search_key(public.sales_activity_logs) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.raw_note_search_key(public.sales_activity_logs) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.ai_summary_search_key(r public.sales_activity_logs) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.ai_summary) $$;
REVOKE ALL ON FUNCTION public.ai_summary_search_key(public.sales_activity_logs) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ai_summary_search_key(public.sales_activity_logs) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.ai_next_action_search_key(r public.sales_activity_logs) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.ai_next_action) $$;
REVOKE ALL ON FUNCTION public.ai_next_action_search_key(public.sales_activity_logs) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ai_next_action_search_key(public.sales_activity_logs) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.customer_name_search_key(r public.mart_sales_client_activity_scoped) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.customer_name) $$;
REVOKE ALL ON FUNCTION public.customer_name_search_key(public.mart_sales_client_activity_scoped) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customer_name_search_key(public.mart_sales_client_activity_scoped) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.salesperson_search_key(r public.mart_sales_client_activity_scoped) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.salesperson) $$;
REVOKE ALL ON FUNCTION public.salesperson_search_key(public.mart_sales_client_activity_scoped) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.salesperson_search_key(public.mart_sales_client_activity_scoped) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.customer_name_search_key(r public.sales_customer_directory) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.customer_name) $$;
REVOKE ALL ON FUNCTION public.customer_name_search_key(public.sales_customer_directory) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customer_name_search_key(public.sales_customer_directory) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.customer_group_search_key(r public.sales_customer_directory) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.customer_group) $$;
REVOKE ALL ON FUNCTION public.customer_group_search_key(public.sales_customer_directory) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customer_group_search_key(public.sales_customer_directory) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.account_manager_search_key(r public.sales_customer_directory) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.account_manager) $$;
REVOKE ALL ON FUNCTION public.account_manager_search_key(public.sales_customer_directory) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.account_manager_search_key(public.sales_customer_directory) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.customer_name_search_key(r public.mart_sales_personal_portfolio) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.customer_name) $$;
REVOKE ALL ON FUNCTION public.customer_name_search_key(public.mart_sales_personal_portfolio) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customer_name_search_key(public.mart_sales_personal_portfolio) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.full_name_search_key(r public.workers) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.full_name) $$;
REVOKE ALL ON FUNCTION public.full_name_search_key(public.workers) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.full_name_search_key(public.workers) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.name_search_key(r public.stations) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.name) $$;
REVOKE ALL ON FUNCTION public.name_search_key(public.stations) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.name_search_key(public.stations) TO service_role, authenticated;

COMMIT; NOTIFY pgrst,'reload schema';
