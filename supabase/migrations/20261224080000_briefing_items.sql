begin;
alter table public.portal_briefings add column report_items text[]
  check (report_items is null or (cardinality(report_items) between 1 and 14 and report_items <@ array['overdueCallbacks', 'todayCallbacks', 'salesCount', 'meetings', 'calls', 'interactions', 'lateJobs', 'todayJobs', 'jobsCount', 'goodUnits', 'jobDetails', 'invoiceGaps', 'invoiceCount', 'invoiceDetails']));
drop function public.get_daily_briefing(uuid,text[]);

create function public.get_daily_briefing(p_user uuid, p_topics text[] default null, p_items text[] default null) returns jsonb
language plpgsql stable security invoker set search_path=public,pg_catalog set timezone='Asia/Jerusalem' set statement_timeout='8s' as $$
declare
  actor record;
  d date := current_date;
  topics text[];
  items text[];
  sections text[];
  yesterday jsonb := '[]';
  urgent jsonb := '[]';
  highlights jsonb := '[]';
begin
  select * into actor from public.get_briefing_actor(p_user);
  if not found then return null; end if;
  select b.topics,b.sections,b.report_items into topics,sections,items from public.portal_briefings b where b.user_id=p_user;
  -- NULL uses saved custom items. An empty array restores the manual section filters.
  items := nullif(coalesce(p_items,items),'{}'::text[]);
  -- Preview can narrow an admin's scope. A non-admin always stays in their own module.
  topics := case when actor.role='admin' then
    coalesce(p_topics,topics,array['production','sales','purchasing']) else array[actor.role] end;
  sections := coalesce(sections,array['tasks','metrics','highlights']);
  if 'sales'=any(topics) then
    select jsonb_build_array(jsonb_build_object('key','salesCount','label','דיווחי מכירות','value',count(*)),
      jsonb_build_object('key','meetings','label','פגישות','value',count(*) filter(where event_type='meeting')),
      jsonb_build_object('key','calls','label','שיחות','value',count(*) filter(where event_type='call')))
    into yesterday from public.sales_activity_logs
    where event_at>=d-1 and event_at<d and (actor.role='admin' or sales_user_id=p_user);

    select coalesce(jsonb_agg(x.detail order by x.event_at desc),'[]') into highlights from (
      select event_at, concat_ws(' · ',case event_type when 'meeting' then 'פגישה' when 'call' then 'שיחה'
        when 'sale' then 'מכירה' when 'lead' then 'ליד' else 'דיווח' end,customer_name) as detail
      from public.sales_activity_logs where event_at>=d-1 and event_at<d and (actor.role='admin' or sales_user_id=p_user)
      and (items is null or 'interactions'=any(items)) order by event_at desc,id limit 3
    ) x;
    select coalesce(jsonb_agg(to_jsonb(x) order by x.due,x.title),'[]') into urgent from (
      select coalesce(nullif(btrim(customer_name),''),'לקוח ללא שם') as title,next_action_date::date as due,
        coalesce(nullif(btrim(ai_next_action),''),'לחזור ללקוח') as action, '/sales' as path
      from public.sales_activity_logs where status in ('new','open','follow_up') and next_action_date<=d
      and sales_user_id=p_user
      and (items is null or (next_action_date<d and 'overdueCallbacks'=any(items)) or (next_action_date=d and 'todayCallbacks'=any(items)))
      order by next_action_date,id limit 5
    ) x;
  end if;
  if actor.role='admin' and 'production'=any(topics) then
    with produced as materialized (
      select j.id,j.job_number,sum(coalesce(se.quantity_good,0)) good
      from public.status_events se join public.sessions s on s.id=se.session_id
      left join public.job_items i on i.id=coalesce(se.job_item_id,s.job_item_id)
      join public.jobs j on j.id=coalesce(i.job_id,s.job_id)
      where se.ended_at>=d-1 and se.ended_at<d and not coalesce(j.is_test,false)
        and (se.quantity_good>0 or se.quantity_scrap>0)
      group by j.id,j.job_number
    )
    select jsonb_build_array(jsonb_build_object('key','jobsCount','label','עבודות עם דיווח ייצור','value',count(*)),
      jsonb_build_object('key','goodUnits','label','יחידות תקינות שדווחו בתחנות','value',coalesce(sum(good),0))) || yesterday,
      coalesce((select jsonb_agg(concat('עבודה ',job_number,' · ',good,' יחידות תקינות בתחנות') order by good desc)
        from (select * from produced where items is null or 'jobDetails'=any(items) order by good desc,id limit 2) x),'[]') || highlights
    into yesterday,highlights from produced;

    -- Same active-item completion rule as the manufacturing overview.
    select coalesce(jsonb_agg(to_jsonb(x) order by x.due,x.title),'[]') || urgent into urgent from (
      select concat_ws(' · ',j.job_number,j.customer_name) as title,j.due_date::date as due,
        'לבדוק התקדמות מול התחנה' as action,'/admin/jobs' as path
      from public.jobs j where not coalesce(j.is_test,false) and j.due_date<=d
        and (items is null or (j.due_date<d and 'lateJobs'=any(items)) or (j.due_date=d and 'todayJobs'=any(items)))
        and (j.release_at is null or j.release_at<=now())
        and not coalesce((select bool_and(i.planned_quantity>0 and coalesce(p.completed_good,0)+coalesce(p.completed_scrap,0)>=i.planned_quantity)
          from public.job_items i left join public.job_item_progress p on p.job_item_id=i.id
          where i.job_id=j.id and i.is_active),false)
      order by j.due_date,j.id limit 5
    ) x;
  end if;
  if 'purchasing'=any(topics) then
    -- Review documentary gaps, excluding free-text notes as in get_procurement_data_check.
    with lines as materialized (
      select supplier_code,supplier_name,invoice_no,unit,quantity,currency from public.mart_procurement_invoice_lines_mat
      where invoice_at>=d-1 and invoice_at<d and (nullif(nullif(btrim(item_code),''),'_') is not null
        or coalesce(quantity,0)<>0 or coalesce(unit_price,0)<>0 or coalesce(line_amount,0)<>0)
    ), gaps as (
      select concat_ws(' · ',coalesce(supplier_name,'ספק ללא שם'),invoice_no) as title,d as due,
        'להשלים נתונים חסרים בחשבונית' as action, '/purchasing' as path
      from lines where (items is null or 'invoiceGaps'=any(items)) and (unit is null or quantity is null or supplier_code is null or currency='UNKNOWN')
      group by supplier_code,supplier_name,invoice_no order by count(*) desc,title limit 5
    )
    select coalesce(yesterday,'[]') || jsonb_build_array(jsonb_build_object('key','invoiceCount','label','חשבוניות רכש מתאריך אתמול','value',
      (select count(distinct (supplier_code,invoice_no)) from lines where invoice_no is not null))),
      coalesce(urgent,'[]') || coalesce((select jsonb_agg(to_jsonb(gaps)) from gaps),'[]'),
      highlights || coalesce((select jsonb_agg(concat_ws(' · ','חשבונית '||invoice_no,supplier_name))
        from (select distinct invoice_no,supplier_name from lines where invoice_no is not null and (items is null or 'invoiceDetails'=any(items))
          order by invoice_no desc,supplier_name limit 3) x),'[]')
    into yesterday,urgent,highlights;
  end if;
  select coalesce(jsonb_agg(metric-'key' order by ord),'[]') into yesterday
    from jsonb_array_elements(yesterday) with ordinality m(metric,ord)
    where items is null or metric->>'key'=any(items);
  return jsonb_build_object('actor',to_jsonb(actor),'day',d,'sections',sections,'metrics',yesterday,'tasks',urgent,'highlights',highlights);
end $$;

revoke all on function public.get_daily_briefing(uuid,text[],text[]) from public, anon, authenticated;
grant execute on function public.get_daily_briefing(uuid,text[],text[]) to service_role;

-- Compare-and-save under the account lock. Stale or replayed previews cannot overwrite a newer change.
create function public.approve_briefing(p_user uuid,p_version integer,p_role text,p_email text,
 p_revision timestamptz,p_time time,p_enabled boolean,p_items text[],p_topics text[],p_sections text[])
returns boolean language plpgsql security invoker set search_path=public,pg_catalog as $$
begin
  perform 1 from sales_users where id=p_user and session_version=p_version and portal_role=p_role
    and email=p_email and is_active for update;
  if not found or not exists(select 1 from get_briefing_actor(p_user)) then return false; end if;
  if p_role='sales' and (not public.sales_user_has_scope(p_user,'sales_ai_query') or p_topics<>array['sales']) then return false; end if;
  if p_role='purchasing' and p_topics<>array['purchasing'] then return false; end if;
  if p_revision is null then
    insert into portal_briefings(user_id,local_time,email_enabled,report_items,topics,sections)
    values(p_user,p_time,p_enabled,p_items,p_topics,p_sections) on conflict do nothing;
  else
    update portal_briefings set local_time=p_time,email_enabled=p_enabled,report_items=p_items,
      topics=p_topics,sections=p_sections,changed_at=clock_timestamp()
    where user_id=p_user and changed_at=p_revision;
  end if;
  return found;
end $$;
revoke all on function public.approve_briefing(uuid,integer,text,text,timestamptz,time,boolean,text[],text[],text[]) from public,anon,authenticated;
grant execute on function public.approve_briefing(uuid,integer,text,text,timestamptz,time,boolean,text[],text[],text[]) to service_role;
commit;
