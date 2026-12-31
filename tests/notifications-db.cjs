// Als ein Skript in einer SQL-Testsitzung ausführen. Keine echten Nutzer oder Push-Dienste.
const fs=require('node:fs'),path=require('node:path');
const ruleFile=fs.readFileSync(path.join(__dirname,'../_db/84_reminder_rules.sql'),'utf8');
const sample=ruleFile.replaceAll('public.','pg_temp.').replaceAll('wwm_private.','pg_temp.')
  .replaceAll('gude_notify.','pg_temp.').replace("(now() at time zone 'Europe/Berlin')::time","time '21:15'");
if(/\b(public|wwm_private|gude_notify|auth)\./i.test(sample))throw Error('Fixtures only');
console.log(`begin;
-- Transaktionslokale Beispiele. Keine echten Konto-, Rezept- oder Spieldaten.
create temp table pg_temp.learning_progress(user_id uuid,app_id text,state text) on commit drop;
create temp table pg_temp.questions(tag smallint,available_on date) on commit drop;
create temp table pg_temp.progress(user_id uuid,state jsonb) on commit drop;
create temp table pg_temp.calendar(date date,owner uuid) on commit drop;
create temp table pg_temp.einkauf_lists(id text,owner_id uuid,shared_with uuid[],deleted boolean) on commit drop;
create temp table pg_temp.einkauf_cols(id text,list_id text,deleted boolean) on commit drop;
create temp table pg_temp.einkauf_items(list_id text,col_id text,text text,deleted boolean,done boolean) on commit drop;
create temp table pg_temp.kochbuch_mealplan(date_key text,data jsonb) on commit drop;
create temp table pg_temp.kochbuch_recipes(id text,data jsonb) on commit drop;
-- Feste UUIDs existieren nur in den temporären Tabellen.
insert into pg_temp.learning_progress values
 ('00000000-0000-0000-0000-000000000001','vokabeln','{"days":{"20819":{"rv":1}}}'),
 ('00000000-0000-0000-0000-000000000002','kroatisch','{"days":{"20819":{"done":1}}}');
insert into pg_temp.questions values(1,'2027-01-01');
insert into pg_temp.progress values('00000000-0000-0000-0000-000000000001','{"spiel":{"antworten":{"1":{}}}}');
insert into pg_temp.calendar values('2027-01-01','00000000-0000-0000-0000-000000000001'),('2027-01-02',null);
insert into pg_temp.einkauf_lists values('l','00000000-0000-0000-0000-000000000001','{00000000-0000-0000-0000-000000000003}',false),
 ('m','00000000-0000-0000-0000-000000000002','{}',false);
insert into pg_temp.einkauf_cols values('c','l',false),('d','m',false);
insert into pg_temp.einkauf_items values('l','c','A',false,false),('m','d','B',false,true),('m','d','C',true,false);
insert into pg_temp.kochbuch_recipes values('r','{"name":"Curry","ingredients":["Reis","Kichererbsen aus der Dose"],"steps":["Über Nacht ziehen lassen"]}');
insert into pg_temp.kochbuch_mealplan values
 ('2027-01-02','{"entries":[{"type":"recipe","recipeId":"r"}]}'),
 ('2027-01-03','{"entries":[],"note":"Kichererbsen und Reis"}'),
 ('2027-01-04','{"entries":[{"type":"freetext","text":"Kichererbsen mit Gemüse"}]}'),
 ('2027-01-05','{"entries":[{"type":"freetext","text":"Reise nach Berlin"}]}');

`+sample+`
with scenarios(u,k,dd,expected) as (values
 (1,'english',0,false),(1,'croatian',0,true),(2,'english',0,true),(2,'croatian',0,false),
 (1,'wwm',0,false),(2,'wwm',0,true),(2,'wwm',1,false),
 (1,'training',0,true),(2,'training',0,false),(2,'training',1,true),
 (1,'shopping',0,true),(2,'shopping',0,false),(3,'shopping',0,true),
 (1,'rice',0,true),(1,'chickpeas',0,false),(1,'prep',0,true),(1,'menu',0,false),
 (1,'rice',1,false),(1,'chickpeas',1,false),(1,'menu',1,true),(1,'chickpeas',2,true),
 (1,'rice',3,false),(1,'menu',4,true)
), checks as (
 select *,pg_temp.needed(('00000000-0000-0000-0000-00000000000'||u::text)::uuid,k,date '2027-01-01'+dd) actual from scenarios
)
select count(*) cases, count(*) filter (where actual is distinct from expected) failed,
 array_agg(k) filter(where actual is distinct from expected) broken from checks;

with samples(k,dish,ings,steps,want) as (values
 ('rice','Basmatireis','[]'::jsonb,'[]'::jsonb,true),
 ('rice','Curry','["300 g Naturreis"]','[]',true),
 ('rice','Reisnudeln mit Gemüse','["Reisessig"]','[]',false),
 ('chickpeas','Curry','["200 g Kichererbsen, getrocknet"]','[]',true),
 ('chickpeas','Kichererbsencurry','["1 Dose Kichererbsen"]','[]',false),
 ('chickpeas','Curry','["Kichererbsen aus dem Glas"]','[]',false),
 ('chickpeas','Brot','["Kichererbsenmehl"]','[]',false),
 ('prep','Brot','[]','["Über Nacht ruhen lassen."]',true))
select count(*) cases, count(*) filter(where pg_temp.kitchen(k,dish,ings,steps) is distinct from want) failed from samples;
rollback;`);
