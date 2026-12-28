# Konzept: Externe Kalender-Integrationen (cal.diy-Punkt 2)

Ziel: Schul-, Kita-, Arbeits- und Privatkalender automatisch mit dem Familienplaner
synchronisieren – ohne manuelles ICS-Herunterladen. Inspiriert von cal.diy
(`packages/app-store/{googlecalendar,applecalendar,caldavcalendar,office365calendar,ics-feedcalendar}`).

## Ist-Zustand

- **ICS-Import manuell:** `parseIcs()` in `app/src/core/ics.ts` parst hochgeladene `.ics`-Dateien (z. B. Schulkalender als Datei).
- **ICS-Export:** Termineinladungen per E-Mail mit `.ics`-Anhang (`toIcs()`, `POST /api/invite`).
- Kein automatischer Sync mit externen Kalendern.

## Architektur-Entscheidung

| Ansatz | Vorteil | Nachteil |
|--------|---------|----------|
| **Serverseitig im Worker** (OAuth-Tokens als D1-Einträge pro Familie) | Tokens zentral, Sync läuft auch ohne App-Start, alle Geräte profitieren | Worker muss OAuth-Flow hosten, Tokens in D1 speichern (verschlüsselt) |
| **Client-seitig in der App** (Capacitor-Browser-Plugin für OAuth) | Einfacher, Tokens lokal auf dem Handy | Nur das jeweilige Gerät sync, Token-Handling in der App |

**Empfehlung: Serverseitig im Worker.** Der Worker ist bereits die zentrale Sync-Schnittstelle.
OAuth-Tokens kommen als verschlüsselte Einträge in D1 (oder als Worker-Secrets, wenn nur eine Familie).

## Drei Stufen

### Stufe A: ICS-Feed-Abos (einfach, read-only) ⭐ zuerst
cal.diy-Modul: `ics-feedcalendar` – abonniert eine öffentliche `.ics`-URL und holt regelmäßig Events.

- **Umsetzung:** URLs in den Einstellungen hinterlegen (z. B. `https://schule.de/kalender.ics`).
- Worker-Cron (`scheduled`) fetcht alle Feeds täglich, parst mit `parseIcs()`, speichert als `info`-Einträge mit Quelle (`source: 'ics:<url>`).
- In der App als eigene Ebene im Layer-Menü („Externe Kalender") ein-/ausblendbar.
- **Kein OAuth nötig** – ideal für Schul-/Kita-Kalender.

### Stufe B: Google Calendar (bidirektional) ⭐ als Zweites
cal.diy-Modul: `googlecalendar` – OAuth2-Flow, `CalendarService.ts` kapselt die API.

- **OAuth-Flow:** Worker-Endpunkt `/api/oauth/google` startet Redirect zu Google, Callback speichert `refresh_token` verschlüsselt in D1.
- **Sync:** Worker holt Events via Google Calendar API (`events.list`), mappt auf `Item`-Struktur.
  Rückweg: neue/geänderte Termine im Familienplaner → `events.insert/update` in Google.
- **Konfliktstrategie:** Last-Write-Wins wie beim bestehenden Sync, mit `source`-Feld zur Unterscheidung.
- **Referenz-Code:** `packages/app-store/googlecalendar/lib/CalendarService.ts` und `CalendarAuth.ts` aus cal.diy als Vorlage für die API-Aufrufe (OAuth-Scopes, Token-Refresh).

### Stufe C: CalDAV / Apple Calendar (iCloud)
cal.diy-Module: `caldavcalendar`, `applecalendar`.

- **CalDAV:** Server-URL + Credentials (App-spezifisches Passwort bei iCloud/Google).
  Worker nutzt CalDAV-Client (z. B. `tsdav` als Dependency) für `PROPFIND`/`REPORT`.
- **Apple Calendar:** cal.diy nutzt CalDAV mit `https://caldav.icloud.com/`.
- **Umsetzung:** Credentials verschlüsselt in D1, Sync wie bei Stufe B.

## Datenmodell-Erweiterung

Neues Feld auf `Item`:
```ts
source?: string; // 'google:<calendarId>', 'caldav:<url>', 'ics:<url>' – Ursprung für externe Einträge
```

Externe Einträge sind **read-only in der App** (Bearbeiten im Familienplaner löscht/ändert sie nicht im Original-Kalender, außer bei bidirektionalem Sync in Stufe B/C mit `source`-Matching).

## UI

- **Einstellungen → „Kalender importieren"** (bestehender Menüpunkt) erweitern um:
  - Liste der verbundenen Kalender mit Sync-Status (zuletzt aktualisiert, Fehler)
  - „Google Calendar verbinden" (OAuth-Button)
  - „ICS-Feed hinzufügen" (URL-Eingabe)
  - „CalDAV-Server hinzufügen" (URL + Zugangsdaten)
- **Layer-Menü:** neue Ebene „Externe Kalender" zum Ein-/Ausblenden.

## Sicherheit

- OAuth-Tokens und CalDAV-Credentials **verschlüsselt** in D1 (z. B. AES-GCM mit Worker-Secret als Key).
- `READ_CODE`-Nutzer (Ida) sehen externe Kalender nicht (nur Vollzugriff synchronisiert sie).
- Rate-Limiting für externe API-Aufrufe (Google: 429-Handling mit Backoff).

## Umsetzungsreihenfolge

1. **Stufe A** (ICS-Feeds) – kein OAuth, sofort nutzbar für Schule/Kita, ca. 1–2 Tage Aufwand.
2. **Stufe B** (Google Calendar) – OAuth-Flow + bidirektionaler Sync, ca. 3–5 Tage.
3. **Stufe C** (CalDAV/iCloud) – wenn Bedarf besteht, ca. 2–3 Tage.

## Referenz: cal.diy-Code

- `packages/app-store/ics-feedcalendar/lib/` – ICS-Feed-Fetching
- `packages/app-store/googlecalendar/lib/CalendarService.ts` – Google API Wrapper
- `packages/app-store/googlecalendar/lib/CalendarAuth.ts` – OAuth-Token-Management
- `packages/app-store/caldavcalendar/lib/` – CalDAV-Client
- `packages/features/calendars/lib/CalendarManager.ts` – Multi-Kalender-Aggregation
