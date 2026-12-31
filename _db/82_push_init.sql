-- Nach dem Deployment der Edge Function. Erzeugt VAPID einmalig im Server, kein Versand.
do $$
begin
  if not exists(select from gude_notify.config) then
    perform gude_notify.enqueue('init');
  end if;
end$$;
