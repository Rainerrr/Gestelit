-- Opt-in only. Delivery never writes to operational or BINA data.
begin;
create table public.portal_briefings (
  user_id uuid primary key references public.sales_users on delete cascade,
  local_time time not null default '09:00',
  email_enabled boolean not null default false,
  changed_at timestamptz not null default now()
);
create table public.portal_push_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.sales_users on delete cascade,
  endpoint text unique not null check(length(endpoint) <= 2000),
  keys jsonb not null,
  registered_at timestamptz not null default now()
);
create index portal_devices_by_user on public.portal_push_devices(user_id);
-- A receipt contains no report body, recipient address or provider response.
create table public.portal_deliveries (
  token text primary key,
  user_id uuid not null references public.sales_users on delete cascade,
  device_id uuid references public.portal_push_devices on delete cascade,
  kind text not null check(kind in ('email','priority','alert')),
  day date not null,
  source_id text,
  state text not null default 'pending' check(state in ('pending','accepted','skipped','failed')),
  attempts int not null default 0,
  lease uuid,
  available_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index portal_receipts on public.portal_deliveries(user_id,kind,updated_at desc);
create index portal_pending on public.portal_deliveries(available_at) where state='pending';
alter table public.portal_briefings enable row level security;
alter table public.portal_push_devices enable row level security;
alter table public.portal_deliveries enable row level security;
revoke all on public.portal_briefings, public.portal_push_devices, public.portal_deliveries from public, anon, authenticated;
grant select,insert,update,delete on public.portal_briefings, public.portal_push_devices, public.portal_deliveries to service_role;

-- Consent belongs to this identity and role. Never carry it across account reassignments.
create function public.reset_portal_deliveries() returns trigger language plpgsql security definer set search_path='' as $$
begin
  delete from public.portal_push_devices where user_id=new.id;
  delete from public.portal_briefings where user_id=new.id;
  update public.portal_deliveries set state='skipped' where user_id=new.id and state='pending';
  return new;
end $$;
revoke all on function public.reset_portal_deliveries() from public, anon, authenticated;
create trigger reset_delivery_consent after update of portal_role,email,is_active on public.sales_users
for each row when (old.portal_role is distinct from new.portal_role or old.email is distinct from new.email or old.is_active is distinct from new.is_active)
execute function public.reset_portal_deliveries();

create function public.get_briefing_actor(p_user uuid)
returns table(id uuid,full_name text,email text,role text)
language sql stable security invoker set search_path='' as $$
  select u.id,u.full_name::text,u.email::text,u.portal_role::text from public.sales_users u
  where u.id=p_user and u.is_active and (u.portal_role in ('admin','purchasing') or
    (u.portal_role='sales' and public.sales_user_has_scope(u.id,'sales_personal_view')))
$$;

-- Same day boundary as the sales queue. Never accept a role or reporting range from the client.
create function public.get_daily_briefing(p_user uuid) returns jsonb
language plpgsql stable security invoker set search_path=public,pg_catalog set timezone='Asia/Jerusalem' set statement_timeout='8s' as $$
declare
  actor record;
  d date := current_date;
  yesterday jsonb;
  urgent jsonb;
  highlights jsonb := '[]';
begin
  select * into actor from public.get_briefing_actor(p_user);
  if not found then return null; end if;
  if actor.role in ('sales','admin') then
    select jsonb_build_array(jsonb_build_object('label','דיווחי מכירות','value',count(*)),
      jsonb_build_object('label','פגישות','value',count(*) filter(where event_type='meeting')),
      jsonb_build_object('label','שיחות','value',count(*) filter(where event_type='call')))
    into yesterday from public.sales_activity_logs
    where event_at>=d-1 and event_at<d and (actor.role='admin' or sales_user_id=p_user);

    select coalesce(jsonb_agg(x.detail order by x.event_at desc),'[]') into highlights from (
      select event_at, concat_ws(' · ',case event_type when 'meeting' then 'פגישה' when 'call' then 'שיחה'
        when 'sale' then 'מכירה' when 'lead' then 'ליד' else 'דיווח' end,customer_name) as detail
      from public.sales_activity_logs where event_at>=d-1 and event_at<d and (actor.role='admin' or sales_user_id=p_user)
      order by event_at desc,id limit 3
    ) x;
    select coalesce(jsonb_agg(to_jsonb(x) order by x.due,x.title),'[]') into urgent from (
      select coalesce(nullif(btrim(customer_name),''),'לקוח ללא שם') as title,next_action_date::date as due,
        coalesce(nullif(btrim(ai_next_action),''),'לחזור ללקוח') as action, '/sales' as path
      from public.sales_activity_logs where status in ('new','open','follow_up') and next_action_date<=d
      and sales_user_id=p_user order by next_action_date,id limit 5
    ) x;
  end if;
  if actor.role='admin' then
    with produced as materialized (
      select j.id,j.job_number,sum(coalesce(se.quantity_good,0)) good
      from public.status_events se join public.sessions s on s.id=se.session_id
      left join public.job_items i on i.id=coalesce(se.job_item_id,s.job_item_id)
      join public.jobs j on j.id=coalesce(i.job_id,s.job_id)
      where se.ended_at>=d-1 and se.ended_at<d and not coalesce(j.is_test,false)
        and (se.quantity_good>0 or se.quantity_scrap>0)
      group by j.id,j.job_number
    )
    select jsonb_build_array(jsonb_build_object('label','עבודות עם דיווח ייצור','value',count(*)),
      jsonb_build_object('label','יחידות תקינות שדווחו בתחנות','value',coalesce(sum(good),0))) || yesterday,
      coalesce((select jsonb_agg(concat('עבודה ',job_number,' · ',good,' יחידות תקינות בתחנות') order by good desc)
        from (select * from produced order by good desc,id limit 2) x),'[]') || highlights
    into yesterday,highlights from produced;

    -- Same active-item completion rule as the manufacturing overview.
    select coalesce(jsonb_agg(to_jsonb(x) order by x.due,x.title),'[]') || urgent into urgent from (
      select concat_ws(' · ',j.job_number,j.customer_name) as title,j.due_date::date as due,
        'לבדוק התקדמות מול התחנה' as action,'/admin/jobs' as path
      from public.jobs j where not coalesce(j.is_test,false) and j.due_date<=d
        and (j.release_at is null or j.release_at<=now())
        and not coalesce((select bool_and(i.planned_quantity>0 and coalesce(p.completed_good,0)+coalesce(p.completed_scrap,0)>=i.planned_quantity)
          from public.job_items i left join public.job_item_progress p on p.job_item_id=i.id
          where i.job_id=j.id and i.is_active),false)
      order by j.due_date,j.id limit 5
    ) x;
  end if;
  if actor.role in ('admin','purchasing') then
    -- Review documentary gaps, excluding free-text notes as in get_procurement_data_check.
    with lines as materialized (
      select supplier_code,supplier_name,invoice_no,unit,quantity,currency from public.mart_procurement_invoice_lines_mat
      where invoice_at>=d-1 and invoice_at<d and (nullif(nullif(btrim(item_code),''),'_') is not null
        or coalesce(quantity,0)<>0 or coalesce(unit_price,0)<>0 or coalesce(line_amount,0)<>0)
    ), gaps as (
      select concat_ws(' · ',coalesce(supplier_name,'ספק ללא שם'),invoice_no) as title,d as due,
        'להשלים נתונים חסרים בחשבונית' as action, '/purchasing' as path
      from lines where unit is null or quantity is null or supplier_code is null or currency='UNKNOWN'
      group by supplier_code,supplier_name,invoice_no order by count(*) desc,title limit 5
    )
    select coalesce(yesterday,'[]') || jsonb_build_array(jsonb_build_object('label','חשבוניות רכש מתאריך אתמול','value',
      (select count(distinct (supplier_code,invoice_no)) from lines where invoice_no is not null))),
      coalesce(urgent,'[]') || coalesce((select jsonb_agg(to_jsonb(gaps)) from gaps),'[]'),
      highlights || coalesce((select jsonb_agg(concat_ws(' · ','חשבונית '||invoice_no,supplier_name))
        from (select distinct invoice_no,supplier_name from lines where invoice_no is not null
          order by invoice_no desc,supplier_name limit 3) x),'[]')
    into yesterday,urgent,highlights;
  end if;
  return jsonb_build_object('actor',to_jsonb(actor),'day',d,'metrics',yesterday,'tasks',urgent,'highlights',highlights);
end $$;

-- Called every minute. Compare wall clocks so skipped spring times run at the next tick.
-- Day tokens cover repeated autumn times and concurrent application replicas.
create function public.claim_portal_deliveries(p_email boolean,p_push boolean)
returns setof public.portal_deliveries language plpgsql security invoker
set search_path=public,pg_catalog set timezone='Asia/Jerusalem' as $$
declare d date:=current_date;
begin
  delete from portal_deliveries where day<d-30;
  if p_email then
    insert into portal_deliveries(token,user_id,kind,day)
    select 'email/'||b.user_id||'/'||d,b.user_id,'email',d from portal_briefings b
    where b.email_enabled and b.local_time<=localtime and b.changed_at < (d+b.local_time+interval '1 minute') at time zone 'Asia/Jerusalem'
    on conflict do nothing;
  end if;
  if p_push then
    insert into portal_deliveries(token,user_id,device_id,kind,day)
    select 'priority/'||v.id||'/'||d,v.user_id,v.id,'priority',d from portal_push_devices v
    left join portal_briefings b on b.user_id=v.user_id
    where coalesce(b.local_time,'09:00')<=localtime and greatest(v.registered_at,b.changed_at)
      < (d+coalesce(b.local_time,'09:00')+interval '1 minute') at time zone 'Asia/Jerusalem'
    on conflict do nothing;

    -- Coalesce a burst into one lock-screen alert per device. No notification text is copied.
    insert into portal_deliveries(token,user_id,device_id,kind,day,source_id)
    select 'alert/'||v.id||'/'||n.id,v.user_id,v.id,'alert',d,n.id
    from portal_push_devices v join sales_users u on v.user_id=u.id and u.is_active
    cross join lateral (
      select * from (
        select a.id::text,a.created_at from notifications a where u.portal_role='admin' and not a.is_read and not a.is_dismissed
          and a.created_at>=greatest(v.registered_at,now()-interval '15 minutes')
        union all
        select s.id::text,s.created_at from sales_notifications s where u.portal_role='sales' and s.sales_user_id=v.user_id
          and s.read_at is null and s.resolved_at is null and s.created_at>=greatest(v.registered_at,now()-interval '15 minutes')
      ) t order by created_at desc,id limit 1
    ) n on conflict do nothing;
  end if;
  update portal_deliveries set state='failed',updated_at=now()
    where state='pending' and available_at<=now() and (attempts>=4 or day<d or (kind='alert' and updated_at<now()-interval '15 minutes'));
  return query with batch as (
    select token from portal_deliveries where state='pending' and available_at<=now()
      and case when kind='email' then p_email else p_push end
    order by available_at,token limit 10 for update skip locked
  )
  update portal_deliveries r set attempts=attempts+1,available_at=now()+interval '5 minutes',
    lease=gen_random_uuid(),updated_at=now() from batch where r.token=batch.token returning r.*;
end $$;

revoke all on function public.get_briefing_actor(uuid),public.get_daily_briefing(uuid),public.claim_portal_deliveries(boolean,boolean) from public,anon,authenticated;
grant execute on function public.get_briefing_actor(uuid),public.get_daily_briefing(uuid),public.claim_portal_deliveries(boolean,boolean) to service_role;
commit;
