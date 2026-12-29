-- GUDE Apps, PostgreSQL 17. Nach den App-Skripten als eine Transaktion ausführen.
-- Nur technische Rechte der API-Rollen. Daten, RLS und CRUD-Rechte bleiben erhalten.
set local lock_timeout = '2s';

-- Die beiden Trigger verwenden nur NEW/OLD und eingebaute Funktionen.
alter function public.touch_updated_at() set search_path = pg_catalog;
alter function public.exercises_before_update() set search_path = pg_catalog;

-- Die Startseite fragt diese Funktionen erst nach dem Login ab.
-- has_app(text) bleibt für die vorhandenen restriktiven Policies unverändert.
revoke execute on function public.is_platform_admin(),
  public.platform_has_admin(), public.claim_platform_admin() from public, anon;

-- Privilegierte Trigger sind keine RPC-Endpunkte für App-Nutzer.
-- Bestehende Trigger und deren Eigentümer bleiben unverändert.
revoke execute on function public.log_sets_change(), public.rls_auto_enable()
  from public, anon, authenticated;

-- Keine Tabellenverwaltung über Browser-Rollen.
revoke truncate, references, trigger, maintain on table
  public.platform_apps, public.app_access,
  public.exercises, public.exercise_history, public.workouts, public.calendar,
  public.kochbuch_recipes, public.kochbuch_mealplan,
  public.einkauf_lists, public.einkauf_cols, public.einkauf_items
  from anon, authenticated;

-- Bei fehlenden App-Funktionen den gesamten Schritt zurückrollen.
do $check$
declare
  fn regprocedure;
begin
  foreach fn in array array[
    'public.has_app(text)'::regprocedure, 'public.is_platform_admin()'::regprocedure,
    'public.platform_has_admin()'::regprocedure, 'public.claim_platform_admin()'::regprocedure,
    'public.admin_list_users()'::regprocedure, 'public.listen_people()'::regprocedure
  ] loop
    if not has_function_privilege('authenticated', fn, 'EXECUTE') then
      raise exception 'Fehlendes RPC-Recht für %', fn;
    end if;
  end loop;
end;
$check$;
