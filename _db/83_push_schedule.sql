-- Erst nach erfolgreichem Server-Selbsttest. Keine Nachrichten ohne Nutzer- und Gerätefreigabe.
do $$
begin
  if not exists(select from gude_notify.config where length(pub)=87) then
    raise exception 'push init missing';
  end if;
  perform cron.schedule('gude-notifications', '* * * * *', 'select gude_notify.tick()');
end$$;
