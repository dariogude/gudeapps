-- =====================================================================
-- GUDE Apps · 30_listen.sql – Tabellen der App „Listen“ (Präfix einkauf_)
-- Im Plattform-Projekt ausführen, NACH 00_platform.sql.
-- Mehrfach ausführbar. Bestehende Daten bleiben erhalten.
-- =====================================================================

create table if not exists public.einkauf_lists (
  id          text primary key,
  name        text not null default '',
  icon        text,
  pinned      boolean not null default false,
  pos         double precision not null default 0,
  updated_at  timestamptz not null default now(),
  deleted     boolean not null default false,
  synced_at   timestamptz not null default now(),
  updated_by  uuid default auth.uid()
);

create table if not exists public.einkauf_cols (
  id          text primary key,
  list_id     text not null,
  name        text not null default '',
  c1          text,
  c2          text,
  icon        text,
  pos         double precision not null default 0,
  updated_at  timestamptz not null default now(),
  deleted     boolean not null default false,
  synced_at   timestamptz not null default now(),
  updated_by  uuid default auth.uid()
);

create table if not exists public.einkauf_items (
  id          text primary key,
  col_id      text not null,
  list_id     text not null,
  text        text not null default '',
  done        boolean not null default false,
  imp         boolean not null default false,
  pos         double precision not null default 0,
  updated_at  timestamptz not null default now(),
  deleted     boolean not null default false,
  synced_at   timestamptz not null default now(),
  updated_by  uuid default auth.uid()
);

create index if not exists einkauf_lists_synced_idx on public.einkauf_lists (synced_at);
create index if not exists einkauf_cols_synced_idx  on public.einkauf_cols  (synced_at);
create index if not exists einkauf_items_synced_idx on public.einkauf_items (synced_at);

-- Jüngere Änderung gewinnt: ältere Uploads werden verworfen, synced_at kommt immer vom Server
create or replace function public.einkauf_lww()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.updated_at < old.updated_at then
    return old;
  end if;
  new.synced_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  return new;
end;
$$;

drop trigger if exists einkauf_lists_lww on public.einkauf_lists;
create trigger einkauf_lists_lww before insert or update on public.einkauf_lists for each row execute function public.einkauf_lww();
drop trigger if exists einkauf_cols_lww on public.einkauf_cols;
create trigger einkauf_cols_lww before insert or update on public.einkauf_cols for each row execute function public.einkauf_lww();
drop trigger if exists einkauf_items_lww on public.einkauf_items;
create trigger einkauf_items_lww before insert or update on public.einkauf_items for each row execute function public.einkauf_lww();

-- Row Level Security: jeder angemeldete Nutzer darf alles (gemeinsamer Haushalt), anonym nichts
alter table public.einkauf_lists enable row level security;
alter table public.einkauf_cols  enable row level security;
alter table public.einkauf_items enable row level security;

drop policy if exists "einkauf_auth_all" on public.einkauf_lists;
create policy "einkauf_auth_all" on public.einkauf_lists for all to authenticated using (true) with check (true);
drop policy if exists "einkauf_auth_all" on public.einkauf_cols;
create policy "einkauf_auth_all" on public.einkauf_cols  for all to authenticated using (true) with check (true);
drop policy if exists "einkauf_auth_all" on public.einkauf_items;
create policy "einkauf_auth_all" on public.einkauf_items for all to authenticated using (true) with check (true);

grant select, insert, update, delete on public.einkauf_lists, public.einkauf_cols, public.einkauf_items to authenticated;
revoke all on public.einkauf_lists, public.einkauf_cols, public.einkauf_items from anon;

-- Zusätzlich: nur Nutzer mit Freigabe für „listen“ (siehe 00_platform.sql)
select public.platform_gate('einkauf_lists', 'listen');
select public.platform_gate('einkauf_cols',  'listen');
select public.platform_gate('einkauf_items', 'listen');

-- Realtime: Änderungen anderer Geräte sofort melden
do $$
begin
  begin alter publication supabase_realtime add table public.einkauf_lists; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.einkauf_cols;  exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.einkauf_items; exception when duplicate_object then null; end;
end $$;

-- Kontrolle: drei Tabellen mit rowsecurity = true und je einer app_gate-Policy
select t.tablename, t.rowsecurity, p.policyname, p.permissive
from pg_tables t left join pg_policies p on p.tablename = t.tablename and p.policyname = 'app_gate'
where t.tablename like 'einkauf_%' order by t.tablename;
