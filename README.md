# GUDE Apps

Start-App mit Kacheln für mehrere kleine Web-Apps. Ein Login, ein Supabase-Projekt, Freigaben pro Person und App.

**Adresse:** https://dariogude.github.io/gudeapps/

## Aufbau

```
apps/
├─ index.html              Start-App: Login, Kacheln (max. 9), Konto, Freigaben
├─ manifest.webmanifest    Installation als App (Vollbild) + Schnellzugriffe
├─ sw.js                   EIN Service Worker für alle Apps (Offline-Start)
├─ icons/                  App-Symbol, Wortmarke, Schnellzugriff-Symbole
├─ shared/
│  ├─ config.js            Supabase-Adresse + Schlüssel (einzige Stelle!)
│  └─ supabase-2.118.0.js  Supabase-Bibliothek, fest eingebunden
├─ kochbuch/index.html     Rezepte + Wochenplan   → Tabellen kochbuch_*
├─ fitness/index.html      Übungen, Pläne, Kalender → bisherige Fitness-Tabellen
├─ listen/index.html       Einkaufslisten         → Tabellen einkauf_*
├─ kroatisch/              Kroatisch/Riječi, Aufbaupaket
├─ vokabeln/               Englisch/WorkWords, Aufbaupaket
└─ _db/                    SQL-Skripte (werden von GitHub Pages nicht veröffentlicht)
```

## Regeln

- **Eine App = ein Ordner = eine index.html.** Der Ordnername ist zugleich App-Kennung (`platform_apps.id`) und Tabellen-Präfix.
- **Geteilt wird nur `shared/`.** Ein Wechsel des Supabase-Projekts ändert genau eine Datei: `shared/config.js`.
- **Schlüssel:** nur der Publishable Key (`sb_publishable_…`) bzw. der alte anon-Key. **Nie** den Secret Key ins Repo.
- **Freigaben sitzen in der Datenbank** (RLS + `has_app()`), nicht im HTML. Ohne Freigabe liefert die Datenbank nichts.
- **SQL nummeriert** in `_db/` ablegen: `00_` Plattform, `10_` Kochbuch, `20_` Fitness (bleibt wie sie ist), `30_` Listen, `40_` nächste App …
- Vor größeren Änderungen ein Release setzen (GitHub → Releases → „Create a new release“), dann gibt es einen Stand zum Zurückholen.

## Neue App hinzufügen (Checkliste)

1. Ordner anlegen, z. B. `notizen/index.html`. Im `<head>`:
   `<link rel="manifest" href="../manifest.webmanifest">`, `<script src="../shared/config.js">`, `<script src="../shared/supabase-2.118.0.js">`
2. Client mit `window.supabase.createClient(GUDE_APPS.supabaseUrl, GUDE_APPS.supabaseKey)` erstellen (Standard-Sitzungsspeicher → Login wird geteilt).
3. „← Apps“-Link auf `../` einbauen. Service Worker: `navigator.serviceWorker.register('../sw.js', { scope: '../' })`.
4. SQL `_db/40_notizen.sql`: Tabellen `notizen_*`, RLS an, Policy für `authenticated` und zusätzlich
   `select public.platform_gate('notizen_tabelle', 'notizen');` (Sperre ohne Freigabe).
5. App eintragen: `insert into public.platform_apps (id, name, description, url, icon, color, sort) values ('notizen','Notizen','Schnell festhalten','notizen/','📝','#5B4B9A',40);`
6. In `sw.js` den Ordner in `PRECACHE` ergänzen und `CACHE` hochzählen (`gude-apps-v2`).
7. Optional: Schnellzugriff in `manifest.webmanifest` ergänzen (max. 4 werden angezeigt).
8. In der Start-App unter Konto → Freigaben die App für die gewünschten Personen einschalten.

## Lernstände (Vokabeln und Kroatisch)

`_db/61_learning_progress.sql` einmalig im Plattform-Projekt ausführen. Die Tabelle enthält je Benutzer und App einen versionierten Lernstand. RLS verlangt sowohl Kontoinhaberschaft als auch App-Freigabe; kein anonymer Zugriff. Bestehende lokale Schlüssel bleiben unverändert. Beim ersten Online-Start wird ein vorhandener lokaler Lernstand übernommen, wenn noch kein Serverstand existiert. Auf einem neuen Gerät lädt die App den Cloud-Stand nach Anmeldung. Änderungen werden lokal gepuffert und per Versionsvergleich gesichert. Bei einer Abweichung werden keine Versionen automatisch überschrieben; beide Stände lassen sich als JSON exportieren und der gewünschte Stand kann bewusst ausgewählt werden. Die lokale Konfliktkopie ist gerätegebunden. Ein Backup bleibt zusätzlich empfehlenswert.
