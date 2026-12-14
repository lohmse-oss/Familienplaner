import { evText, isMultiDay, needsOwner, type Calendar, type DayInfo } from './calendar';
import { addDays, fmt as fmtDate, fmtDays, fmtRange, isoWeek, range, WD, dow } from './dates';
import { remindFrom } from './recur';
import { budget } from './report';
import { PARENTS, PERSONS } from './types';

export interface Notice {
  at: Date;
  title: string;
  body: string;
}

/** Benachrichtigungs-Kategorien, einzeln in den Einstellungen abschaltbar. */
export const NOTICE_CATS = ['day', 'week', 'events', 'tasks', 'birthdays', 'deadlines', 'care', 'vacation'] as const;
export type NoticeCat = (typeof NOTICE_CATS)[number];
export type NoticeCats = Record<NoticeCat, boolean>;
export const ALL_NOTICE_CATS: NoticeCats = { day: true, week: true, events: true, tasks: true, birthdays: true, deadlines: true, care: true, vacation: true };

/** Frequenz der Tagesvorschau. */
export type DayFreq = 'daily' | 'workdays' | 'weekend';

/** Feineinstellungen je Kategorie: Frequenz und frühestmöglicher Vorlauf in Tagen. */
export interface NoticePrefs {
  dayFreq: DayFreq; // Tagesvorschau: täglich / nur Werktage / nur Wochenende
  eventLeadDays: number; // Termine: frühestens X Tage vorher melden (neben 1 Std.); 0 = nur 1 Std. vorher
  taskRepeat: boolean; // fällige/überfällige offene Aufgaben täglich erneut melden, bis erledigt
  deadlineLeadDays: number; // Fristen: zusätzlich X Tage vor Ablauf melden (neben Vorlaufbeginn und Fälligkeitstag)
  careLeadDays: number; // Betreuung: erste Warnung X Tage vorher (Wiederholung 3 Tage vorher)
}
export const DEFAULT_NOTICE_PREFS: NoticePrefs = { dayFreq: 'daily', eventLeadDays: 1, taskRepeat: false, deadlineLeadDays: 0, careLeadDays: 14 };

const HORIZON_DAYS = 60;

function local(date: string, hhmm: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  const [h, min] = hhmm.split(':').map(Number);
  return new Date(y, m - 1, d, h, min);
}
const name = (p: keyof typeof PERSONS) => PERSONS[p].name;
const dayName = (d: string) => WD[dow(d)];

/** Zeilen für Tages-/Wochenvorschau */
export function describeDay(d: DayInfo): string[] {
  const out: string[] = [];
  if (d.holiday) out.push(d.holiday);
  for (const e of d.events) {
    const who = e.persons.map(name).join('/');
    const owner = e.owner ? `, ${name(e.owner)} kümmert sich` : needsOwner(e) ? ', ⚠ noch niemand zuständig' : '';
    out.push(`${evText(e, d.date)}${who ? ` (${who})` : ''}${owner}`);
  }
  for (const n of d.needs) out.push(`${name(n.child)}: ${n.reason}`);
  if (d.coverage === 'gap') out.push('⚠ Betreuung ungeklärt');
  if (d.coverage === 'maybe') out.push('Betreuung nur per Homeoffice möglich');
  for (const t of d.tasks) if (!t.done) out.push(`Aufgabe: ${t.title}`);
  for (const b of d.birthdays) out.push(`🎂 ${b.title}`);
  out.push(...d.warnings.map((w) => `⚠ ${w}`));
  return out;
}

export function buildNotices(cal: Calendar, now: Date, today: string, cats: NoticeCats = ALL_NOTICE_CATS, prefs: NoticePrefs = DEFAULT_NOTICE_PREFS): Notice[] {
  const out: Notice[] = [];
  const push = (at: Date, title: string, body: string) => {
    if (at.getTime() > now.getTime() && body) out.push({ at, title, body });
  };
  const end = addDays(today, HORIZON_DAYS);
  const dayFreqOk = (d: DayInfo) => prefs.dayFreq === 'daily' || (prefs.dayFreq === 'workdays' ? d.workday : !d.workday);

  // Tagesvorschau (nächste 14 Tage) und Termin-/Aufgaben-/Geburtstagserinnerungen
  for (const date of range(today, end)) {
    const d = cal.day(date);
    if (cats.day && date <= addDays(today, 14) && dayFreqOk(d)) {
      const lines = describeDay(d).filter((l) => l !== d.holiday);
      push(local(date, '07:00'), 'Heute', lines.join('\n'));
    }
    if (cats.events) for (const e of d.events) {
      if (isMultiDay(e) && date !== e.start) continue; // mehrtägig: nur vor dem ersten Tag erinnern
      const who = e.persons.map(name).join('/');
      const warn = needsOwner(e) && !e.owner ? ' – ⚠ noch niemand zuständig' : e.owner ? ` – ${name(e.owner)} kümmert sich` : '';
      const label = `${e.title ?? 'Termin'}${who ? ` (${who})` : ''}${warn}`;
      if (e.time) push(new Date(local(date, e.time).getTime() - 3600_000), 'In 1 Stunde', `${e.time} ${label}`);
      if (prefs.eventLeadDays > 0) {
        const leadAt = local(addDays(date, -prefs.eventLeadDays), '18:00');
        push(leadAt, prefs.eventLeadDays === 1 ? 'Morgen' : `In ${prefs.eventLeadDays} Tagen`, `${e.time ? e.time + ' ' : ''}${label}`);
      }
    }
    if (cats.tasks) for (const t of d.tasks) if (!t.done) push(local(date, '08:00'), t.lead ? 'Frist läuft heute ab' : 'Aufgabe fällig', `${t.title}${t.owner ? ` (${name(t.owner)})` : ''}`);
    // überfällige offene Aufgaben: bei taskRepeat jeden Tag erneut melden, bis erledigt
    if (cats.tasks && prefs.taskRepeat) for (const t of cal.items) {
      if (t.kind !== 'task' || t.done || t.start >= date) continue;
      push(local(date, '08:00'), t.lead ? 'Frist überfällig!' : 'Aufgabe überfällig!', `${t.title} – fällig seit ${fmtDate(t.start)}${t.owner ? ` (${name(t.owner)})` : ''}`);
    }
    if (cats.birthdays) for (const b of d.birthdays) {
      push(local(addDays(date, -1), '18:00'), 'Morgen Geburtstag', `🎂 ${b.title}`);
      push(local(date, '08:00'), 'Geburtstag', `🎂 ${b.title}`);
    }
  }

  // Fristen: am ersten Tag des Vorlaufs erinnern („Personalausweis läuft am … ab – jetzt kümmern“)
  for (const t of cats.deadlines ? cal.items : []) {
    if (t.kind !== 'task' || t.done || !t.lead) continue;
    const from = remindFrom(t.start, t.lead);
    if (from >= today && from <= end) push(local(from, '08:00'), 'Frist beachten', `${t.title}: läuft am ${fmtDate(t.start)} ab – jetzt kümmern${t.owner ? ` (${name(t.owner)})` : ''}`);
    // zusätzlich frühestens X Tage vor Ablauf melden
    if (prefs.deadlineLeadDays > 0) {
      const warnAt = addDays(t.start, -prefs.deadlineLeadDays);
      if (warnAt >= today && warnAt <= end && warnAt !== from && warnAt !== t.start)
        push(local(warnAt, '08:00'), prefs.deadlineLeadDays === 1 ? 'Frist läuft morgen ab' : `Frist läuft in ${prefs.deadlineLeadDays} Tagen ab`, `${t.title}: Ablauf ${fmtDate(t.start)}${t.owner ? ` (${name(t.owner)})` : ''}`);
    }
  }

  // Wochenvorschau: Sonntag 18:00 für die Folgewoche
  for (const date of cats.week ? range(today, end) : []) {
    if (dow(date) !== 6) continue;
    const lines: string[] = [];
    for (let i = 1; i <= 7; i++) {
      const d = cal.day(addDays(date, i));
      const l = describeDay(d).filter((x) => x !== d.holiday && !x.startsWith('Aufgabe') && !x.startsWith('🎂'));
      if (l.length || d.holiday) lines.push(`${dayName(d.date)}: ${[d.holiday, ...l].filter(Boolean).join('; ')}`);
    }
    push(local(date, '18:00'), `Wochenvorschau KW ${isoWeek(addDays(date, 1))}`, lines.join('\n') || 'Keine besonderen Termine.');
  }

  // Forecast-Warnungen: zusammenhängende Tage mit ungeklärter Betreuung
  let run: { start: string; end: string; kids: Set<string>; why: Set<string> } | null = null;
  const gapDays = cats.care ? range(today, end) : [];
  const flush = () => {
    if (!run) return;
    const body = `${fmtRange(run.start, run.end)}: ${[...run.kids].join(' & ')} (${[...run.why].join(', ')}) – Betreuung ungeklärt`;
    push(local(addDays(run.start, -prefs.careLeadDays), '09:00'), 'Betreuung klären', body);
    if (prefs.careLeadDays > 3) push(local(addDays(run.start, -3), '09:00'), 'Betreuung noch offen!', body);
    run = null;
  };
  for (const date of gapDays) {
    const d = cal.day(date);
    if (d.coverage === 'gap') {
      if (!run) run = { start: date, end: date, kids: new Set(), why: new Set() };
      run.end = date;
      d.needs.forEach((n) => {
        run!.kids.add(name(n.child));
        run!.why.add(n.reason);
      });
    } else if (d.workday || d.coverage !== 'none') flush(); // Wochenende/Feiertag unterbricht nicht
  }
  flush();

  // Urlaubskonto überzogen? (Anspruch < genommen + geplant) – aktuelles und Folgejahr
  const ty = Number(today.slice(0, 4));
  for (const p of cats.vacation ? PARENTS : []) {
    for (const y of [ty, ty + 1]) {
      const b = budget(cal, p, y, today);
      if (b.free !== undefined && b.free < 0) {
        push(local(addDays(today, 1), '09:00'), 'Urlaubskonto überzogen', `${PERSONS[p].name} ${y}: ${fmtDays(b.free)} Tage über dem Konto (Anspruch ${fmtDays(b.entitlement!)}).`);
      }
    }
  }

  out.sort((a, b) => a.at.getTime() - b.at.getTime());
  return out.slice(0, 200);
}

