/**
 * Kleiner ICS-Parser (RFC 5545) für VEVENTs – z. B. Schul-/Kita-Kalender als .ics.
 * Übernimmt: Zeilenfaltung, DTSTART/DTEND/DURATION (DATE und DATE-TIME; UTC und TZID werden in Ortszeit umgerechnet),
 * SUMMARY, DESCRIPTION und einfache Serien (RRULE wöchentlich/monatlich/täglich mit Ende). Unbekanntes wird ignoriert.
 */
import { addDays, diff, dow, isIso } from './dates';
import { nextDue } from './recur';

export interface IcsEvent {
  title: string;
  start: string; // YYYY-MM-DD
  end: string; // YYYY-MM-DD, inklusive
  time?: string; // HH:MM
  endTime?: string; // HH:MM
  note?: string;
  recur?: 'weekly' | 'monthly'; // aus RRULE; end = Serienende (end = start: ohne Ende)
  hint?: string; // was beim Import vereinfacht wurde (nur zur Anzeige, wird nicht gespeichert)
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
  recur?: 'weekly' | 'monthly';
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
  if (v.recur === 'weekly') lines.push('RRULE:FREQ=WEEKLY');
  if (v.recur === 'monthly') {
    // ab dem 29.: „dieser Tag, sonst der letzte des Monats“ – so rechnet auch die App (matchesMonthly)
    const day = Number(v.start.slice(8, 10));
    const days = Array.from({ length: Math.max(0, day - 27) }, (_, i) => 28 + i).join(',');
    lines.push(day > 28 ? `RRULE:FREQ=MONTHLY;BYMONTHDAY=${days};BYSETPOS=-1` : 'RRULE:FREQ=MONTHLY');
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

/* ---------- ICS-Import ---------- */

/** Wanduhrzeit einer Zeitzone zu einem Zeitpunkt; `null` bei unbekannter Zone. */
function wall(ms: number, zone: string): { date: string; time: string } | null {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms));
    const g = (t: string) => parts.find((x) => x.type === t)?.value ?? '';
    return { date: `${g('year')}-${g('month')}-${g('day')}`, time: `${g('hour')}:${g('minute')}` };
  } catch {
    return null;
  }
}
const utc = (date: string, time: string) => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)), Number(time.slice(0, 2)), Number(time.slice(3, 5)));

/** Zeitpunkt einer Wanduhrzeit in einer Zeitzone; `null` bei unbekannter Zone. */
function instant(date: string, time: string, zone: string): number | null {
  const guess = utc(date, time);
  const w = wall(guess, zone);
  if (!w) return null;
  let t = guess - (utc(w.date, w.time) - guess);
  const w2 = wall(t, zone); // rund um die Zeitumstellung gilt am Ziel evtl. ein anderer Versatz
  if (w2 && (w2.date !== date || w2.time !== time)) t -= utc(w2.date, w2.time) - utc(date, time);
  return t;
}

/**
 * DATE-TIME in die Ortszeit der Familie bringen: „…Z“ ist UTC, „TZID=…“ eine andere Zone, sonst gilt die Uhrzeit
 * so, wie sie dasteht. Unbekannte Zonennamen (z. B. Outlook: „W. Europe Standard Time“) bleiben unverändert.
 */
function localize(date: string, time: string, value: string, params: string, zone: string): { date: string; time: string } {
  const tz = (params.match(/TZID=("?)([^";:]+)\1/) ?? [])[2];
  const at = /Z$/i.test(value) ? utc(date, time) : tz && tz.toUpperCase() !== zone.toUpperCase() ? instant(date, time, tz) : null;
  return (at === null ? null : wall(at, zone)) ?? { date, time };
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
const MAX_COUNT = 1000;
const MAX_DAILY = 60;

/** DURATION (P1D, PT1H30M, P1W …) in Minuten; `null`, wenn nicht lesbar. */
function durationMinutes(v: string): number | null {
  const m = v.match(/^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?$/);
  if (!m) return null;
  return Number(m[1] ?? 0) * 10080 + Number(m[2] ?? 0) * 1440 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0);
}

/**
 * RRULE auf das abbilden, was die App kennt: wöchentlich (auch mehrere Wochentage → je eine Serie) und monatlich,
 * jeweils mit Ende (UNTIL/COUNT); tägliche Folgen mit Ende werden ein mehrtägiger Termin. Alles andere (Intervalle,
 * „jeden 2. Dienstag“, jährlich …) kommt als Einzeltermin mit Hinweis an – lieber ehrlich als falsch.
 */
function expand(ev: IcsEvent, rule: string, hasExdate: boolean): IcsEvent[] {
  const r = new Map(rule.toUpperCase().split(';').map((kv) => kv.split('=') as [string, string]));
  const freq = r.get('FREQ') ?? '';
  const simple = { ...ev, hint: `Serie nur als Einzeltermin übernommen (${rule})` };
  const count = r.has('COUNT') ? Number(r.get('COUNT')) : 0;
  const untilRaw = (r.get('UNTIL') ?? '').match(/^\d{8}/)?.[0];
  const until = untilRaw && isIso(d8(untilRaw)) ? d8(untilRaw) : '';
  if ((r.get('INTERVAL') ?? '1') !== '1' || (r.has('COUNT') && !(count >= 1 && count <= MAX_COUNT)) || r.has('BYMONTH') || r.has('BYWEEKNO') || r.has('BYYEARDAY')) return [simple];
  const hint = hasExdate ? 'Ausnahmen der Serie (EXDATE) nicht übernommen' : undefined;
  /** `last` = letztes Vorkommen, `null` = ohne Serienende (die App schreibt dafür end = start). Ein einziges Vorkommen ist keine Serie. */
  const series = (start: string, last: string | null, recur: 'weekly' | 'monthly'): IcsEvent =>
    last !== null && last <= start ? { ...ev, start, end: start } : { ...ev, start, end: last ?? start, recur, ...(hint ? { hint } : {}) };

  if (freq === 'WEEKLY') {
    const codes = (r.get('BYDAY') ?? WEEKDAYS[dow(ev.start)]).split(',');
    if (r.has('BYMONTHDAY') || r.has('BYSETPOS') || !codes.every((c) => WEEKDAYS.includes(c))) return [simple];
    const days = new Set(codes.map((c) => WEEKDAYS.indexOf(c)));
    let last = until;
    if (count) {
      // COUNT zählt über alle Wochentage hinweg: Vorkommen der Reihe nach abzählen
      let n = 0;
      for (let d = ev.start; n < count; d = addDays(d, 1)) if (days.has(dow(d)) && ++n === count) last = d;
    }
    const out: IcsEvent[] = [];
    for (const wd of [...days].sort((a, b) => a - b)) {
      const first = addDays(ev.start, (wd - dow(ev.start) + 7) % 7);
      if (last && first > last) continue;
      out.push(series(first, last ? addDays(last, -((dow(last) - wd + 7) % 7)) : null, 'weekly'));
    }
    return out.length ? out : [simple];
  }
  if (freq === 'MONTHLY') {
    const day = String(Number(ev.start.slice(8, 10)));
    const lastOf = r.get('BYSETPOS') === '-1' && (r.get('BYMONTHDAY') ?? '').split(',').pop() === day; // „dieser Tag, sonst Monatsende“
    if (r.has('BYDAY') || (r.has('BYMONTHDAY') && r.get('BYMONTHDAY') !== day && !lastOf) || (r.has('BYSETPOS') && !lastOf)) return [simple];
    let last = until;
    if (count) last = ev.start;
    for (let n = 1; n < count; n++) last = nextDue(last, 'month', Number(day));
    return [series(ev.start, last || null, 'monthly')];
  }
  if (freq === 'DAILY' && !r.has('BYDAY') && (count || until)) {
    const last = count ? addDays(ev.start, count - 1) : until;
    if (last >= ev.start && diff(ev.start, last) < MAX_DAILY) return [{ ...ev, end: last, ...(hint ? { hint } : {}) }];
  }
  return [simple];
}

/**
 * Termine aus einer ICS-Datei lesen. Uhrzeiten landen in der Ortszeit `zone`; unbrauchbare Datumsangaben
 * (z. B. 20261341) werden verworfen statt übernommen.
 */
export function parseIcs(text: string, zone = 'Europe/Berlin'): IcsEvent[] {
  // Zeilenfaltung auflösen: Fortsetzungszeilen beginnen mit Leerzeichen/TAB
  const lines: string[] = [];
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    if ((raw.startsWith(' ') || raw.startsWith('\t')) && lines.length) lines[lines.length - 1] += raw.slice(1);
    else lines.push(raw);
  }

  /** DTSTART/DTEND lesen: Datum und (bei DATE-TIME) Uhrzeit in Ortszeit; `null`, wenn kein echtes Datum. */
  const when = (cur: Record<string, string>, key: string): { date: string; time?: string } | null => {
    const m = (cur[key] ?? '').match(/^(\d{8})(?:T(\d{4})\d{2})?/);
    if (!m || !isIso(d8(m[1]))) return null;
    if (!m[2] || !TIME.test(hm(m[2]))) return { date: d8(m[1]) };
    return localize(d8(m[1]), hm(m[2]), cur[key], cur[`${key}_PARAMS`] ?? '', zone);
  };

  const out: IcsEvent[] = [];
  let cur: Record<string, string> | null = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') cur = {};
    else if (line === 'END:VEVENT') {
      const s = cur ? when(cur, 'DTSTART') : null;
      if (cur && s) {
        const e = when(cur, 'DTEND');
        const allDay = !s.time;
        let end = e ? e.date : s.date;
        let endTime = e?.time;
        const dur = !e && cur.DURATION ? durationMinutes(cur.DURATION.toUpperCase()) : null;
        if (dur && allDay) end = addDays(s.date, Math.max(1, Math.round(dur / 1440)) - 1);
        else if (dur && s.time) {
          const w = wall(utc(s.date, s.time) + dur * 60_000, 'UTC')!;
          end = w.date;
          endTime = w.time;
        } else if (allDay && end > s.date) end = addDays(end, -1); // RFC 5545: bei ganztägigen Terminen ist DTEND exklusiv
        if (!allDay && endTime === '00:00' && end > s.date) {
          // „bis Mitternacht“ ist kein weiterer Tag
          end = addDays(end, -1);
          endTime = '23:59';
        }
        if (end < s.date) end = s.date;
        const ev: IcsEvent = {
          title: unescape(cur.SUMMARY ?? '(ohne Titel)'),
          start: s.date,
          end,
          time: s.time,
          endTime: allDay ? undefined : endTime,
          note: cur.DESCRIPTION ? unescape(cur.DESCRIPTION) : undefined,
        };
        if (cur['RECURRENCE-ID']) out.push({ ...ev, hint: 'Geänderter Einzeltermin einer Serie zusätzlich übernommen' });
        else if (cur.RRULE) out.push(...expand(ev, cur.RRULE, !!cur.EXDATE));
        else out.push(ev);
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
