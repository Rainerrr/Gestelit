-- psql -v ON_ERROR_STOP=1 on an EMPTY, throwaway Postgres database only.
-- Models the source relations, including a switch for revoked sales scope.
\set ON_ERROR_STOP 1
do $$ begin
  if to_regclass('public.sales_users') is not null then raise exception 'Use an empty database'; end if;
  if not exists(select from pg_roles where rolname='anon') then create role anon; end if;
  if not exists(select from pg_roles where rolname='authenticated') then create role authenticated; end if;
  if not exists(select from pg_roles where rolname='service_role') then create role service_role bypassrls; end if;
end $$;
create table sales_users(id uuid primary key,portal_role text,full_name text,email text,is_active boolean default true,scope boolean default true,session_version integer default 1);
create function sales_user_has_scope(uuid,text) returns boolean language sql as $$ select scope from public.sales_users where id=$1 $$;
create table sales_activity_logs(id serial,customer_name text,sales_user_id uuid,ai_next_action text,status text,next_action_date date,event_at timestamptz,event_type text);
create table notifications(id uuid default gen_random_uuid(),created_at timestamptz default now(),is_read boolean default false,is_dismissed boolean default false);
create table sales_notifications(id uuid default gen_random_uuid(),created_at timestamptz default now(),sales_user_id uuid,read_at timestamptz,resolved_at timestamptz);
create table mart_procurement_invoice_lines_mat(supplier_code text,supplier_name text,invoice_no bigint,unit text,quantity int,currency text,invoice_at timestamptz,item_code text,unit_price int,line_amount int);
create table jobs(id int,job_number text,customer_name text,due_date date,is_test boolean,release_at timestamptz);
create table job_items(id int, job_id int,planned_quantity int,is_active boolean);
create table job_item_progress(job_item_id int,completed_good int, completed_scrap int);
create table sessions(id int,job_item_id int, job_id int);
create table status_events(session_id int,job_item_id int,ended_at timestamptz,quantity_good int,quantity_scrap int);
grant update on sales_users to service_role;
grant select on all tables in schema public to service_role;
\ir ../../supabase/migrations/20261223160000_portal_automations.sql
\ir ../../supabase/migrations/20261223190000_briefing_content.sql
\ir ../../supabase/migrations/20261224080000_briefing_items.sql
set timezone='Asia/Jerusalem';
insert into sales_users values
('00000000-0000-4000-8000-000000000001','sales','דנה לוי','dana@example.org'),
('00000000-0000-4000-8000-000000000002','admin','מנהל','admin@example.org'),
('00000000-0000-4000-8000-000000000003','purchasing','רכש','purchase@example.org');
insert into sales_activity_logs(customer_name,sales_user_id,ai_next_action,status,next_action_date,event_at,event_type) values
('בית הדפוס','00000000-0000-4000-8000-000000000001','לברר מועד אספקה למהדורה החדשה','open',current_date-2,current_date-1,'meeting'),
('הוצאת ברוש','00000000-0000-4000-8000-000000000001','לחזור ללקוחה עם הצעת מחיר לכריכה','follow_up',current_date,current_date-interval '1 minute','call'),
('hidden','00000000-0000-4000-8000-000000000002','admin only','open',current_date,current_date,'call');
insert into jobs values (1,'P100','customer',current_date-1,false,null),(2,'P101','complete',current_date,false,null);
insert into job_items values(2,2,3,true);
insert into job_item_progress values(2,3,0);
insert into sessions values(1,null,1);
insert into status_events values(1,null,current_date-1,50,1);
insert into mart_procurement_invoice_lines_mat values('S1','supplier',234,null,50,'ILS',current_date-1,'abc',2,100);
insert into portal_briefings(user_id,local_time,email_enabled,changed_at) select id,'00:00',true,now()-interval '1 day' from sales_users;
insert into portal_push_devices(user_id,endpoint,keys,registered_at) select id,'https://web.push.apple.com/'||id,'{}',now()-interval '1 day' from sales_users;
insert into notifications default values;
insert into sales_notifications(sales_user_id) select id from sales_users where portal_role='sales';
set role service_role;
do $$
declare
  rep uuid:='00000000-0000-4000-8000-000000000001';
  admin uuid:='00000000-0000-4000-8000-000000000002';
  buyer uuid:='00000000-0000-4000-8000-000000000003';
  data jsonb;
begin
  if has_function_privilege('authenticated','get_daily_briefing(uuid,text[],text[])','execute')
    or has_table_privilege('anon','portal_push_devices','select') then raise exception 'RLS boundary'; end if;
  data:=get_daily_briefing(rep);
  if data is null or data::text like '%hidden%' or data::text like '%supplier%'
    or jsonb_array_length(data->'tasks')<>2 or data#>>'{metrics,0,value}'<>'2'
    or jsonb_array_length(data->'highlights')<>2 then raise exception 'Bad sales isolation or local day'; end if;
  data:=get_daily_briefing(admin);
  if data is null or data::text like '%P101%' or data::text not like '%P100%' or data#>>'{metrics,1,value}'<>'50'
    then raise exception 'Bad production aggregation'; end if;
  data:=get_daily_briefing(buyer);
  if data is null or data::text like '%hidden%' or data::text like '%P100%' or data::text not like '%supplier%'
    then raise exception 'Bad purchasing isolation'; end if;
  update portal_briefings set topics='{production}',sections='{metrics}' where user_id=admin;
  data:=get_daily_briefing(admin);
  if data::text like '%supplier%' or data::text like '%hidden%' or data::text not like '%P100%' or data->'sections'<>'["metrics"]'
    then raise exception 'Saved filters ignored'; end if;
  data:=get_daily_briefing(admin,array['purchasing']);
  if data::text like '%P100%' or data::text not like '%supplier%' or data::text like '%hidden%' then raise exception 'Preview filters ignored'; end if;
  if get_daily_briefing(admin)::text like '%supplier%' then raise exception 'Preview mutated preferences'; end if;
  if get_daily_briefing(rep,array['production','purchasing'])<>get_daily_briefing(rep)
    then raise exception 'Forbidden preview topics widened role access'; end if;
  data:=get_daily_briefing(rep,array['sales'],array['meetings','overdueCallbacks']);
  if jsonb_array_length(data->'metrics')<>1 or data#>>'{metrics,0,label}'<>'פגישות' or jsonb_array_length(data->'tasks')<>1
    or data::text like '%ברוש%' or data->'highlights'<>'[]' then raise exception 'Granular preview failed'; end if;
  if jsonb_array_length(get_daily_briefing(rep)->'metrics')<>3 then raise exception 'Preview saved changes'; end if;
  if (select count(*) from claim_portal_deliveries(true,true))<>8
    then raise exception 'Expected 3 email, 3 priority, 2 alert leases'; end if;
  if exists(select from claim_portal_deliveries(true,true)) then raise exception 'Duplicate claim'; end if;
  update portal_deliveries set available_at=now()-interval '1 hour' where kind='email' and user_id=rep;
  if (select count(*) from claim_portal_deliveries(true,true) where attempts=2)<>1 then raise exception 'Expired lease'; end if;
end $$;
begin;
do $$
declare rep uuid:='00000000-0000-4000-8000-000000000001';
  rev timestamptz:=(select changed_at from portal_briefings where user_id=rep);
begin
  if not approve_briefing(rep,1,'sales','dana@example.org',rev,'09:20',true,array['calls'],array['sales'],array['metrics'])
    then raise exception 'Approval failed'; end if;
  if approve_briefing(rep,1,'sales','dana@example.org',rev,'11:00',true,array['meetings'],array['sales'],array['metrics'])
    then raise exception 'Replayed approval'; end if;
  if get_daily_briefing(rep)->'metrics'<>'[{"label":"שיחות","value":1}]' then raise exception 'Scheduled content mismatch'; end if;
  if has_function_privilege('authenticated','approve_briefing(uuid,integer,text,text,timestamptz,time,boolean,text[],text[],text[])','execute') then raise exception 'Unexpected approval privilege'; end if;
end $$;
rollback;
reset role;
begin;
update sales_users set scope=false where portal_role='sales';
update sales_users set is_active=false where portal_role='admin';
update sales_users set portal_role='admin' where portal_role='purchasing';
do $$ begin
 if exists(select from sales_users where (not is_active or not scope) and get_daily_briefing(id) is not null)
    or (select count(*) from portal_push_devices)<>1 or (select count(*) from portal_briefings)<>1
    then raise exception 'Failed revocation'; end if;
end $$;
rollback;
