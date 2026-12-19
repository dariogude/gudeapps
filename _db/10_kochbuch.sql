-- =====================================================================
-- GUDE Apps · 10_kochbuch.sql – Tabellen der App „Kochbuch“
-- Im Plattform-Projekt ausführen, NACH 00_platform.sql. Mehrfach ausführbar.
-- Die Rezepte kommen danach per Import in der Kochbuch-App hinein.
-- Gleicher Aufbau wie bisher (id/date_key + data als JSON), nur mit Präfix kochbuch_.
-- =====================================================================
begin;

create table if not exists public.kochbuch_recipes (
  id          text primary key,
  data        jsonb not null,
  user_id     uuid default auth.uid(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.kochbuch_mealplan (
  date_key    text primary key,
  data        jsonb not null,
  user_id     uuid default auth.uid(),
  updated_at  timestamptz not null default now()
);

-- updated_at bei jeder Änderung setzen
create or replace function public.kochbuch_touch()
returns trigger language plpgsql set search_path = public
as $$ begin new.updated_at := now(); return new; end; $$;

drop trigger if exists kochbuch_recipes_touch on public.kochbuch_recipes;
create trigger kochbuch_recipes_touch before update on public.kochbuch_recipes
  for each row execute function public.kochbuch_touch();
drop trigger if exists kochbuch_mealplan_touch on public.kochbuch_mealplan;
create trigger kochbuch_mealplan_touch before update on public.kochbuch_mealplan
  for each row execute function public.kochbuch_touch();

-- Zugriff: angemeldete Nutzer mit Freigabe „kochbuch“ dürfen alles (gemeinsames Kochbuch)
alter table public.kochbuch_recipes  enable row level security;
alter table public.kochbuch_mealplan enable row level security;
drop policy if exists kochbuch_auth_all on public.kochbuch_recipes;
create policy kochbuch_auth_all on public.kochbuch_recipes  for all to authenticated using (true) with check (true);
drop policy if exists kochbuch_auth_all on public.kochbuch_mealplan;
create policy kochbuch_auth_all on public.kochbuch_mealplan for all to authenticated using (true) with check (true);
select public.platform_gate('kochbuch_recipes',  'kochbuch');
select public.platform_gate('kochbuch_mealplan', 'kochbuch');

grant select, insert, update, delete on public.kochbuch_recipes, public.kochbuch_mealplan to authenticated;
revoke all on public.kochbuch_recipes, public.kochbuch_mealplan from anon;

commit;

-- Kontrolle: nach dem Import 87 Rezepte und 161 Plantage
select (select count(*) from public.kochbuch_recipes)  as rezepte,
       (select count(*) from public.kochbuch_mealplan) as plantage;
