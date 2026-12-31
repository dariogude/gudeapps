-- Abhängigkeiten siehe 79. Keine Änderung an bestehenden App-Tabellen.
create schema gude_notify;
revoke all on schema gude_notify from public, anon, authenticated;
alter default privileges in schema gude_notify revoke execute on functions from public;

create table gude_notify.rules (
  code text primary key, app text not null, at_time time not null
);
insert into gude_notify.rules values
 ('rice','kochbuch','20:30'), ('chickpeas','kochbuch','20:30'),
 ('prep','kochbuch','20:30'), ('menu','kochbuch','18:30'),
 ('english','vokabeln','21:15'), ('croatian','kroatisch','21:15'),
 ('wwm','wwm','20:00'), ('training','fitness','08:00'), ('shopping','listen','17:30');

-- Fehlt eine Zeile, ist die Regel ausgeschaltet. Pro Browser und Sitzung eigenes Opt-in.
create table gude_notify.preferences (
  uid uuid references auth.users(id) on delete cascade, code text references gude_notify.rules,
  at_time time not null, enabled boolean not null default true, changed timestamptz not null default now(), primary key(uid,code)
);
alter table gude_notify.rules enable row level security;
alter table gude_notify.preferences enable row level security;
revoke all on all tables in schema gude_notify from public, anon, authenticated;

create function gude_notify.allowed(u uuid, appname text) returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from public.platform_apps a where a.id=appname and a.active)
    and exists (select 1 from public.app_access aa where aa.user_id=u and
      (aa.app_id=appname or (aa.app_id='platform' and aa.role='admin')));
$$;
create function gude_notify.live(u uuid, session_key uuid) returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from auth.sessions s join auth.users a on a.id=s.user_id
      where s.id=session_key and s.user_id=u and (s.not_after is null or s.not_after>now())
        and (a.banned_until is null or a.banned_until<=now()) and a.deleted_at is null);
$$;

-- Nur Gerichte und Zutaten bzw. Zubereitung prüfen. Tages- und Rezeptnotizen bleiben außen vor.
create function gude_notify.kitchen(k text, dish text, ingredients jsonb, steps jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  title text:=lower(coalesce(dish,''));
  items jsonb:=case when jsonb_typeof(ingredients)='array' then ingredients else '[]'::jsonb end;
  chick text:='\mkichererbsen?\M';
  ready text:='\m(dose[n]?|glas|gläser|konserve[n]?|vorgekocht\w*|gekocht\w*|gegart\w*|abgetropft\w*|abtro(pf|pfgewicht)\w*|fertig\w*)\M';
  rice text:='\m((natur|vollkorn|langkorn|rundkorn|wild|basmati|jasmin|braun|sushi|milch|klebe|risotto|duft|parboiled|thai)?reis(e|es|gericht\w*|pfanne\w*|salat\w*|bowl\w*)?|basmati|risotto)\M';
begin
  if k='rice' then
    return title ~ rice or exists(select from jsonb_array_elements_text(items) t(v) where lower(v) ~ rice);
  elsif k='chickpeas' then
    if exists(select from jsonb_array_elements_text(items) t(v) where lower(v) ~ chick) then
      return exists(select from jsonb_array_elements_text(items) t(v)
        where lower(v) ~ chick and lower(v) !~ ready);
    end if;
    return title ~ '\mkichererbsen?' and title !~ ready and title !~ 'kichererbsen(mehl|nudeln|pasta)';
  elsif k='prep' then
    return lower(coalesce(steps::text,'')) ~ '(über nacht|am vor(abend|tag)|übernacht|12 stunden|auftauen lassen)';
  end if;
  return false;
end;
$$;

create function gude_notify.needed(u uuid, k text, today date) returns boolean
language plpgsql stable set search_path = '' as $$
declare
  saved jsonb; plan jsonb; d text := (today-date '1970-01-01')::text;
begin
  if k in ('english','croatian') then
    select state::jsonb into saved from public.learning_progress where user_id=u
      and app_id=case k when 'english' then 'vokabeln' else 'kroatisch' end;
    return coalesce(saved#>>array['days',d,'rv'],'0')='0'
      and coalesce(saved#>>array['days',d,'done'],'0') not in ('1','true');
  elsif k='wwm' then
    return exists(select from wwm_private.questions q left join wwm_private.progress p on p.user_id=u
      where q.available_on=today and not coalesce((p.state#>'{spiel,antworten}') ? q.tag::text,false));
  elsif k='training' then
    return exists(select from public.calendar c where c.date=today and (c.owner is null or c.owner=u));
  elsif k='shopping' then
    return exists(select from public.einkauf_lists l join public.einkauf_cols c on c.list_id=l.id
      join public.einkauf_items i on i.list_id=l.id and i.col_id=c.id
      where (l.owner_id=u or u=any(l.shared_with)) and not l.deleted and not c.deleted and not i.deleted
        and not i.done and btrim(i.text)<>'');
  elsif k in ('rice','chickpeas','menu','prep') then
    select data->'entries' into plan from public.kochbuch_mealplan where date_key=to_char(today+1,'YYYY-MM-DD');
    if plan is null then return k='menu'; end if;
    if jsonb_typeof(plan)<>'array' then return false; end if;
    if k='menu' then return jsonb_array_length(plan)=0; end if;
    return exists(
      select from jsonb_array_elements(plan) e
      left join public.kochbuch_recipes r on e->>'type'='recipe' and r.id=e->>'recipeId'
      where e->>'type' in ('recipe','freetext') and
        gude_notify.kitchen(k,coalesce(r.data->>'name',e->>'text'),r.data->'ingredients',r.data->'steps')
    );
  end if;
  return false;
end;
$$;

-- Der Browser bekommt nur die eigene Auswahl und eine zufällige Gerätekennung.
create function gude_notify.settings(cmd text, args jsonb) returns jsonb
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
  elsif cmd is distinct from 'read' then raise exception 'invalid command'; end if;

  select jsonb_build_object('owner',u,'pub',null::text,'device',null::uuid,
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
create function public.gude_notifications(cmd text default 'read', args jsonb default '{}')
returns jsonb language sql security invoker set search_path='' as $$
  select gude_notify.settings(cmd,args);
$$;
revoke all on function public.gude_notifications(text,jsonb) from public,anon;
grant execute on function public.gude_notifications(text,jsonb) to authenticated;
