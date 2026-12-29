# GUDE Apps

Start-App mit Kacheln für mehrere kleine Web-Apps. Ein Login, ein Supabase-Projekt, Freigaben pro Person und App.

**Adresse:** https://dariogude.github.io/gudeapps/

## Aufbau

```
gudeapps/
├─ index.html              Start-App: Login, Kacheln (max. 9), Konto, Freigaben
├─ manifest.webmanifest    Installation als App (Vollbild) + Schnellzugriffe
├─ sw.js                   EIN Service Worker für alle Apps (Offline-Start)
├─ icons/                  App-Symbol, Wortmarke, Schnellzugriff-Symbole
├─ shared/
│  ├─ config.js            Supabase-Adresse + Schlüssel (einzige Stelle!)
│  ├─ session.js           Kontowechsel und Lesecaches für Startseite und Teil-Apps
│  └─ supabase-2.118.0.js  Supabase-Bibliothek, fest eingebunden
├─ kochbuch/index.html     Rezepte + Wochenplan   → Tabellen kochbuch_*
├─ fitness/index.html      Übungen, Pläne, Kalender → bisherige Fitness-Tabellen
├─ listen/index.html       Einkaufslisten         → Tabellen einkauf_*
├─ spiele/                 Spiele mit eigenem Speicher je Konto
├─ vokabeln/               Englisch/WorkWords, Lernstand lokal pro Konto
├─ _tests/                 Lokale Tests mit simulierten Daten
├─ kroatisch/              Kroatisch/Riječi, Aufbaupaket, Lernstand lokal pro Konto
└─ _db/                    SQL-Skripte (werden von GitHub Pages nicht veröffentlicht)
```

## Regeln

- **Eine App = ein Ordner = eine index.html.** Der Ordnername ist zugleich App-Kennung (`platform_apps.id`) und Tabellen-Präfix.
- **Geteilt wird nur `shared/`.** Ein Wechsel des Supabase-Projekts ändert genau eine Datei: `shared/config.js`.
- **Schlüssel:** nur der Publishable Key (`sb_publishable_…`) bzw. der alte anon-Key. **Nie** den Secret Key ins Repo.
- **Freigaben sitzen in der Datenbank** (RLS + `has_app()`), nicht im HTML. Ohne Freigabe liefert die Datenbank nichts.
- **SQL nummeriert** in `_db/` ablegen: `00_` Plattform, `10_` Kochbuch, `20_` Fitness (bleibt wie sie ist), `30_` Listen, `40_` nächste App …
- Vor größeren Änderungen ein Release setzen (GitHub → Releases → „Create a new release“), dann gibt es einen Stand zum Zurückholen.

## Schutzbedarf bei der Entwicklung

Die Stufe beschreibt das Ziel je **Funktion**. Die Zuordnung verändert keine Berechtigung.

| Stufe | Beispiele | Bei Änderungen berücksichtigen |
| --- | --- | --- |
| SL 1 | Spiele und Lernfortschritt | Lokale Daten je Konto trennen, eingebettete Inhalte isolieren |
| SL 2 | Listen, Rezepte und Fitness | App-Freigabe serverseitig prüfen, Eigentümer und gemeinsame Daten unterscheiden |
| SL 3 | Vertrauliche Notizen und Termine | Leserkreis, zweiten Faktor, Offline-Kopien und Exporte getrennt behandeln |
| SL 4 | Administration, hochsensible Dokumente | Privilegierte Aktionen zusätzlich absichern, bei Dokumenten Schlüsselverwaltung und Wiederherstellung planen |

Der Wochenplan einschließlich Tagesnotizen ist ein gemeinsamer Bereich. Eine individuelle Sichtbarkeit
von Notizen erfordert eigene Datenregeln. Eine Stufenangabe im Client reicht dafür nicht.

### Prüfen vor der Veröffentlichung

- Nur Testdaten verwenden. Mit Node ab Version 22 im Repo `node --test _tests/security.test.cjs` ausführen.
- Auf Testgeräten beide Konten, Abmelden in einem anderen Tab und die Zurück-Taste prüfen.
  Fitness nach einer Aktualisierung einmal online öffnen, anschließend die Offline-Ansicht prüfen.
- Lokale Datenspeicher mit eigenen Änderungen niemals pauschal beim Abmelden leeren.
  `GudeSession.forget(id)` betrifft nur die Kacheln und die Fitness-Lesekopie des Kontos.
- Bei Änderungen an SQL Berechtigungen der betroffenen Rollen, RLS, Trigger und Security Advisor vergleichen.
  `_db/90_security_basics.sql` dokumentiert die Migration `gude_security_basics` für PostgreSQL 17.
  Bei einer passenden Neuinstallation nach den App-Skripten in einer Transaktion ausführen.
  Niemals alte Einrichtungsskripte zum Test auf einer laufenden Datenbank wiederholen.

## Neue App hinzufügen (Checkliste)

1. Schutzbedarf je Funktion und erlaubte Benutzer festlegen. Ordner anlegen, z. B. `notizen/index.html`. Im `<head>`:
   `<link rel="manifest" href="../manifest.webmanifest">`, `<script src="../shared/config.js">`, `<script src="../shared/supabase-2.118.0.js">`
2. Client mit `window.supabase.createClient(GUDE_APPS.supabaseUrl, GUDE_APPS.supabaseKey)` erstellen (Standard-Sitzungsspeicher → Login wird geteilt). Bei reinen Online-Ansichten wie im Kochbuch `../shared/session.js` einbinden und nach der Anmeldung `GudeSession.watch(client.auth, session.user.id)` aufrufen. Bei Offline-Änderungen vor einem Kontowechsel den lokalen Stand sichern.
3. „← Apps“-Link auf `../` einbauen. Service Worker: `navigator.serviceWorker.register('../sw.js', { scope: '../' })`.
4. SQL `_db/40_notizen.sql`: Tabellen `notizen_*`, RLS an, Policy für `authenticated` und zusätzlich
   `select public.platform_gate('notizen_tabelle', 'notizen');` (Sperre ohne Freigabe).
5. App eintragen: `insert into public.platform_apps (id, name, description, url, icon, color, sort) values ('notizen','Notizen','Schnell festhalten','notizen/','📝','#5B4B9A',40);`
6. In `sw.js` den Ordner in `PRECACHE` ergänzen und `CACHE` hochzählen (`gude-apps-v2`).
7. Optional: Schnellzugriff in `manifest.webmanifest` ergänzen (max. 4 werden angezeigt).
8. In der Start-App unter Konto → Freigaben die App für die gewünschten Personen einschalten.
