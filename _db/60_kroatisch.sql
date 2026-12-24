-- Neue App im bestehenden GUDE-Apps-Verzeichnis. Keine weiteren Freigaben.
insert into public.platform_apps (id,name,description,url,icon,color,sort,active)
values ('kroatisch','Kroatisch','Vokabeln und Grammatik','kroatisch/','🇭🇷','#A51F32',60,true)
on conflict (id) do nothing;
