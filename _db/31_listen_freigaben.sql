-- Nach 30_listen einmalig in einer Transaktion ausführen.
-- Bestehende Haushaltslisten behalten ihre bisherigen Teilnehmer.
alter table public.einkauf_lists
  add column owner_id uuid default null,
  add column shared_with uuid[] not null default '{}';

do $$
declare admin_id uuid;
begin
  select user_id into strict admin_id from public.app_access where app_id='platform' and role='admin';
  update public.einkauf_lists set owner_id=admin_id,
    shared_with=array(select user_id from public.app_access where app_id='listen' and user_id<>admin_id);
end $$;
alter table public.einkauf_lists alter column owner_id set not null, alter column owner_id set default auth.uid();

create function public.listen_people() returns table(person uuid, email text)
language sql stable security definer set search_path='' as $$
  select u.id, u.email::text from auth.users u
  where public.has_app('listen') and exists (
    select 1 from public.app_access a where a.user_id=u.id and
    (a.app_id='listen' or (a.app_id='platform' and a.role='admin')))
  order by lower(u.email);
$$;
revoke all on function public.listen_people() from public, anon;
grant execute on function public.listen_people() to authenticated;

create function public.listen_guard() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='UPDATE' then
    if new.owner_id is distinct from old.owner_id or new.id<>old.id then
      raise exception 'Unveränderliche Liste' using errcode='42501';
    end if;
    if new.shared_with=old.shared_with and new.deleted=old.deleted then return new; end if;
  end if;
  if new.owner_id is distinct from auth.uid() then
    raise exception 'Nur der Besitzer darf Freigaben ändern oder die Liste löschen' using errcode='42501';
  end if;
  if cardinality(new.shared_with) <> (select count(*) from public.listen_people() p
      where p.person<>new.owner_id and p.person=any(new.shared_with)) then
    raise exception 'Ungültige Freigabe' using errcode='42501';
  end if;
  return new;
end $$;
revoke all on function public.listen_guard() from public, anon, authenticated;
create trigger listen_guard before insert or update on public.einkauf_lists
  for each row execute function public.listen_guard();

create policy listen_members on public.einkauf_lists as restrictive for all to authenticated
  using (owner_id=auth.uid() or auth.uid()=any(shared_with))
  with check (owner_id=auth.uid() or auth.uid()=any(shared_with));
create policy listen_columns on public.einkauf_cols as restrictive for all to authenticated
  using (exists(select 1 from public.einkauf_lists l where l.id=list_id))
  with check (exists(select 1 from public.einkauf_lists l where l.id=list_id));
create policy listen_items on public.einkauf_items as restrictive for all to authenticated
  using (exists(select 1 from public.einkauf_lists l where l.id=list_id))
  with check (exists(select 1 from public.einkauf_lists l where l.id=list_id));
-- Die App verwendet ausschließlich Soft-Deletes.
revoke delete, truncate on public.einkauf_lists, public.einkauf_cols, public.einkauf_items from authenticated, anon, public;
