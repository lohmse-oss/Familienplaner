import { addDays, isIso } from './dates';
import type { Every, Item, Lead } from './types';

/** Monate addieren; gibt es den Tag im Zielmonat nicht (31.), gilt der letzte Tag des Monats. */
export function addMonths(s: string, n: number): string {
  const y = Number(s.slice(0, 4));
  const m = Number(s.slice(5, 7)) - 1 + n;
  const ty = y + Math.floor(m / 12);
  const tm = ((m % 12) + 12) % 12;
  const last = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  const d = Math.min(Number(s.slice(8, 10)), last);
  return `${ty}-${String(tm + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Wie viele Tage hat der Monat dieses Datums? */
export const daysInMonth = (s: string) => new Date(Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)), 0)).getUTCDate();

/**
 * Fällt ein monatlicher Termin (erstes Vorkommen `start`) auf den Tag `d`? Gibt es den Tag im Monat nicht
 * (29.–31.), gilt der letzte Tag des Monats – sonst fiele „jeden 31.“ in fünf Monaten des Jahres einfach aus.
 */
export function matchesMonthly(start: string, d: string): boolean {
  const want = Number(start.slice(8, 10));
  const day = Number(d.slice(8, 10));
  return day === want || (want > day && day === daysInMonth(d));
}

const EVERY_MONTHS: Partial<Record<Every, number>> = { month: 1, quarter: 3, year: 12, '2years': 24 };

/**
 * Nächste Fälligkeit einer wiederkehrenden Aufgabe – gerechnet ab der bisherigen Fälligkeit (nicht ab dem Erledigt-Tag).
 * `dom` ist der eigentliche Tag im Monat: „jeden 31.“ fällt im Februar auf den 28., im März aber wieder auf den 31.
 */
export function nextDue(due: string, every: Every, dom?: number): string {
  if (every === 'week') return addDays(due, 7);
  if (every === '2weeks') return addDays(due, 14);
  const next = addMonths(due, EVERY_MONTHS[every] ?? 1);
  if (!dom || dom <= Number(next.slice(8, 10))) return next;
  return `${next.slice(0, 8)}${String(Math.min(dom, daysInMonth(next))).padStart(2, '0')}`;
}

/**
 * Wiederkehrende Aufgabe auf die nächste Fälligkeit rücken. Merkt sich bei Monatsrhythmen den eigentlichen Tag
 * (`dom`, nur nötig ab dem 29.), damit die Fälligkeit nach einem kurzen Monat nicht dauerhaft nach vorn rutscht.
 */
export function advanceTask(t: Pick<Item, 'start' | 'dom'>, every: Every): { start: string; end: string; dom?: number } {
  const monthly = EVERY_MONTHS[every] !== undefined;
  const anchor = monthly ? (t.dom ?? Number(t.start.slice(8, 10))) : undefined;
  const next = nextDue(t.start, every, anchor);
  return { start: next, end: next, dom: anchor && anchor > 28 ? anchor : undefined };
}

/** Ab diesem Tag steht eine Frist an (Ablaufdatum minus Vorlauf). */
const LEAD_MONTHS: Partial<Record<Lead, number>> = { '1m': 1, '3m': 3, '6m': 6, '1y': 12 };
export function remindFrom(due: string, lead: Lead): string {
  if (!isIso(due)) return due; // noch kein Datum gewählt (Formular) bzw. defekter Eintrag
  if (lead === '2w') return addDays(due, -14);
  const months = LEAD_MONTHS[lead];
  return months === undefined ? due : addMonths(due, -months); // unbekannter Vorlauf (neuere App-Version): wie ohne Vorlauf
}

/** Frist, die noch nicht ansteht: offen, mit Vorlauf, Erinnerung liegt in der Zukunft. Zählt nicht als „offen“. */
export const isDormant = (t: Item, today: string) => t.kind === 'task' && !t.done && !!t.lead && remindFrom(t.start, t.lead) > today;
/** Frist im Vorlauf: jetzt kümmern (z. B. Ausweis neu beantragen), aber noch nicht abgelaufen. */
export const isDueSoon = (t: Item, today: string) => t.kind === 'task' && !t.done && !!t.lead && remindFrom(t.start, t.lead) <= today && t.start >= today;
