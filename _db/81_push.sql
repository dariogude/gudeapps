create table gude_notify.devices (
  id uuid primary key default gen_random_uuid(), uid uuid not null references auth.users(id) on delete cascade,
  sid uuid not null unique, endpoint text not null unique, keys jsonb not null,
  created timestamptz not null default now(), last_test timestamptz
);
create table gude_notify.config (
  singleton boolean primary key default true check(singleton), pub text not null, secret_id uuid not null
);
create table gude_notify.batches (
  ticket uuid primary key default gen_random_uuid(), created timestamptz not null default now(),
  kind text not null, request_id bigint, claimed timestamptz, finished timestamptz
);
create table gude_notify.jobs (
  id uuid primary key default gen_random_uuid(), device uuid not null references gude_notify.devices(id) on delete cascade,
  code text not null, day date not null, created timestamptz not null default now(),
  batch uuid, attempts int not null default 0, touched timestamptz, status text not null default 'waiting'
);
create unique index once_a_day on gude_notify.jobs(device, code, day) where code <> 'test';
alter table gude_notify.devices enable row level security;
alter table gude_notify.config enable row level security;
alter table gude_notify.batches enable row level security;
alter table gude_notify.jobs enable row level security;
revoke all on all tables in schema gude_notify from public, anon, authenticated;

-- Bei fehlender Freigabe und geänderten Einstellungen auch wartende Jobs verwerfen.
create function gude_notify.still_due(j gude_notify.jobs) returns boolean language sql stable set search_path='' as $$
  select exists(select from gude_notify.devices d where d.id=(j).device and gude_notify.live(d.uid,d.sid)
    and ((j).code='test' or exists(select from gude_notify.preferences p join gude_notify.rules r on r.code=p.code
      where p.enabled and p.uid=d.uid and p.code=(j).code and p.changed<=(j).created and gude_notify.allowed(d.uid,r.app)
      and (j).day=(now() at time zone 'Europe/Berlin')::date and gude_notify.needed(d.uid,p.code,(j).day))));
$$;

-- PostgreSQL ruft den Versand nur für fällige Nachrichten auf. Einmal-Ticket, keine Admin-Schlüssel im Cronjob.
create function gude_notify.enqueue(kind_in text, test_device uuid default null)
returns void language plpgsql set search_path='' as $$
declare t uuid:=gen_random_uuid(); request_no bigint;
begin
  if kind_in <> 'init' then
    update gude_notify.jobs j set batch=t,attempts=attempts+1,touched=now(),status='queued'
    where j.created>now()-interval '6 minutes' and j.attempts<3
      and ((j.status='waiting') or (j.status='queued' and j.touched<now()-interval '75 seconds'))
      and ((kind_in='test' and j.code='test' and j.device=test_device) or (kind_in='tick' and j.code<>'test'));
    if not found then return; end if;
  end if;
  select net.http_post(
    url:='https://bjcxsnkeahymlalpwugl.supabase.co/functions/v1/gude-reminders',
    headers:=jsonb_build_object('Content-Type','application/json','x-gude-ticket',t::text),
    body:='{}'::jsonb,timeout_milliseconds:=25000) into request_no;
  insert into gude_notify.batches(ticket,kind,request_id) values(t,kind_in,request_no);
end;
$$;
create function gude_notify.tick() returns void language plpgsql set search_path='' as $$
declare berlin timestamp:=now() at time zone 'Europe/Berlin';
begin
  if not pg_try_advisory_xact_lock(621742603) then return; end if;
  if to_char(berlin,'HH24:MI')='04:05' then
    delete from gude_notify.jobs where created<now()-interval '3 days';
    delete from gude_notify.batches where created<now()-interval '3 days';
    delete from gude_notify.devices d where not gude_notify.live(d.uid,d.sid);
  end if;
  if not exists(select from gude_notify.devices) then return; end if;
  insert into gude_notify.jobs(device,code,day)
    select d.id,p.code,berlin::date from gude_notify.devices d
    join gude_notify.preferences p using(uid) join gude_notify.rules r using(code)
    where p.enabled and berlin >= berlin::date+p.at_time and berlin < berlin::date+p.at_time+interval '5 minutes'
      and (berlin::date+p.at_time) at time zone 'Europe/Berlin' >= greatest(p.changed,d.created)
      and gude_notify.live(d.uid,d.sid) and gude_notify.allowed(d.uid,r.app)
      and gude_notify.needed(d.uid,p.code,berlin::date)
    on conflict do nothing;
  perform gude_notify.enqueue('tick');
end;
$$;

-- Der Browser bekommt nur die eigene Auswahl und eine zufällige Gerätekennung.
create or replace function gude_notify.settings(cmd text, args jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  u uuid:=auth.uid(); sid_in uuid:=(auth.jwt()->>'session_id')::uuid;
  berlin timestamp:=now() at time zone 'Europe/Berlin';
  k text:=args->>'code'; endpoint_in text:=args->>'endpoint'; device_id uuid;
  result jsonb; my_keys jsonb:=args->'keys';
begin
  if u is null or sid_in is null or not gude_notify.live(u,sid_in) then raise insufficient_privilege; end if;
  if cmd='rule' then
    if not exists(select from gude_notify.rules r where r.code=k and gude_notify.allowed(u,r.app)) then raise insufficient_privilege; end if;
    if args->'enabled'='false'::jsonb then
      update gude_notify.preferences p set enabled=false, changed=now() where p.uid=u and p.code=k;
    elsif args->'enabled'='true'::jsonb and args->>'time' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      insert into gude_notify.preferences(uid,code,at_time) values(u,k,(args->>'time')::time)
        on conflict(uid,code) do update set at_time=excluded.at_time,enabled=true,changed=now();
    else raise exception 'invalid setting'; end if;
  elsif cmd='pause' then
    update gude_notify.preferences p set enabled=false, changed=now() where p.uid=u;
  elsif cmd='subscribe' then
    if not coalesce(length(endpoint_in) between 40 and 1800
      and endpoint_in ~ '^https://(fcm[.]googleapis[.]com/(wp|fcm)/|updates[.]push[.]services[.]mozilla[.]com/wpush/|web[.]push[.]apple[.]com/)[a-zA-Z0-9_:/=-]+$'
      and jsonb_typeof(my_keys)='object' and my_keys->>'auth' ~ '^[A-Za-z0-9_-]{22}$'
      and my_keys->>'p256dh' ~ '^B[A-Za-z0-9_-]{86}$',false) then raise exception 'invalid subscription'; end if;
    if not exists(select from gude_notify.config) then raise exception 'not configured'; end if;
    delete from gude_notify.devices where uid=u and sid=sid_in;
    -- Bei verwaister Registrierung nur das identische Abo erneut binden.
    delete from gude_notify.devices d where d.endpoint=endpoint_in and d.keys->>'auth'=my_keys->>'auth'
      and d.keys->>'p256dh'=my_keys->>'p256dh' and not gude_notify.live(d.uid,d.sid);
    insert into gude_notify.devices(uid,sid,endpoint,keys)
      values(u,sid_in,endpoint_in,jsonb_build_object('auth',my_keys->>'auth','p256dh',my_keys->>'p256dh'));
  elsif cmd='unsubscribe' then
    delete from gude_notify.devices where uid=u and sid=sid_in;
  elsif cmd='test' then
    update gude_notify.devices set last_test=now() where uid=u and sid=sid_in and (last_test is null or last_test<now()-interval '30 seconds')
      returning id into device_id;
    if not found then raise exception 'test unavailable'; end if;
    insert into gude_notify.jobs(device,code,day) values(device_id,'test',berlin::date);
    perform gude_notify.enqueue('test',device_id);
  elsif cmd is distinct from 'read' then raise exception 'invalid command'; end if;

  select jsonb_build_object('owner',u,'pub',(select pub from gude_notify.config),
    'device',(select id from gude_notify.devices where uid=u and sid=sid_in),
    'rules',coalesce(jsonb_agg(jsonb_build_object('code',r.code,'app',r.app,
      'time',to_char(coalesce(p.at_time,r.at_time),'HH24:MI'),'enabled',coalesce(p.enabled,false),
      'due',case when p.enabled and berlin::time>=p.at_time then gude_notify.needed(u,r.code,berlin::date) else false end)
      order by r.code),'[]'::jsonb)) into result
    from gude_notify.rules r left join gude_notify.preferences p on p.code=r.code and p.uid=u
    where gude_notify.allowed(u,r.app);
  return result;
end;
$$;
revoke all on all functions in schema gude_notify from public, anon, authenticated;
grant usage on schema gude_notify to authenticated;
grant execute on function gude_notify.settings(text,jsonb) to authenticated;
-- Nur für den Versanddienst, keine Endpunkte oder privaten Schlüssel für Browserrollen.
create function public.gude_push_claim(p_ticket uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare kind_in text; outbox jsonb; keys_out jsonb;
begin
  update gude_notify.batches set claimed=now() where ticket=p_ticket and claimed is null
    and created>now()-interval '60 seconds' returning kind into kind_in;
  if not found then return null; end if;
  if kind_in='init' then return jsonb_build_object('init',true); end if;
  update gude_notify.jobs j set status='skipped' where j.batch=p_ticket and j.status='queued'
    and not gude_notify.still_due(j);
  select jsonb_agg(jsonb_build_object('id',d.id,'subscription',jsonb_build_object('endpoint',d.endpoint,'keys',d.keys),
    'codes',items.codes)) into outbox from
    (select j.device,jsonb_agg(j.code order by j.code) as codes from gude_notify.jobs j
      where j.batch=p_ticket and j.status='queued' group by j.device) items
    join gude_notify.devices d on d.id=items.device;
  if outbox is null then return jsonb_build_object('outbox','[]'::jsonb); end if;
  select jsonb_build_object('publicKey',c.pub,'privateKey',s.decrypted_secret) into keys_out
    from gude_notify.config c join vault.decrypted_secrets s on c.secret_id=s.id;
  return jsonb_build_object('outbox',outbox,'vapid',keys_out);
end;
$$;
create function public.gude_push_finish(p_ticket uuid, p_result jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare kind_in text; item jsonb; sid_in uuid; dev uuid;
begin
  update gude_notify.batches set finished=now() where ticket=p_ticket and finished is null and claimed>now()-interval '2 minutes'
    returning kind into kind_in;
  if not found then return false; end if;
  if kind_in='init' then
    if not exists(select from gude_notify.config) then
      if not coalesce((p_result->>'publicKey') ~ '^B[A-Za-z0-9_-]{86}$' and
        (p_result->>'privateKey') ~ '^[a-zA-Z0-9_-]{43}$',false) then raise exception 'invalid pair'; end if;
      select vault.create_secret(p_result->>'privateKey','gude_push_signing_v1') into sid_in;
      insert into gude_notify.config(pub,secret_id) values(p_result->>'publicKey',sid_in);
    end if;
  else
    for item in select value from jsonb_array_elements(p_result) loop
      dev:=(item->>'id')::uuid;
      update gude_notify.jobs set status=case item->>'status' when 'sent' then 'sent' when 'retry' then 'waiting' else 'failed' end
        where batch=p_ticket and device=dev and status='queued';
      if found and item->>'status'='expired' then delete from gude_notify.devices where id=dev; end if;
    end loop;
  end if;
  return true;
end;
$$;
revoke all on function public.gude_push_claim(uuid), public.gude_push_finish(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.gude_push_claim(uuid), public.gude_push_finish(uuid,jsonb) to service_role;
