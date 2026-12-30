# Familienplaner

Wochenplaner mit Jahresforecast für die Familie (Chemnitz, Sachsen). Konzept und Entscheidungen: [KONZEPT.md](KONZEPT.md) · Teststrategie (ISO/IEC 25010): [TESTSTRATEGIE.md](TESTSTRATEGIE.md).

```
app/      Android-App (Preact + TypeScript + Capacitor)
worker/   Sync-Backend (Cloudflare Worker + D1)
scripts/  Hilfsskripte (Ferien-Offlinestand aktualisieren)
```

## 1. Backend bei Cloudflare einrichten (einmalig, ca. 5 Minuten)
Voraussetzung: Cloudflare-Konto (kostenloser Plan reicht), Node.js 22.

```bash
cd worker
npm install
npx wrangler login
npx wrangler d1 create familienplaner --location weur   # gibt eine database_id aus → in wrangler.toml eintragen
npx wrangler d1 execute familienplaner --remote --file=schema.sql
npx wrangler secret put FAMILY_CODE            # gemeinsames Passwort für Sebastian und Betty
npx wrangler deploy                            # gibt die Adresse https://familienplaner-sync.<konto>.workers.dev aus
```

**Optional – Termineinladungen per E-Mail** (beim Anlegen/Bearbeiten eines Termins kann eine E-Mail-Adresse eingetragen werden; der Server sendet dann eine Einladung mit `.ics`-Kalenderdatei, `METHOD:REQUEST`):
```bash
# 1) Cloudflare-Dashboard: Email Routing für die Absender-Domain aktivieren und eine Custom Address
#    anlegen + verifizieren (z. B. familienplaner@deine-domain.de) – das send_email-Binding
#    ([[send_email]] in worker/wrangler.toml) ist bereits konfiguriert
# 2) Absender als Secret:  npx wrangler secret put INVITE_FROM   # dieselbe verifizierte Adresse
npx wrangler deploy
```

**Fehlersuche Termineinladung** (App meldet z. B. „Einladung nicht gesendet“ mit HTTP-Code/Fehlercode):
* Worker wirklich neu deployt? `cd worker && npx wrangler deploy` – sonst antwortet `/api/invite` mit 404.
* Secret gesetzt? `npx wrangler secret list` muss `INVITE_FROM` zeigen; sonst 503 mit genauer Angabe, was fehlt.
* Im Dashboard: Email Routing der Absender-Domain aktiv, Custom Address verifiziert, DKIM eingerichtet.
* **Gratis-Tarif:** Ohne vollständiges Email-Sending-Onboarding der Domain darf nur an *verifizierte Destination Addresses* gesendet werden – eine externe Adresse wie …@gmail.com wird dann mit `E_RECIPIENT_PLAN_RESTRICTED` abgelehnt (Empfänger im Dashboard als Destination Address hinzufügen oder Domain onboarden).
* Live-Fehlercode im Worker-Log: `npx wrangler tail` während des Testversands.

## 2. APK bauen und installieren
Der Build läuft in GitHub Actions (`.github/workflows/android.yml`) – lokal ist kein Android Studio nötig.
* Jeder Push baut die APK → *Actions* → Lauf öffnen → Artefakt **familienplaner-apk**.
* Mit einem Tag (`git tag v0.1.0 && git push --tags`) liegt die APK unter *Releases*, direkt vom Handy ladbar.
* Auf dem Handy: APK öffnen und „Unbekannte Apps installieren“ für den Browser/Dateimanager erlauben.
* Die APK ist mit einem festen Schlüssel signiert (`app/android/app/familienplaner.keystore`), spätere Versionen installieren sich daher als Update, ohne Datenverlust.

Beim ersten Start: *Mehr* → „Dieses Handy gehört“ wählen → Familiencode eintragen (die Server-Adresse ist in `app/src/store.ts` als `DEFAULT_SERVER` voreingestellt) → *Speichern & verbinden*.
Danach Urlaubstage je Person im Kalender-Reiter *Urlaubsplanung* eintragen.
Beim Anlegen eines **Termins** kann optional eine **E-Mail-Adresse** eingetragen werden – der Server schickt dann eine Termineinladung (Mail mit `.ics`-Anhang; der Empfänger kann im Kalender zusagen/ablehnen). Ohne eingerichtetes Email Sending erscheint der Versand-Hinweis mit Fehlermeldung.

**Widget:** Homescreen lange drücken → Widgets → „Familienplaner Heute“ (Nothing-Stil, nur Grafik: drei rollierende Tage + Einkauf als Kreise; Hintergrund transparent/Glas/dunkel/hell unter *Mehr → Einstellungen → Darstellung & Widget*) oder „Familienplaner Heute (Standard)“ (Tagesplan-Kachel: große Tageszahl mit Wochentag und KW, Zähler für Einkauf/Aufgaben/Notizen und „+“ für einen neuen Eintrag; ab drei Zeilen Höhe ein Wochenstreifen mit Betreuungs-Ampel als Ring; darunter eine **scrollbare** Liste der nächsten sieben Tage – je Zeile Farbbalken der Person, Uhrzeit oder Symbol, Titel und Zusatz. Antippen springt direkt dorthin: Zeile → Tag bzw. Aufgaben/Mahlzeiten/Geburtstage, Ring → Tag, Zähler → Einkauf/Aufgaben/Notizen).

**Notizen:** *Mehr → Notizen* sammelt Ideen ohne Termin (z. B. Geschenke) in eigenen Kategorien. Beide Eltern sehen sie, der Lese-Zugang nicht. Kategorien mit Haken „Nur für mich“ (Schloss) erscheinen nur auf dem eigenen Handy – das ist Ausblenden, kein Passwortschutz, und setzt auf allen Handys die neue App-Version voraus. Änderungen lösen keine Hinweise aus.

**Android Auto:** Die App meldet sich bei Android Auto als **Medien-App** („Familienplaner“). Nur so listet Android Auto eine per Sideload installierte APK im Launcher – Template-Apps (CarAppService) erscheinen im echten Auto ausschließlich bei Verteilung über Google Play, und `CAR_LAUNCHER` gilt bei Android Auto nur für Spiele. Einrichtung (einmalig, am Handy):
1. **Android-Auto-App** → Einstellungen → ganz unten *Version* 10× antippen → Entwicklermodus bestätigen → ⋮-Menü → **Entwickleroptionen** → **„Unbekannte Quellen“** aktivieren.
2. Android Auto → Einstellungen → **„Launcher anpassen“** → Haken bei **Familienplaner** setzen.
3. Einmal die Familienplaner-App öffnen (legt die Daten ab) und das Auto neu verbinden.

Im Auto: *Familienplaner* im Launcher (Medien) → Heute / Morgen / Übermorgen / Weitere Tage / Einkaufsliste / Aufgaben (mit Betreuungs-Ampel, „ungeklärt!“). Startseite als Kacheln wie das Widget; ein Tipp auf einen Eintrag oder die „Tagesübersicht“ zeigt eine große Grafik-Karte (keine Sprachausgabe). Zusätzlich ist ein CarAppService (Template-UI, Kategorie POI) enthalten – sichtbar im Desktop Head Unit (DHU) und bei Play-Verteilung (Internal App Sharing / Test-Track).

**Hinweise vom Partner:** Beim ersten Start die Benachrichtigungen erlauben. In Android ggf. den Akku-Sparmodus für die App lockern, damit der Hintergrund-Abgleich (ca. alle 15 Min.) zuverlässig läuft.

**Lesezugriff (z. B. Ida):** APK auf ihrem Handy installieren, unter *Mehr → Einstellungen → Ich & Zugriff* „Ida“ wählen und unter *Synchronisierung* den **Lese-Code** eintragen.
Der Lese-Code wird beim Server als Secret gesetzt: `npx wrangler secret put READ_CODE`. Mit ihm kann nur gelesen werden, Schreiben lehnt der Server ab.

Der Server (`worker/`) muss nach Änderungen neu deployt werden: `cd worker && npx wrangler deploy`.

**Neues Handy / Backup:** Die App-Daten (Familiencode, Familienplan) landen bewusst nicht im Google-Konto-Backup. Beim direkten Umzug von Handy zu Handy (Android 12+) kommen sie mit; sonst auf dem neuen Gerät Server und Familiencode eintragen – der Plan kommt vom Server. Nur die Einstellungen des Geräts (Aussehen, Erinnerungen) sind dann neu zu wählen.

**Server neu aufgesetzt:** Bekommt der Server unter gleicher Adresse eine neue, leere Datenbank, merken das die Apps beim nächsten Abgleich und laden ihren Bestand von selbst wieder hoch. (Wird dagegen ein *älterer Stand derselben Datenbank* zurückgespielt, erkennt die App das nicht – dann einmal unter *Synchronisierung* die Server-Adresse ändern und wieder zurückstellen; das stößt denselben vollständigen Abgleich an.)

## Entwicklung
```bash
cd app && npm install
npm run dev        # Browser-Entwicklung
npm test           # Kernlogik (Ampel, Brückentage, Urlaubsübersicht, Benachrichtigungen)
npm run build && npx cap sync android

cd ../worker && npm test    # Sync-API gegen echtes SQLite
```
Ferien-Offlinestand erneuern: `node scripts/fetch-holidays.mjs 2027-01-01 2029-12-31`.
