# Familienplaner – Konzept

Wochenplaner mit Jahresforecast für Sebastian, Betty, Ida (Schulkind) und Irma (Kindergarten) in Chemnitz, Sachsen.
Zwei arbeitende Eltern (Vollzeit 40 h), die sich täglich abstimmen. Die App öffnet immer mit **Fokus auf den heutigen Tag** (Woche, Verlauf, Jahr und Urlaub starten im laufenden Jahr); das Folgejahr planst du mit „›“.

## Kernlogik: Wer ist da, wer wird betreut?
Pro Tag gilt: Eltern haben einen Anwesenheitsstatus, Kinder haben ggf. Betreuungsbedarf. Die **Ampel** vergleicht beides.

| Ampel | Bedeutung |
|---|---|
| 🟢 | Betreuung gesichert (ein Elternteil im Urlaub und vor Ort, oder Betreuung durch Dritte) |
| 🟡 | nur per Homeoffice möglich – muss abgestimmt werden |
| 🔴 | Betreuung ungeklärt |

**Anwesenheit der Eltern:** Büro (Standard an Arbeitstagen) · Homeoffice · Urlaub (zu Hause oder „verreist“) · Dienstreise.
Büro, Dienstreise und verreister Urlaub zählen als nicht verfügbar; Homeoffice als eingeschränkt; Urlaub zu Hause als verfügbar.
Feste Homeoffice-Tage gibt es nicht – Homeoffice wird je Tag eingetragen.

**Betreuungsbedarf der Kinder:** Schulferien und unterrichtsfreie Tage (Ida, automatisch), Schließtage Kita/Schule (gleichartig,
manuell), krank. Wochenenden und Feiertage erzeugen keinen Bedarf. Ist ein Kind im Familienurlaub mit eingetragen, entfällt der Bedarf.

## Terminarten
| Art | Beispiele | Wirkung |
|---|---|---|
| Anwesenheit | Urlaub, Dienstreise, Homeoffice | steuert die Ampel; kein Genehmigungsstatus |
| Betreuungsbedarf | Schließtag Kita (Irma), Schließtag Schule (Ida), krank | fließt in die Ampel |
| Betreuung durch Dritte | Oma, Freunde | löst rote Tage |
| Einmaltermin | Kinderarzt, Klassenarbeit, Elternabend | Uhrzeit, Betroffene, **„Wer kümmert sich?“** (offen = Warnung), optional mehrtägig oder wiederkehrend, **Übernahme anfragen** |
| Event | Festival, Konzert, Veranstaltung | zuhause oder auswärts, auch mehrtägig, optional mit Uhrzeit (Start/bis – an jedem Tag des Zeitraums); keine Logik |
| Aufgabe | Geschenk besorgen, Kita-Beitrag | Fälligkeit, Zuständiger, erledigt; **wiederkehrend** (wöchentlich … jährlich: Abhaken rückt die Fälligkeit weiter), Übernahme anfragen |
Aufgaben lassen sich **überall per Haken abhaken**, wo sie angezeigt werden (Start, Tagesansicht, Aufgabenliste); im Bearbeiten-Dialog ist „erledigt“ ein **Button** (setzt sofort + schließt den Dialog), die Aktionsleiste liegt im Sheet-Footer und überlagert den Kalender-Picker nicht mehr. Erledigte Aufgaben werden auf **Start nicht mehr angezeigt** (nur im Aufgabenarchiv; auch das aus Start geöffnete Tagesblatt blendet sie aus).

| Frist (Aufgabe mit Vorlauf) | Personalausweis, Reisepass, Führerschein, TÜV, Vertrag kündigen, Garantie | Fälligkeit = Ablauf-/Stichtag, Vorlauf 2 Wochen … 1 Jahr: bis dahin „vorgemerkt“ (zählt nicht als offen), ab Vorlauf auf Startseite, in „Fristen – jetzt kümmern“ und als Benachrichtigung; Schnellwahl „+6 J.“/„+10 J.“ nach dem Erneuern |
| Geburtstag | Oma Helga | jährlich |
| Mahlzeit | Nudeln, Pizza … | eigener Tab unten, fortlaufende Liste je Tag (nicht im Kalender); am Tag nicht bestätigt → **Pool** (zeitlich absteigend, neueste zuerst, nach Tagesablauf automatisch); tauschbar Tag ↔ Tag und Tag ↔ Pool |

## Automatische Daten (keine Stammdatenpflege)
* **Feiertage + Schulferien Sachsen** von [OpenHolidays API](https://www.openholidaysapi.org/) (`DE-SN`), serverseitig täglich aktualisiert und gecacht;
  bundled Offline-Stand in `app/src/data/holidays.json` (deckt aktuell bis 2029 ab; Neuaufbau: `node scripts/fetch-holidays.mjs 2027-01-01 2031-12-31`, siehe README).
  Quelle + Stand stehen in der App.
  Enthält auch unterrichtsfreie Tage (z. B. 7.5.2027).
* **Brückentage** werden berechnet: Zwischen zwei freien Blöcken (Wochenende/Feiertag) liegen 1–4 Arbeitstage und mindestens ein Block
  enthält einen Feiertag. Anzeige „x Urlaubstage → y Tage frei“, Hinweis wenn Ida ohnehin schulfrei hat, Eintragen mit einem Tap.

## Menüführung (jede Funktion hat genau einen Platz)
* **Untere Leiste = Alltag:** **Kalender** · **Mahlzeiten** · **Start** (rund, Mitte; lang drücken = neuer Eintrag) · **Einkauf** · **Mehr** (auf Tablets als Seitenleiste).
* **Start** ist kompakt und visuell: **Status-Chips** (Achtung / Übernahme-Anfragen / **Neu** – kompakt in einer Zeile: Symbol + Zahl + Label nebeneinander, Klick = Pop-up mit den Details: neueste Einträge der letzten 7 Tage, **eigene und vom Partner** („Neu von mir“/„Neu von <Partner>“ bzw. „Neu“ bei gemischt, Autor steht bei jedem Eintrag), Klick auf einen Eintrag öffnet den Tag) · **Heute + Morgen** als Karten (gleiche Inhaltskategorien: Wer-Zeile nur Name + Status-Symbol, Label als Tooltip; dann Linien inkl. Mahlzeit) · **Wochenkarte „Rest der Woche“** (immer, vor dem Streifen): ab übermorgen bis Sonntag (Fr/Sa/So: bis Ende der nächsten Woche), **je Tag ein Kopf mit Aufzählung** – Feiertage, Ferien, Anwesenheit (Homeoffice/Dienstreise/Urlaub), Betreuung (Bedarf rot, wenn ungeklärt; Dritte), Termine mit Personen/Zuständigem („wer kümmert sich?“ rot), Events, Aufgaben (abhakbar), Geburtstage, Warnungen. **Mehrtägige Zustände** (Urlaub, Dienstreise, Ferien, Betreuung) stehen **einmal** am ersten Tag mit „bis …“ bzw. „noch bis …“; mehrtägige **Termine/Events an jedem Tag** mit „Tag x/y“ und Uhrzeit. Eintrag antippen = bearbeiten. Logik: `core/agenda.ts` (auch fürs Text-Widget) · **Demnächst** als 7-Tage-Streifen (Zahl je Tag, Tag antippen = Tagesdetails). Brückentage-Tipps nur im **Verlauf**. Zweispaltig auf breiten Bildschirmen.
* **Mehr** enthält nur, was nicht unten steht: *Planen* – Geburtstage · *Organisieren* – **Aufgaben** (Fristen, wiederkehrend, Übernahme), Checklisten, Infomappe.
* **Einstellungen** über das **Zahnrad in der Kopfzeile** (von überall): Ich & Zugriff · Synchronisierung · Hinweise · Darstellung & Widget · Feiertage & Ferien · Kalender importieren · Über diese App (Version, Build, Commit).
  „synchron“/„offline“ in der Kopfzeile antippen öffnet direkt den Abschnitt Synchronisierung.
* Die Kalenderansichten sind in **einer Gruppe** gebündelt (umschaltbar oben, mit gemeinsamem Personenfilter): **Woche · Jahr · Verlauf · Urlaubsplanung** (einzelne Tage über das Tagesblatt, z. B. Klick auf einen Tag im Start-Streifen). In der Urlaubsplanung entfällt der Ebenen-Schalter.

## Schnell finden und bewegen
* **Suche & Sprung** (Lupe in der Kopfzeile): Volltext über Termine, Aufgaben, Geburtstage, Urlaub, Betreuung und Einkauf (Titel, Notiz, Ort, Kontakt, Personen); ein Datum wie „14.7.“ springt direkt zum Tag;
  ohne Eingabe stehen „Gehe zu“-Ziele bereit (Heute, Verlauf, Jahr, Urlaubsplanung, Einkauf, Mahlzeiten, Aufgaben, Einstellungen).
* **Zahlen an den Tabs:** Einkauf (offene Artikel), Mahlzeiten (Einträge im Pool), Mehr (überfällige Aufgaben, rot), Kalender (roter Punkt bei ungeklärter Betreuung heute/morgen).
* **Zurück mit Verlauf:** „Zurück“ (Pfeil, Android-Taste, Wischen vom linken Rand) führt dorthin, wo du herkamst; aktiven Tab nochmal tippen = nach oben. Jede Ansicht **merkt sich ihre Scrollposition**.
* **Herunterziehen** am Seitenanfang gleicht sofort ab.
* **Neuer Eintrag = Start-Knopf lang drücken:** die Auswahl (Urlaub/Dienstreise/Homeoffice, Betreuungsbedarf, Termin, Event, Aufgabe, Einkauf) – in jedem Bereich gleich. **Geburtstage, Checklisten und Infomappen-Karten** legst du direkt unter **Mehr** an (je Bereich ein eigener Anlage-Button). Die Tagesdetails behalten ihre Symbolreihe (mit Datum vorbelegt).
* **Datum/Zeitraum wählen** immer direkt in einem Monatskalender (mit Feiertagen, Ferien, Ampel): 1. Tippen = Start, 2. Tippen = Ende, ein Tag = zweimal denselben Tag; Aufgaben und wiederkehrende Termine: ein Tippen. Nur das Geburtsdatum bleibt ein Eingabefeld (Jahr). Freie Datumseingaben (TT.MM.JJJJ) segmentieren laufende Ziffern automatisch: 2 Ziffern Tag, 2 Monat, 4 Jahr („23112026“ → „23.11.2026“), mit Plausibilität (Monat nie >12, Tag nie >31 – 4 wird zu 04; ungültige Daten wie 31.02. rot markiert). Bei Neuanlage ohne Tagesbezug sind die Datumsfelder leer – Speichern erst mit gültigem Datum.
* **Betreuung ignorieren:** offene Betreuungsphasen lassen sich bewusst ignorieren (Achtung-Pop-up, Urlaubsplanung „Betreuung noch offen“, Tagesblatt) – die ganze zusammenhängende Phase für das betroffene Kind bekommt keine Ampel und keinen Hinweis mehr. Gespeichert als Betreuungs-Eintrag mit `ignore`; zurücknehmen per „wieder prüfen“ (Tagesblatt, Urlaubsplanung → „Bewusst ignoriert“).
* **Mehrere Zuständige:** „Wer kümmert sich?“ (Termin) bzw. „Zuständig“ (Aufgabe) erlaubt Mehrfachauswahl (z. B. beide Eltern); „nicht vor Ort“-Warnung nur, wenn keiner der Zuständigen da ist. Datenmodell: `owners[]`, `owner` = erster (ältere App-Versionen).
* **Kopieren:** im Bearbeiten-Sheet „Kopie anlegen“ (Termin, Aufgabe, Event, Betreuung, Anwesenheit) – öffnet einen neuen Eintrag mit allen Angaben; bei Termin/Aufgabe zusätzlich „Kopie für <Partner> (mit Übernahme-Anfrage)“: niemand zuständig, Anfrage geht mit „Speichern“ raus. Ungespeicherte Änderungen am Original werden vorher gesichert.
* **Betreuung durch Dritte** ist keine eigene Auswahl mehr: im Betreuungsbedarf optional „Wer betreut?“ (legt die Betreuung für denselben Zeitraum mit an); für Ferien-Lücken im Jahresplaner (Modus „Betreuung durch Dritte“).
* **Beim Eintragen** zeigt „Zu der Zeit außerdem“ Kreise je Tag wie im Widget und was im Zeitraum sonst ansteht. Nach dem Speichern/Löschen erscheint die Bestätigungs-Snackbar mit Rückgängig für 7 s (Auto-Dismiss) — zusätzlich per Tippen, X oder seitlichem Wischen schließbar.
* **Eingaben überstehen den App-Wechsel:** offener Dialog, Entwurf, Auswahl im Jahresplaner u. Ä. werden gesichert, falls Android die App im Hintergrund beendet (max. 2 Std.).
* **Widget-Direktsprung:** Tag-Kreis → dieser Tag, Einkauf-Kreis → Einkaufsliste, Aufgaben-Kreis → Aufgaben.
* **Schnellaktionen am App-Symbol** (lang drücken): Einkauf eintragen, Neuer Termin, Neue Aufgabe, Heute. Technisch Direktlinks `de.familie.planer://shop | tasks | today | day/<Datum> | new/event | new/task | new/shop`.

## Ansichten
Die Startseite zeigt Status-Chips mit Zählern (Pop-up bei Klick), die Karten „Heute“ und „Morgen“ (inkl. Mahlzeit des Tages, Klick = Mahlzeiten-Tab), die Wochenkarte „Rest der Woche“ (je Tag eine Aufzählung, Mehrtägiges einmal mit „bis …“) und den 7-Tage-Streifen „Demnächst“. Heute/Morgen zeigen zusätzlich Events, Betreuung durch Dritte und Warnungen (z. B. Termin, obwohl der Zuständige verreist ist).
* **Woche**: Wochenmatrix (Eltern-Status, Betreuungsbedarf der Kinder und Ampel für alle 7 Tage auf einen Blick) plus kompakte Agenda nur
  für Tage mit Inhalt. Zelle antippen → Status ändern für den Tag, bis Freitag oder die ganze Woche, auch für beide Eltern. Wischen wechselt die Woche.
* **Tag**: Tagesstreifen mit Ampel und Terminzahl, darunter alle Details des gewählten Tages.
* **Verlauf** (für die Jahresplanung): feste Zeilenhöhe, Kalenderwochen abwechselnd getönt, Feiertagsnamen quer über die Zeile, keine Geburtstage. **Fortlaufende Endlosliste ohne Wochenumbruch**, die vier Personen nebeneinander – wahlweise *Tage als Zeilen* (Personen als Spalten, kopfzeile bleibt stehen)
  oder *Tage als Spalten* (Personen als Zeilen, horizontal scrollbar, Namen bleiben stehen). Pro Zelle: bei Eltern nur **Urlaub** (keine sonstige Anwesenheit), Betreuungsbedarf der Kinder, Termine/Events; **keine Aufgaben**. Datumsspalte mit
  Feiertag, Ferien, KW, Ampel (bleibt), Infos und Events. Lädt beim Weiterscrollen automatisch weitere Tage nach; „Heute“ und Datumssprung. Auf dem Handy kompakt
  (Symbole und Zähler), auf dem Tablet mit Text. Oben als Karte: **Brückentage-Tipps** (mit „Planen“ direkt in den Jahresplaner) – nur hier, nicht auf der Startseite.
* **Jahr** (Jahresplaner): Kalender des ganzen Jahres mit Zeitraum-Auswahl wie bei Reisebuchungen. Ersten Tag antippen, letzten Tag antippen → Band mit Start-/Endkreis,
  unten wählen (wer, was) und eintragen. Anzeige: Ferien, Feiertage, Brückentage, Urlaub als durchgehende Streifen je Person, Betreuungs-Ampel. **Dienstreisen werden im Jahresplaner nicht angezeigt und sind dort nicht mehr anlegbar** (Anlage über Langdruck/Woche; die Ampel rechnet sie weiterhin als abwesend).
  Bestehenden Urlaub antippen → ändern oder löschen. Langes Drücken → Tagesdetails. Schnellwahl für Schulferien und Brückentage; offene Betreuungszeiträume lassen sich
  direkt markieren. Zeigt vorab die Wirkung aufs Urlaubskonto („Rest 13 → 8“); jede Änderung ist per **Rückgängig** umkehrbar. Auch für Homeoffice,
  Büro (zurücksetzen), Schließtage und Betreuung durch Dritte; wahlweise „Einzelne Tage“ statt Zeitraum.
* **Urlaubsplanung** (Reiter im Kalender, früher eigene Seite unter Mehr): je Elternteil Urlaubskonto (genommen / geplant / **noch frei**), Jahresband, Zeiträume von–bis mit Urlaubstagen (bearbeiten/löschen),
  Betreuungslücken mit „planen“, Brückentage mit Ein-Tap-Eintragen. **Dienstreisen werden hier generell nicht angezeigt** (die Ampel wertet sie aber weiterhin als abwesend).
* **Einkauf**: fließende Liste für beide Handys – eintragen (mehrere mit Komma), antippen = quittiert, Vorschläge aus der Historie, Erledigte-Bereich. **Mehrere Listen** über Registerkarten oben: „Allgemeines“ (Artikel ohne Zuordnung) plus eigene Listen (z. B. Drogerie) – anlegen per „+“, umbenennen/löschen per Stift (mit Rückgängig); neue Artikel landen in der aktiven Liste, Duplikat-Prüfung und Erledigte-Bereich gelten pro Liste, Vorschläge kommen aus der Historie aller Listen; Artikel lassen sich per Verschieben-Knopf am Eintrag in eine andere Liste verschieben (Knopf → Zielliste oben antippen, mit Rückgängig). **Mengen:** „2 Milch“, „Milch x2“, „500 g Mehl“, „2 Dosen Tomaten“ → Menge wird herausgelöst und fett vorangestellt; steht der Artikel schon offen drauf, wird nur die Menge aktualisiert. **Nach Gängen sortiert** (Standard, umschaltbar auf „Neueste zuerst“): Obst & Gemüse, Brot, Kühlregal, Fleisch & Fisch, Tiefkühl, Vorrat, Süßes, Getränke, Baby & Kind, Drogerie, Haushalt, Sonstiges – automatisch aus dem Namen (Wortende zählt: „Orangensaft“ → Getränke), beim Bearbeiten per Auswahl änderbar und für denselben Artikel künftig gemerkt (`core/shop.ts`). **Text ändern:** Stift am Eintrag oder lange drücken → Eingabefeld in der Zeile (Enter/Fokusverlust speichert, Esc bricht ab); gilt genauso für Punkte von Checklisten und Vorlagen (bei Vorlagen reicht Antippen).
* **Mahlzeiten** (eigener Tab unten): oben **einklappbare Übersicht** (heute + 6 Tage, per +7/−7 erweiterbar; „Geplant“-Liste darin aufgegangen – geplant mit Titel / „nicht geplant“; Tag antippen = Eintrag bearbeiten bzw. Tag im Formular vorbelegen). Darunter je Tag eine Mahlzeit eintragen (heute/morgen/übermorgen oder Datum) oder **direkt in den Pool** (Eingabefeld direkt im Pool-Block, Text + Enter genügt – keine Extra-Knöpfe mehr im Formular/Sheet). Aus dem Pool auf einen Tag: „Heute“-Knopf auf dem Eintrag oder Eintrag antippen → Tag-Feld vorbefüllt mit dem **nächsten freien Tag nach heute** (heute zählt nicht). Am Tag antippen = **als gegessen bestätigt** (bleibt als erledigt, einklappbar); nicht bestätigt → nach Tagesablauf automatisch in den **Pool** (neueste zuerst). **Tauschen**: Mahlzeit antippen → „Tauschen mit …“ (geht auch im Pool-Sheet), dann Ziel antippen – Tageszeile in der Übersicht, Pool-Eintrag oder Erledigt (Quelle erneut antippen = abbrechen); Tag↔Tag tauschen die Tage, Tag↔Pool die Plätze. Belegter Tag beim Neueintragen: bisherige Mahlzeit → Pool (ohne roten Hinweis). **Zutaten → Einkaufsliste:** im Mahlzeit-Sheet Zutaten eintragen (eine pro Zeile oder mit Komma, Mengen wie „500 g Hack“); gleiche Gerichte übernehmen die Zutaten vom letzten Mal. „Zutaten auf …“ im Sheet, Einkaufswagen an der Tageszeile oder „Zutaten einkaufen (n)“ für alle geplanten Mahlzeiten der Übersicht – Ziel-Einkaufsliste wählbar, Rückmeldung „n neu · m standen schon drauf“. **Alle Zeilen einzeilig** (lange Titel mit … gekürzt); Pool-Einträge ohne „war“-Datum.
* **Aufgaben & Geburtstage**, **Einstellungen**.
* **Checklisten**: Vorlagen (z. B. Packliste Urlaub, Festival, Ausflug – Beispiele per Knopf) und aktive Listen; „Starten“ kopiert eine Vorlage, beide Handys haken gemeinsam ab (jeder Punkt ist ein eigener Eintrag), Haken zurücksetzen, aktive Liste als Vorlage speichern.
* **Infomappe**: Karten nach Kategorien (Kontakte, Gesundheit, Kita & Schule, Dokumente & Verträge, Sonstiges) mit Inhalt, Telefon (tippen wählt), Adresse (öffnet Karten), Link; „nur Eltern“ blendet eine Karte im Lesezugriff aus (auf dem Server liegt sie trotzdem). Neue Karten direkt in der Infomappe (Button oben).
* **Startseite** zusätzlich: **Übernahme-Anfragen** (Zusagen/Ablehnen; Rückmeldungen auf eigene Anfragen 7 Tage, „gesehen“ nur lokal) und **Brückentage-Tipps** (die drei lohnendsten kommenden Brücken mit „Planen“; Oktober–Dezember zusätzlich die Bilanz des Folgejahres).

## Der Kalender als zentrale Anlaufstelle
Neben Anwesenheit und Betreuung zeigen alle Kalenderansichten auch **Geburtstage, Aufgaben-Fälligkeiten und Termine**:
* **Jahr**: Marker oben links im Tag – pinker Punkt = Geburtstag, gelbes Quadrat = Aufgabe fällig (rot = überfällig), blauer Punkt = Termin/Info.
* **Woche**: eigene Zeile „Termine“ (Torte, Aufgabe, Terminzahl) unter den Personen; Agenda darunter wie bisher. **Tag**: Zähler im Tagesstreifen.
* **Verlauf**: Termine und Aufgaben in der Spalte der zuständigen Person; was niemandem gehört (Geburtstage, Infos, Familien-Termine, Aufgaben ohne Zuständigen) in der Datumsspalte.
* **Start**: „Demnächst“ als 7-Tage-Streifen mit Zahl je Tag (Klick = Tagesdetails); Wochenkarte „Rest der Woche“ davor (siehe oben); überfällige Aufgaben als rote Plakette am Streifen. Erledigte Aufgaben erscheinen **nicht auf Start** (nur im Aufgabenarchiv).
* **Ebenen-Schalter** (Knopf neben dem Personenfilter): Geburtstage, Aufgaben und Termine einzeln ein-/ausblenden, damit der Kalender übersichtlich bleibt.

## Tablets (responsiv)
Ab ca. 640 px Breite werden Fenster zentrierte Dialoge statt Bottom-Sheets; ab ca. 900 px gibt es eine **Seitenleiste** statt der unteren Tab-Leiste und Mehrspalten-Layouts:
Startseite (Heute | Kacheln), Woche (Matrix | Agenda), Jahr (3–4 Monate nebeneinander), Urlaub (beide Eltern nebeneinander), Verlauf mit Klartext in allen Zellen.

## Lesezugriff (z. B. Ida)
Zwei Codes: der **Familiencode** (Sebastian, Betty: lesen und bearbeiten) und ein **Lese-Code** (nur lesen). Der Server erzwingt das (`READ_CODE`; Schreiben → 403). Die App erkennt die Rolle
beim Abgleich, blendet alle Bearbeiten-Funktionen aus (Kopfzeile „nur Lesen“) und sperrt Schreibzugriffe lokal. Das Handy wird als „Ida“ eingerichtet (Farbe, kein Partner-Hinweis).

## Bedienung und Darstellung
* **Icons** (Lucide) statt Emojis, einheitliche Farben je Person; **Dunkelmodus** per Schalter oder wie das Handy; die **Kopfzeile trägt die Farbe der Person**, der das Handy gehört.
* **Personenfilter** („Alle · Sebastian · Betty · Ida · Irma“) für Wochenplan, Jahresplaner und Aufgaben.
* **Wochenplan** wahlweise als Matrix („Woche“) oder als Tagesstreifen mit Tagesdetails („Tag“).
* **Bottom-Sheets** mit Griff: nach unten wischen schließt; die Android-Zurück-Taste schließt das oberste Fenster, sonst Startseite, dort App beenden.
* **Rückgängig** nach Mehrfach-Eingaben, **Vibrationsfeedback** beim Abhaken, weiche Übergänge, Hinweise bei leeren Listen.

## Homescreen-Widget „Heute“ (Nothing-Stil, nur Grafik)
Natives Android-Widget (4×1, anpassbar), gezeichnet in der Optik von Nothing OS (Punktmatrix-Schrift Doto, SIL OFL): **drei rollierende Tage** (Heute, +1, +2) und die **Einkaufsliste**
als Kreise mit Zahlen. *Leerer Ring* = nichts los · *gefüllter Kreis* = es stehen Einträge an (Zahl = Anzahl: Termine, Aufgaben, Geburtstage, Infos, Betreuungsbedarf, Urlaub/Dienstreise) ·
*roter Kreis* = Betreuung ungeklärt (beim Aufgaben-Kreis: heute fällig oder überfällig) · *Kreis mit rotem Rand* = Betreuung nur per Homeoffice. **Hintergrund wählbar:** Transparent, Glas, Dunkel, Hell (Einstellungen → Darstellung & Widget).
Tippen öffnet die App. Die App legt die Daten für die nächsten 14 Tage ab; das Widget wählt daraus den heutigen Tag und aktualisiert sich alle 30 Minuten auch ohne App-Start.

## Homescreen-Widget „Heute (Standard)“ (Tagesplan)
Kachel mit drei Zonen (`FamilyWidgetStandardProvider`, Layouts `widget_standard*.xml`):
* **Kopf:** große Tageszahl (Punktmatrix-Schrift wie im Nothing-Widget), Wochentag, Monat · KW; rechts Zähler als Plaketten – Einkauf, Aufgaben (rot mit „!“ bei Überfälligem), Notizen (nur wenn offen) – und „+“ (öffnet die Auswahl „Neuer Eintrag“, Direktlink `new`). Wird es eng (schmal, große Schrift), steht „MO“ statt „MONTAG“; Notizen und „+“ weichen zuerst.
* **Wochenstreifen** (ab ca. 200 dp Höhe, also ab 4×3): sieben Tage ab heute (schmal: fünf). Tageszahl im Ring, **Ringfarbe = Betreuungs-Ampel** (grün gesichert, gelb nur Homeoffice, rot ungeklärt, grau kein Bedarf), heute gefüllt, Punkte darunter = Zahl der Einträge (max. drei). Antippen öffnet den Tag.
* **Liste (scrollbar):** „HEUTE“, „MORGEN · DI 16.03.“, danach die Tage mit Einträgen (leere Tage nur für heute/morgen: „Nichts geplant“). Rechts im Tageskopf der Betreuungs-Status. Je Zeile: **Balken in der Farbe der Person**, **Uhrzeit oder Symbol** (Mahlzeit, Feiertag, Ferien, Urlaub, Dienstreise, Homeoffice, Betreuung, Aufgabe, Geburtstag, Warnung), Titel und gedimmt der Zusatz („Irma → Betty · Praxis“, „bis Do 18.03.“). Alarm-Zeilen (Betreuung ungeklärt, „wer kümmert sich?“, Warnungen) rot. Reihenfolge je Tag: Ganztägiges, Termine nach Uhrzeit, Mahlzeit. Mehrtägiges steht einmal am ersten Tag mit „bis …“. Letzte Zeile: „Stand 14:05“.

**Daten:** `plans` in `buildWidgetData` (`core/widget.ts`, Zeilen aus `agenda()`), dieselben SharedPreferences wie das Nothing-Widget. Das Widget rechnet nicht selbst – deshalb liegt der Plan **doppelt** vor: ab heute und ab morgen. So stimmt die Kachel auch am nächsten Morgen, bevor jemand die App geöffnet hat (laufende Zeiträume beginnen dann mit „noch bis …“); vergangene Tage zeigt sie nie. Ist der Stand älter, nennt die letzte Zeile das („Stand gestern …“), ganz ohne passenden Tag: „Plan nicht mehr aktuell – antippen“. Die Liste läuft über `RemoteViewsCompat` (`androidx.core:core-remoteviews`) – ohne eigenen Dienst, auf allen Android-Versionen. Schriftgröße über *Einstellungen → Darstellung & Widget*.

**Prüfung ohne Gerät:** `WidgetRenderTest` (Robolectric) baut die Kachel wie der Launcher auf – alle Stile und Größen, Folgetag, veralteter Stand, fehlende und defekte Daten. `./gradlew testDebugUnitTest -Pwidget.preview.dir=<Ordner>` schreibt die Kacheln als PNG. Symbole: `scripts/gen-widget-icons.mjs` (aus Lucide).

## Android Auto
* **Sichtbar im Launcher (Sideload):** `FamilyMediaBrowserService` (framework-`MediaBrowserService`, keine Zusatzbibliothek) + `<uses name="media"/>` in `automotive_app_desc.xml`. Als Medien-App listet Android Auto die per APK installierte App unter „Launcher anpassen“, sobald in den AA-Entwickleroptionen „Unbekannte Quellen“ aktiv ist.
* **Grafisch, ohne Vorlesen:** Startseite als **Kachel-Raster** wie das Widget – Heute/Morgen/Übermorgen (Kreis mit Anzahl, rot = Betreuung ungeklärt, Ring = nur Homeoffice), Weitere Tage, Einkauf und Aufgaben (Zahl-Plakette, rot bei überfällig/heute fällig). Ein Tag: „Tagesübersicht“ + Einträge mit **farbigen Symbolen** (Emoji je Art auf der Farbe der Person), gruppiert in „Ganztägig“/„Mit Uhrzeit“. Einkauf und Aufgaben zeigen die einzelnen Artikel/Aufgaben. Antippen eines Eintrags oder der Tagesübersicht zeigt eine **große Grafik-Karte** in „Läuft gerade“ (nichts wird abgespielt). Bilder zeichnet `CarArt` zur Laufzeit, `CarArtProvider` liefert sie als content://-PNG (Leserecht für den Auto-Host per grantUriPermission).
* **Template-App (CarAppService, androidx.car.app:app:1.4.0, Kategorie POI):** zusätzlich vorhanden, nur geparkt nutzbar. Google lässt Car-App-Library-Apps im realen Fahrzeug nur bei Play-Verteilung zu (Internal App Sharing / Test-Track); im Desktop Head Unit funktioniert sie auch als Sideload. Der Plan ist privat: Medien-Dienst und Template-App lassen nur die bekannten Auto-Hosts zu – auch in der Debug-APK, denn sie ist die Variante auf den Handys.
* **Warum nicht `CAR_LAUNCHER`?** Android Auto unterstützt Parked-Apps laut Google-Doku nur für Spiele; die Kategorie brachte der Plan-App daher keinen Launcher-Eintrag und wurde wieder entfernt.
* **Daten:** dieselben wie fürs Widget (SharedPreferences, nächste 14 Tage inkl. aller Termindetails). Die App muss nach der Installation einmal gestartet werden.
* **Technik:** `minSdk` 23 (Car App Library); 1.4.0 ist die letzte Version, die mit compileSdk 34 baut.

## Hinweise, wenn der Partner etwas einträgt
* Jeder Eintrag trägt, wer ihn zuletzt gespeichert hat. Der Server beschreibt Änderungen lesbar („Sebastian hat eingetragen: Dienstreise Sebastian, Di 13.07.–Mi 14.07.2027 – Messe Köln“).
* **App geöffnet:** Hinweis-Banner oben (tippen springt zum Tag). **App im Hintergrund:** natives Android-Hintergrund-Abgleichen (WorkManager, ca. alle 15 Minuten)
  zeigt eine Benachrichtigung. Beides meldet jede Änderung nur einmal (gemeinsamer „zuletzt gemeldet“-Stand).
* Nicht gemeldet werden: eigene Änderungen, Einkaufsliste, Einstellungen sowie die technischen Umbauten beim Teilen bestehender Urlaubseinträge. Abschaltbar in den Einstellungen.
* Startseite: Pop-up „Neu“ (neueste Einträge der letzten 7 Tage – eigene und vom Partner). Sofort-Push per FCM wäre die Alternative zur 15-Minuten-Verzögerung im Hintergrund (benötigt ein Firebase-Projekt).

## Ergänzende Infos zu Terminen
Termine und Events haben neben Titel, Datum und Uhrzeit: **Uhrzeit bis, Ort** (öffnet Karten), **Kontakt/Telefon** (tippen wählt), **Link** und **Notiz**; Aufgaben haben eine Notiz.
Die Infos stehen unter dem Eintrag im Wochenplan und im Tagesblatt, in den Hinweisen an den Partner und im Widget (Ort).
Beim Anlegen/Bearbeiten eines **Termins** kann optional eine **E-Mail-Adresse** eingetragen werden („Einladung an E-Mail senden“): Beim Speichern sendet der Server (`POST /api/invite`, nur Vollzugriff, rate-limitiert 30/h pro IP) eine Mail mit `.ics`-Anhang (`METHOD:REQUEST` – der Empfänger kann im Kalender zusagen/ablehnen) über Cloudflare Email Sending; Absender ist das Secret `INVITE_FROM` (verifizierte Custom Address). Die Adresse wird **nicht** mit dem Eintrag gespeichert/synchronisiert. Ergebnis (gesendet / Fehler) erscheint als Hinweis-Banner. Ohne konfiguriertes Email Sending antwortet der Server 503.

## Urlaub korrekt zählen
Gezählt werden nur Arbeitstage: **ohne Wochenenden und Feiertage**; **24.12. und 31.12. zählen als halber Tag** (sofern Arbeitstag).
Das gilt für Urlaubskonto, Zeiträume, Brückentage-Kosten und die Vorschau im Planer. Anzeige der Zeiträume von–bis in der App; kein PDF-Export.

## Benachrichtigungen (lokal auf dem Handy, auch offline)
Standards: Tagesvorschau 07:00 · Wochenvorschau Sonntag 18:00 · Termine 1 Std. und 1 Tag vorher (mit Warnung „niemand zuständig“) ·
Betreuungslücken 14 und 3 Tage vorher · Aufgaben am Fälligkeitstag · Geburtstage (1 Tag vorher und am Tag) · Fristen am Vorlaufbeginn und Fälligkeitstag.
In den Einstellungen (Gruppe „Hinweise“) pro Kategorie an/aus; Frequenz und Vorlauf per Dropdown (überall die gleiche Auswahl:
Am Tag · 1 Stunde vorher · 1 Tag vorher · 2/3 Tage vorher · 1 Woche · 2 Wochen vorher): Tagesvorschau zusätzlich Frequenz täglich/nur Werktage/nur Wochenende ·
Aufgaben überfällig täglich erneut bis erledigt (Checkbox) · Betreuungswarnung bei Vorlauf über 3 Tage zusätzlich erneut 3 Tage vorher.
Phase 2: Sofort-Push „Betty hat etwas geändert“ (FCM).

## Technik
* **App:** Preact + TypeScript, als Android-APK über Capacitor. Local-first: alles funktioniert offline.
* **Backend:** Cloudflare Worker + D1 (SQLite). Sync per Last-Write-Wins, Zugang über gemeinsamen Familiencode; Termineinladungen per E-Mail über Cloudflare Email Sending (`send_email`-Binding + Secret `INVITE_FROM`).
* **Farben:** Sebastian Marine/Petrol · Betty Beere · Ida Flieder · Irma Koralle.

## Robustheit (die App fängt sich selbst)
* **Abgleich hängt nie:** jede Anfrage hat ein Zeitlimit über die ganze Antwort (25 s); ein Lauf, der länger als 90 s dauert, wird übernommen. Einträge und Revision werden zusammen gespeichert, Änderungen gehen in Blöcken von 300 hoch, ein Serverwechsel gleicht von vorn ab. `updated` wächst streng – auch wenn die Uhr des Partnerhandys vorgeht.
* **Rückkehr in den Vordergrund** (`appResumed`): frischt „heute“, Erinnerungen und Widget auf und stößt den Abgleich an. Beendet Android im Hintergrund nur den WebView-Renderer, baut `MainActivity` die Oberfläche neu auf, statt abzustürzen.
* **Darstellungsfehler** fängt `ErrorBoundary`: gesicherten UI-Zustand (`fp.ui.*`) verwerfen, einmal neu aufbauen, sonst Seite „Neu laden“ – die Daten bleiben unberührt.
* **Daten von außen** (Speicher, Server, Import) laufen durch `core/sanitize.ts`: defekte Einträge (ungültiges Datum, unbekannte Person) werden repariert oder übergangen, statt den Kalenderaufbau zu stoppen.
* **Server neu aufgesetzt:** Der Server nennt bei jedem Abgleich die Kennung seiner Datenbank (`epoch`). Ändert sie sich bei gleicher Adresse, gleicht die App von vorn ab und lädt ihren ganzen Bestand wieder hoch – wie bei einem Serverwechsel.
* **Gelöschtes wächst nicht endlos:** Gelöschte Einträge bleiben als Hülle liegen, bis jedes Gerät die Löschung kennt. Der Server räumt sie nach 180 Tagen ab (höchstens einmal täglich; Listen/Notizen ausgenommen), die App nach 200 Tagen. Ein Gerät, das länger weg war, bekommt den vollständigen Stand (`full`) und entfernt, was es dort nicht mehr gibt – nie aber Ungesendetes oder Jüngeres.
* **Monatsrhythmus am 29.–31.:** Monatliche Serien fallen in kürzeren Monaten auf den letzten Tag des Monats (statt auszufallen); monatliche Aufgaben merken sich den eigentlichen Tag (`dom`) und kehren nach dem Februar auf den 31. zurück.
* **Kalender-Import (ICS):** Datumsangaben werden geprüft, UTC- und fremde Zeitzonen in deutsche Zeit umgerechnet, `DURATION` ausgewertet. Serien: wöchentlich (mehrere Wochentage → je eine Serie) und monatlich mit Ende, tägliche Folgen mit Ende als mehrtägiger Termin. Was die App nicht abbilden kann (Intervalle, „jeden 2. Dienstag“, jährlich, Ausnahmen), kommt als Einzeltermin an und wird nach dem Import benannt.
* **Backup:** Die App-Daten (Familiencode, Familienplan) gehen nicht ins Google-Konto-Backup (`data_extraction_rules.xml`, `backup_rules.xml`). Beim Umzug von Gerät zu Gerät (Android 12+) kommen sie mit; sonst genügt es, Server und Familiencode neu einzutragen – der Plan kommt vom Server.
* **Diagnose:** *Mehr → Einstellungen → Über diese App* listet die letzten Fehler auf dem Gerät (`errlog.ts`, nur lokal) – zum Kopieren, wenn doch einmal etwas hakt.

## Etappen
1. ✅ Kern + Mehrfach-Planer, Urlaubsverwaltung, Wochenmatrix, Startseite, Einkaufsliste: Personen, Woche/Jahr, Anwesenheit + Betreuungs-Ampel, Termine/Aufgaben/Geburtstage, Ferien/Feiertage/Brückentage, Urlaubsübersicht, Sync, lokale Erinnerungen
2. Sofort-Push (FCM), Änderungsmeldung bei geänderten Ferienterminen, Import von Schul-/Kita-Kalendern (ICS), Widget mit eigenem Hintergrund-Abgleich
3. Wiederkehrende Termine, Jahresrückblick
