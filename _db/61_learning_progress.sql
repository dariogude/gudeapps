-- Pro Benutzer und App ein persönlicher Lernstand. Bestehende Tabellen bleiben unangetastet.
begin;
create table public.learning_progress (
  user_id uuid not null references auth.users(id) on delete cascade,
  app_id text not null check (app_id in ('vokabeln','kroatisch')),
  revision uuid not null,
  state text not null check (coalesce(jsonb_typeof(state::jsonb) = 'object' and jsonb_typeof(state::jsonb->'settings') = 'object' and jsonb_typeof(state::jsonb->'cards') = 'object', false)),
  updated_at timestamptz not null default now(),
  primary key(user_id, app_id)
);
alter table public.learning_progress enable row level security;
revoke all on public.learning_progress from public, anon, authenticated;
grant select, insert on public.learning_progress to authenticated;
grant update (state,revision,updated_at) on public.learning_progress to authenticated;
create policy learning_progress_read on public.learning_progress for select to authenticated using ((select auth.uid()) = user_id and public.has_app(app_id));
create policy learning_progress_insert on public.learning_progress for insert to authenticated with check ((select auth.uid()) = user_id and public.has_app(app_id));
create policy learning_progress_update on public.learning_progress for update to authenticated using ((select auth.uid()) = user_id and public.has_app(app_id)) with check ((select auth.uid()) = user_id and public.has_app(app_id));
commit;
