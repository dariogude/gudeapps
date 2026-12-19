-- =====================================================================
-- GUDE Apps · 00_platform.sql
-- Einmal im Plattform-Projekt (= bisheriges Fitness-Projekt) ausführen:
-- Supabase → SQL Editor → New query → alles einfügen → Run
--
-- Nichts anpassen nötig. Mehrfach ausführbar, bestehende Daten bleiben unverändert.
-- Läuft komplett oder gar nicht (eine Transaktion).
-- Admin wird, wer sich danach als Erster in GUDE Apps anmeldet und
-- „Als Admin einrichten“ antippt (geht nur, solange es noch keinen Admin gibt).
-- =====================================================================
begin;

-- 1) App-Verzeichnis: welche Apps es gibt und wohin die Kachel führt ---------
create table if not exists public.platform_apps (
  id          text primary key check (id ~ '^[a-z][a-z0-9_]{1,30}$'),
  name        text not null,
  description text not null default '',
  url         text not null,                    -- relativ zur Start-App, z. B. 'listen/'
  icon        text not null default '📦',       -- Ersatz, falls die Start-App kein eigenes Symbol kennt
  color       text not null default '#A55C0C',  -- Kachelfarbe
  sort        integer not null default 100,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

-- 2) Freigaben: wer welche App sehen darf ----------------------------------
--    app_id = 'platform' mit role = 'admin' = Admin (sieht automatisch alle Apps)
create table if not exists public.app_access (
  user_id    uuid not null references auth.users(id) on delete cascade,
  app_id     text not null references public.platform_apps(id) on delete cascade,
  role       text not null default 'user' check (role in ('user','admin')),
  granted_at timestamptz not null default now(),
  primary key (user_id, app_id)
);

-- 3) Prüffunktionen ---------------------------------------------------------
create or replace function public.is_platform_admin()
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.app_access a
                 where a.user_id = auth.uid() and a.app_id = 'platform' and a.role = 'admin');
$$;

create or replace function public.has_app(p_app text)
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.app_access a
                 where a.user_id = auth.uid()
                   and (a.app_id = p_app or (a.app_id = 'platform' and a.role = 'admin')));
$$;

create or replace function public.platform_has_admin()
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.app_access where app_id = 'platform' and role = 'admin');
$$;

-- Erster Admin per Knopf in der Start-App (nur solange es keinen Admin gibt)
create or replace function public.claim_platform_admin()
returns boolean language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then return false; end if;
  lock table public.app_access in share row exclusive mode;
  if exists (select 1 from public.app_access where app_id = 'platform' and role = 'admin') then
    return false;
  end if;
  insert into public.app_access (user_id, app_id, role) values (auth.uid(), 'platform', 'admin')
  on conflict (user_id, app_id) do update set role = 'admin';
  return true;
end;
$$;

revoke all on function public.is_platform_admin(), public.has_app(text),
                       public.platform_has_admin(), public.claim_platform_admin() from public;
grant execute on function public.is_platform_admin(), public.has_app(text) to anon, authenticated;
grant execute on function public.platform_has_admin(), public.claim_platform_admin() to authenticated;

-- 4) Schutzschicht für App-Tabellen -----------------------------------------
--    RESTRIKTIVE Policy "app_gate": wird mit bestehenden Policies UND-verknüpft.
--    Für neue Apps: select public.platform_gate('notizen_eintraege', 'notizen');
create or replace function public.platform_gate(p_table text, p_app text)
returns void language plpgsql set search_path = public
as $$
begin
  execute format('alter table public.%I enable row level security', p_table);
  execute format('drop policy if exists app_gate on public.%I', p_table);
  execute format(
    'create policy app_gate on public.%I as restrictive for all to public
       using ((select public.has_app(%L))) with check ((select public.has_app(%L)))',
    p_table, p_app, p_app);
end;
$$;
revoke all on function public.platform_gate(text, text) from public, anon, authenticated;

-- 5) Nutzerliste für die Freigaben-Verwaltung (nur Admins) -------------------
create or replace function public.admin_list_users()
returns table (id uuid, email text, created_at timestamptz, last_sign_in_at timestamptz)
language plpgsql stable security definer set search_path = public, auth
as $$
begin
  if not public.is_platform_admin() then
    raise exception 'Nur für Admins' using errcode = '42501';
  end if;
  return query select u.id, u.email::text, u.created_at, u.last_sign_in_at
               from auth.users u order by lower(u.email);
end;
$$;
revoke all on function public.admin_list_users() from public, anon;
grant execute on function public.admin_list_users() to authenticated;

-- 6) Zugriffsregeln für die Plattform-Tabellen ------------------------------
alter table public.platform_apps enable row level security;
alter table public.app_access    enable row level security;

drop policy if exists platform_apps_read  on public.platform_apps;
drop policy if exists platform_apps_admin on public.platform_apps;
create policy platform_apps_read on public.platform_apps for select to authenticated
  using ((select public.is_platform_admin()) or (active and public.has_app(id)));
create policy platform_apps_admin on public.platform_apps for all to authenticated
  using ((select public.is_platform_admin())) with check ((select public.is_platform_admin()));

drop policy if exists app_access_read  on public.app_access;
drop policy if exists app_access_admin on public.app_access;
create policy app_access_read on public.app_access for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_platform_admin()));
create policy app_access_admin on public.app_access for all to authenticated
  using ((select public.is_platform_admin())) with check ((select public.is_platform_admin()));

grant select, insert, update, delete on public.platform_apps, public.app_access to authenticated;
revoke all on public.platform_apps, public.app_access from anon;

-- 7) Apps eintragen (Adressen relativ zur Start-App) --------------------------
insert into public.platform_apps (id, name, description, url, icon, color, sort, active) values
  ('platform', 'Verwaltung', 'Freigaben und Einstellungen', './',        '⚙️', '#68717B',  0, false),
  ('kochbuch', 'Kochbuch',   'Rezepte und Wochenplan',      'kochbuch/', '🍲', '#1F3A5F', 10, true),
  ('fitness',  'Fitness',    'Übungen, Pläne, Kalender',    'fitness/',  '🏋️', '#2E7D4F', 20, true),
  ('listen',   'Listen',     'Einkauf nach Markt',          'listen/',   '🛒', '#A55C0C', 30, true)
on conflict (id) do update
  set name = excluded.name, description = excluded.description, url = excluded.url;

-- Alle bisherigen Nutzer dieses Projekts nutzen Fitness und behalten den Zugriff
-- (nur beim allerersten Lauf, damit später angelegte Nutzer nicht automatisch Fitness bekommen)
insert into public.app_access (user_id, app_id)
select u.id, 'fitness' from auth.users u
where not exists (select 1 from public.app_access where app_id = 'fitness')
on conflict do nothing;

-- 8) Bestehende Fitness-Tabellen und Fotos hinter die Freigabe legen --------
do $$
declare t text;
begin
  foreach t in array array['exercises','exercise_history','workouts','calendar'] loop
    if to_regclass('public.' || t) is not null then
      perform public.platform_gate(t, 'fitness');
    end if;
  end loop;
  if to_regclass('storage.objects') is not null then
    begin
      execute 'drop policy if exists app_gate_fitness_photos on storage.objects';
      execute $p$
        create policy app_gate_fitness_photos on storage.objects as restrictive for all to public
          using (bucket_id <> 'exercise-photos' or (select public.has_app('fitness')))
          with check (bucket_id <> 'exercise-photos' or (select public.has_app('fitness')))
      $p$;
    exception when insufficient_privilege then
      raise notice 'Foto-Schutz übersprungen (keine Rechte auf storage.objects) – Fotos funktionieren wie bisher.';
    end;
  end if;
end $$;

commit;

-- Kontrolle: Fitness-Freigaben (= bisherige Nutzer) und je Fitness-Tabelle eine Zeile app_gate
select a.app_id, a.role, count(*) as nutzer from public.app_access a group by 1, 2 order by 1;
select tablename, policyname, permissive from pg_policies where policyname like 'app_gate%' order by 1;
