import { evText, isMultiDay, needsOwner, type Calendar, type DayInfo } from './calendar';
import { addDays, fmt as fmtDate, fmtDays, fmtRange, isoWeek, range, WD, dow } from './dates';
import { remindFrom } from './recur';
import { budget } from './report';
import { ownerNames, PARENTS, PERSONS } from './types';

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

/** Einheitliche Vorlauf-Auswahl („Melden“) für alle Kategorien – überall die gleiche Liste. */
export const LEAD_CHOICES = ['day', '1h', '1d', '2d', '3d', '7d', '14d'] as const;
export type LeadChoice = (typeof LEAD_CHOICES)[number];
export const LEAD_LABEL: Record<LeadChoice, string> = {
  day: 'Am Tag',
  '1h': '1 Stunde vorher',
  '1d': '1 Tag vorher',
  '2d': '2 Tage vorher',
  '3d': '3 Tage vorher',
  '7d': '1 Woche vorher',
  '14d': '2 Wochen vorher',
};
/** Vorlauf in Tagen; „1 Stunde vorher“ zählt bei zeitlosen Kategorien wie „Am Tag“. */
export const leadDays = (c: LeadChoice): number => (c === 'day' || c === '1h' ? 0 : Number(c.slice(0, -1)));

/** Feineinstellungen: Frequenz der Tagesvorschau und einheitlicher Vorlauf je Kategorie. */
export interface NoticePrefs {
  dayFreq: DayFreq; // Tagesvorschau: täglich / nur Werktage / nur Wochenende
  taskRepeat: boolean; // fällige/überfällige offene Aufgaben täglich erneut melden, bis erledigt
  lead: Record<NoticeCat, LeadChoice>; // wann je Kategorie melden
}
export const DEFAULT_NOTICE_PREFS: NoticePrefs = {
  dayFreq: 'daily',
  taskRepeat: false,
  lead: { day: 'day', week: 'day', events: '1d', tasks: 'day', birthdays: '1d', deadlines: 'day', care: '14d', vacation: 'day' },
};

/** Ältere Versionen (numerische Felder eventLeadDays/deadlineLeadDays/careLeadDays) in die einheitliche Auswahl übernehmen. */
export function normalizeNoticePrefs(raw: Partial<NoticePrefs> & Record<string, unknown>): NoticePrefs {
  const p = raw as Partial<NoticePrefs> & { eventLeadDays?: number; deadlineLeadDays?: number; careLeadDays?: number };
  const num = (n: number | undefined, zero: LeadChoice, dflt: LeadChoice): LeadChoice =>
    n === undefined ? dflt : n === 0 ? zero : (LEAD_CHOICES.find((c) => c !== '1h' && leadDays(c) === n) ?? dflt);
  const lead = { ...DEFAULT_NOTICE_PREFS.lead, ...(p.lead as Partial<Record<NoticeCat, LeadChoice>> | undefined) } as Record<NoticeCat, LeadChoice>;
  if (!p.lead) {
    lead.events = num(p.eventLeadDays, '1h', '1d');
    lead.deadlines = num(p.deadlineLeadDays, 'day', 'day');
    lead.care = num(p.careLeadDays, 'day', '14d');
  }
  return {
    dayFreq: p.dayFreq === 'workdays' || p.dayFreq === 'weekend' ? p.dayFreq : 'daily',
    taskRepeat: p.taskRepeat === true,
    lead,
  };
}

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
    const owner = e.owner ? `, ${ownerNames(e)} kümmer${e.owners && e.owners.length > 1 ? 'n' : 't'} sich` : needsOwner(e) ? ', ⚠ noch niemand zuständig' : '';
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
      const warn = needsOwner(e) && !e.owner ? ' – ⚠ noch niemand zuständig' : e.owner ? ` – ${ownerNames(e)} kümmer${e.owners && e.owners.length > 1 ? 'n' : 't'} sich` : '';
      const label = `${e.title ?? 'Termin'}${who ? ` (${who})` : ''}${warn}`;
      const evLead = prefs.lead.events;
      const ld = leadDays(evLead);
      if (evLead === '1h' && e.time) {
        push(new Date(local(date, e.time).getTime() - 3600_000), 'In 1 Stunde', `${e.time} ${label}`);
      } else if (ld === 0) {
        push(local(date, e.time ?? '08:00'), 'Heute Termin', `${e.time ? e.time + ' ' : ''}${label}`);
      } else {
        push(local(addDays(date, -ld), '18:00'), ld === 1 ? 'Morgen' : `In ${ld} Tagen`, `${e.time ? e.time + ' ' : ''}${label}`);
        if (e.time) push(new Date(local(date, e.time).getTime() - 3600_000), 'In 1 Stunde', `${e.time} ${label}`); // zusätzlich 1 Std. vorher
      }
    }
    if (cats.tasks) for (const t of d.tasks) if (!t.done) {
      const ld = leadDays(prefs.lead.tasks);
      if (ld === 0) push(local(date, '08:00'), t.lead ? 'Frist läuft heute ab' : 'Aufgabe fällig', `${t.title}${t.owner ? ` (${ownerNames(t)})` : ''}`);
      else push(local(addDays(date, -ld), '18:00'), ld === 1 ? 'Morgen fällig' : `In ${ld} Tagen fällig`, `${t.title}${t.owner ? ` (${ownerNames(t)})` : ''}`);
    }
    // überfällige offene Aufgaben: bei taskRepeat jeden Tag erneut melden, bis erledigt
    if (cats.tasks && prefs.taskRepeat) for (const t of cal.items) {
      if (t.kind !== 'task' || t.done || t.start >= date) continue;
      push(local(date, '08:00'), t.lead ? 'Frist überfällig!' : 'Aufgabe überfällig!', `${t.title} – fällig seit ${fmtDate(t.start)}${t.owner ? ` (${ownerNames(t)})` : ''}`);
    }
    if (cats.birthdays) for (const b of d.birthdays) {
      const ld = leadDays(prefs.lead.birthdays);
      if (ld > 0) push(local(addDays(date, -ld), '18:00'), ld === 1 ? 'Morgen Geburtstag' : `Geburtstag in ${ld} Tagen`, `🎂 ${b.title}`);
      push(local(date, '08:00'), 'Geburtstag', `🎂 ${b.title}`);
    }
  }

  // Fristen: am ersten Tag des Vorlaufs erinnern („Personalausweis läuft am … ab – jetzt kümmern“)
  for (const t of cats.deadlines ? cal.items : []) {
    if (t.kind !== 'task' || t.done || !t.lead) continue;
    const from = remindFrom(t.start, t.lead);
    if (from >= today && from <= end) push(local(from, '08:00'), 'Frist beachten', `${t.title}: läuft am ${fmtDate(t.start)} ab – jetzt kümmern${t.owner ? ` (${ownerNames(t)})` : ''}`);
    // zusätzlich frühestens X Tage vor Ablauf melden
    const dld = leadDays(prefs.lead.deadlines);
    if (dld > 0) {
      const warnAt = addDays(t.start, -dld);
      if (warnAt >= today && warnAt <= end && warnAt !== from && warnAt !== t.start)
        push(local(warnAt, '08:00'), dld === 1 ? 'Frist läuft morgen ab' : `Frist läuft in ${dld} Tagen ab`, `${t.title}: Ablauf ${fmtDate(t.start)}${t.owner ? ` (${ownerNames(t)})` : ''}`);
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
    push(local(addDays(date, -leadDays(prefs.lead.week)), '18:00'), `Wochenvorschau KW ${isoWeek(addDays(date, 1))}`, lines.join('\n') || 'Keine besonderen Termine.');
  }

  // Forecast-Warnungen: zusammenhängende Tage mit ungeklärter Betreuung
  let run: { start: string; end: string; kids: Set<string>; why: Set<string> } | null = null;
  const gapDays = cats.care ? range(today, end) : [];
  const flush = () => {
    if (!run) return;
    const body = `${fmtRange(run.start, run.end)}: ${[...run.kids].join(' & ')} (${[...run.why].join(', ')}) – Betreuung ungeklärt`;
    const cld = leadDays(prefs.lead.care);
    push(local(addDays(run.start, -cld), '09:00'), 'Betreuung klären', body);
    if (cld > 3) push(local(addDays(run.start, -3), '09:00'), 'Betreuung noch offen!', body);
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
        push(local(addDays(today, Math.max(1, leadDays(prefs.lead.vacation))), '09:00'), 'Urlaubskonto überzogen', `${PERSONS[p].name} ${y}: ${fmtDays(b.free)} Tage über dem Konto (Anspruch ${fmtDays(b.entitlement!)}).`);
      }
    }
  }

  out.sort((a, b) => a.at.getTime() - b.at.getTime());
  return out.slice(0, 200);
}

