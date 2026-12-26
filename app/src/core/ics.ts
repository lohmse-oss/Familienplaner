/**
 * Minimaler ICS-Parser (RFC 5545) für VEVENTs – z. B. Schul-/Kita-Kalender als .ics.
 * Übernimmt: Zeilenfaltung, DTSTART/DTEND (DATE und DATE-TIME, Zeitzone wird als lokale Uhrzeit interpretiert),
 * SUMMARY, DESCRIPTION. Unbekannte Eigenschaften werden ignoriert.
 */
import { addDays } from './dates';

export interface IcsEvent {
  title: string;
  start: string; // YYYY-MM-DD
  end: string; // YYYY-MM-DD, inklusive
  time?: string; // HH:MM
  endTime?: string; // HH:MM
  note?: string;
}

const unescape = (s: string) => s.replace(/\\n/gi, '\n').replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\\\/g, '\\');
const d8 = (s: string) => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
const hm = (t: string) => `${t.slice(0, 2)}:${t.slice(2, 4)}`;

/* ---------- ICS-Export (Termineinladung) ---------- */

export interface IcsInvite {
  uid: string;
  title: string;
  start: string; // YYYY-MM-DD
  end: string; // YYYY-MM-DD, inklusive
  time?: string; // HH:MM
  endTime?: string; // HH:MM
  place?: string;
  contact?: string;
  link?: string;
  note?: string;
  persons?: string[]; // aufgelöste Namen
  recur?: 'weekly' | '2weeks' | 'monthly' | 'monthly-last' | 'monthly-nth' | 'quarterly' | 'yearly';
  nth?: number;
}

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** RFC 5545: Inhaltszeilen auf max. 75 Oktette falten, nie mitten in einem UTF-8-Zeichen. */
const fold = (line: string): string => {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const dec = new TextDecoder();
  const parts: string[] = [];
  let start = 0;
  let width = 75;
  while (start < bytes.length) {
    let end = Math.min(start + width, bytes.length);
    while (end > start && (bytes[end] & 0xc0) === 0x80) end--; // zurück auf den Anfang des Zeichens
    parts.push(dec.decode(bytes.subarray(start, end)));
    start = end;
    width = 74; // das führende Leerzeichen der Folgezeile zählt zu den 75 Oktetten
  }
  return parts.join('\r\n ');
};

const stamp = (d: Date) =>
  `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}` +
  `T${String(d.getUTCHours()).padStart(2, '0')}${String(d.getUTCMinutes()).padStart(2, '0')}${String(d.getUTCSeconds()).padStart(2, '0')}Z`;

/**
 * ICS-Kalenderdatei für eine Termineinladung (VCALENDAR mit METHOD:REQUEST, damit der Empfänger
 * im Kalender zusagen/ablehnen kann). Uhrzeiten als Europe/Berlin (lokal – so liest der Parser sie wieder ein).
 */
export function toIcs(v: IcsInvite, now = new Date()): string {
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Familienplaner//Termineinladung//DE',
    'CALSCALE:GREGORIAN',
    'METHOD:REQUEST',
    'BEGIN:VEVENT',
    `UID:${v.uid}@familienplaner`,
    `DTSTAMP:${stamp(now)}`,
  ];
  if (v.time) {
    lines.push(`DTSTART;TZID=Europe/Berlin:${v.start.replace(/-/g, '')}T${v.time.replace(':', '')}00`);
    if (v.start === v.end) {
      if (v.endTime) lines.push(`DTEND;TZID=Europe/Berlin:${v.end.replace(/-/g, '')}T${v.endTime.replace(':', '')}00`);
      else lines.push('DURATION:PT1H'); // ohne End-Uhrzeit: einstündiger Termin
    } else {
      lines.push(`DTEND;TZID=Europe/Berlin:${v.end.replace(/-/g, '')}T${(v.endTime ?? v.time).replace(':', '')}00`);
    }
  } else {
    lines.push(`DTSTART;VALUE=DATE:${v.start.replace(/-/g, '')}`);
    lines.push(`DTEND;VALUE=DATE:${addDays(v.end, 1).replace(/-/g, '')}`); // Allday: DTEND ist exklusiv
  }
  if (v.recur) {
    const WD_ICS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
    const dowIcs = WD_ICS[new Date(v.start + 'T00:00:00Z').getUTCDay()];
    switch (v.recur) {
      case 'weekly':
        lines.push('RRULE:FREQ=WEEKLY');
        break;
      case '2weeks':
        lines.push('RRULE:FREQ=WEEKLY;INTERVAL=2');
        break;
      case 'monthly':
        lines.push('RRULE:FREQ=MONTHLY');
        break;
      case 'monthly-last':
        lines.push(`RRULE:FREQ=MONTHLY;BYDAY=${dowIcs};BYSETPOS=-1`);
        break;
      case 'monthly-nth': {
        const n = v.nth ?? 1;
        lines.push(`RRULE:FREQ=MONTHLY;BYDAY=${dowIcs};BYSETPOS=${n === 5 ? -1 : n}`);
        break;
      }
      case 'quarterly':
        lines.push('RRULE:FREQ=MONTHLY;INTERVAL=3');
        break;
      case 'yearly':
        lines.push('RRULE:FREQ=YEARLY');
        break;
    }
  }
  lines.push(`SUMMARY:${esc(v.title)}`);
  if (v.place) lines.push(`LOCATION:${esc(v.place)}`);
  if (v.contact) lines.push(`CONTACT:${esc(v.contact)}`);
  const desc = [v.persons?.length ? `Betroffen: ${v.persons.join(', ')}` : '', v.note ?? ''].filter(Boolean).join('\n');
  if (desc) lines.push(`DESCRIPTION:${esc(desc)}`);
  if (v.link) lines.push(`URL:${v.link}`);
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

export function parseIcs(text: string): IcsEvent[] {
  // Zeilenfaltung auflösen: Fortsetzungszeilen beginnen mit Leerzeichen/TAB
  const lines: string[] = [];
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    if ((raw.startsWith(' ') || raw.startsWith('\t')) && lines.length) lines[lines.length - 1] += raw.slice(1);
    else lines.push(raw);
  }

  const out: IcsEvent[] = [];
  let cur: Record<string, string> | null = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') cur = {};
    else if (line === 'END:VEVENT') {
      if (cur) {
        const m = (cur.DTSTART ?? '').match(/^(\d{8})(?:T(\d{6}))?/);
        if (m) {
          const m2 = (cur.DTEND ?? '').match(/^(\d{8})(?:T(\d{6}))?/);
          // RFC 5545: bei Allday-Events (VALUE=DATE) ist DTEND exklusiv -> einen Tag zurück
          const allDay = (cur.DTSTART_PARAMS ?? '').includes('VALUE=DATE');
          out.push({
            title: unescape(cur.SUMMARY ?? '(ohne Titel)'),
            start: d8(m[1]),
            end: m2 ? (allDay && m2[1] > m[1] ? addDays(d8(m2[1]), -1) : d8(m2[1])) : d8(m[1]),
            time: m[2] ? hm(m[2]) : undefined,
            endTime: m2?.[2] ? hm(m2[2]) : undefined,
            note: cur.DESCRIPTION ? unescape(cur.DESCRIPTION) : undefined,
          });
        }
      }
      cur = null;
    } else if (cur) {
      const i = line.indexOf(':');
      if (i > 0) {
        const [key, ...params] = line.slice(0, i).split(';');
        cur[key.toUpperCase()] = line.slice(i + 1);
        if (params.length) cur[key.toUpperCase() + '_PARAMS'] = params.join(';').toUpperCase();
      }
    }
  }
  return out;
}
