# GUDE Apps

Start-App mit Kacheln für mehrere kleine Web-Apps. Ein Login, ein Supabase-Projekt, Freigaben pro Person und App.

**Adresse:** https://dariogude.github.io/gudeapps/

## Aufbau

```
apps/
├─ index.html              Start-App: Login, Kacheln, Konto, Freigaben, Benachrichtigungen
├─ manifest.webmanifest    Installation als App (Vollbild) + Schnellzugriffe
├─ sw.js                   Service Worker für Offline-Start und Web Push
├─ icons/                  App-Symbol, Wortmarke, Schnellzugriff-Symbole
├─ shared/
│  ├─ config.js            Supabase-Adresse und öffentlicher Schlüssel
│  ├─ push-core-v1.js      Feste Texte, App-Ziele, lokale Gerätebindung
│  ├─ notifications-v1.*   Einstellungen und Hinweise in der Übersicht
│  └─ supabase-2.118.0.js  Supabase-Bibliothek, fest eingebunden
├─ kochbuch/index.html     Rezepte + Wochenplan   → Tabellen kochbuch_*
├─ fitness/index.html      Übungen, Pläne, Kalender → bisherige Fitness-Tabellen
├─ listen/index.html       Einkaufslisten         → Tabellen einkauf_*
├─ kroatisch/              Kroatisch/Riječi, Aufbaupaket
├─ vokabeln/               Englisch/WorkWords, Aufbaupaket
├─ WWM/                    WWM mit Tagesfrage und Spielkalender
├─ _push/                  Supabase Edge Function für Web Push
└─ _db/                    SQL-Skripte (werden von GitHub Pages nicht veröffentlicht)
```

## Regeln

- **Eine App = ein Ordner = eine index.html.** Der Ordnername ist zugleich App-Kennung (`platform_apps.id`) und Tabellen-Präfix.
- **Geteilt wird nur `shared/`.** Bei einem Projektwechsel die Browserkonfiguration in `shared/config.js` und das serverseitige Ziel in `gude_notify.enqueue` anpassen.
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

## Benachrichtigungen ab 1.2.0

Unter **Konto → Benachrichtigungen** wählt jede Person Regeln und Uhrzeiten für ihr Konto. Die Glocke auf der Startseite zeigt aktuell fällige Hinweise. Die Glocke im Wochenplan öffnet dieselben Einstellungen. Jede Regel startet ausgeschaltet. Die Uhrzeiten gelten für Europe/Berlin.

**Push aktivieren** gilt nur für die aktuelle Browsersitzung auf diesem Gerät. Die Berechtigungsabfrage folgt erst auf diesen Klick. **Test senden** fordert einen einzelnen Test an. Das ist auch möglich, wenn alle Regeln aus sind. Nach dem Abmelden ist eine neue Gerätefreigabe nötig. **Push ausschalten** lässt die Auswahl für die offene App bestehen. **Alle Erinnerungen ausschalten** deaktiviert die Regeln im ganzen Konto.

| Auswahl | Vorgabe | Bedingung |
| --- | --- | --- |
| Reis, Kichererbsen | 20:30 | Getrennte Schalter für morgen. Textsuche in Gerichten und Zutaten. Hinweis auf 12 Stunden bei Kichererbsen, bekannte Konserven werden übersprungen. |
| Vorbereitung | 20:30 | Hinweise auf den Vorabend oder Auftauen in den Rezeptschritten |
| Essensplan | 18:30 | Morgen fehlt ein Planeintrag |
| Englisch, Kroatisch | 21:15 | Je Sprache noch keine Karte bewertet und Tagesrunde unvollständig |
| WWM | 20:00 | Heute ist eine Frage verfügbar und noch keine Antwort gespeichert |
| Training | 08:00 | Heute ein privater oder gemeinsamer Kalendereintrag |
| Einkäufe | 17:30 | Offene Artikel in eigenen oder freigegebenen Listen |

Maßgeblich ist der synchronisierte Stand. Offline noch ausstehende Änderungen sind beim Prüfen unbekannt. Die Hinweise im Wochenplan verwenden keine Notizen. Push kann auf dem Sperrbildschirm sichtbar sein. Die verschlüsselte Nachricht enthält nur Version, zufällige Gerätekennung, Regelcodes und Ablaufzeit. Der Browser-Pushdienst erhält die Abo-Adresse. Die Texte und erlaubten Ziele liegen im Service Worker. Die Zustellung hängt auch vom Browser und vom Gerät ab.

### Betrieb und Erweiterung

- Die nummerierten Migrationen 79 bis 84 sind im bestehenden Projekt eingerichtet. Für eine neue Umgebung zuerst die App-Tabellen samt WWM, Auth und Vault bereitstellen. 79 bis 81 einspielen, das Ziel in 81 auf das eigene Projekt setzen. Die Funktion `_push/gude-reminders/index.ts` als `gude-reminders` mit eigener Einmal-Ticket-Prüfung (`verify_jwt=false`) deployen. 82 einmal ausführen und die erfolgreiche Initialisierung in `gude_notify.config` prüfen. Danach 83 und 84 einspielen. Der private VAPID-Schlüssel liegt in Vault. Keine Dienstschlüssel im Browser oder Repository ablegen.
- `gude-notifications` prüft minütlich mit fünf Minuten Zeitfenster. Gleiche Fälligkeiten werden je Gerät gebündelt. Ein Auftrag pro Gerät, Regel und Kalendertag, höchstens drei Versuche bei temporären Fehlern. Der Server prüft Sitzung, Berechtigung und Bedingung vor dem Versand erneut. Abgelaufene Abos werden entfernt. Die tägliche Bereinigung entfernt Aufträge und Einmal-Tickets nach drei Tagen sowie verwaiste Geräte. Der Job kann über Supabase Cron pausiert werden. Beim Pausieren sind manuelle Tests weiter möglich.
- Neue Regeln per Migration in `gude_notify.rules` registrieren und `gude_notify.needed` um die zugriffsbeschränkte Bedingung ergänzen. In `shared/push-core-v1.js` feste Texte und App-Pfad ergänzen, in `shared/notifications-v1.js` die Gruppe zuordnen. Service-Worker-Cache hochzählen und geänderte Assets versionieren. Eine neue Regel ist ohne explizite Auswahl aus.
- Tests mit Node 24 über `node --test tests/*.test.cjs`. Für SQL-Testfälle mit Beispieldaten erzeugt `node tests/notifications-db.cjs` ein zusammenhängendes SQL-Skript für eine Testsitzung. Ein echter Empfangstest erfordert die Zustimmung auf dem Zielgerät.
