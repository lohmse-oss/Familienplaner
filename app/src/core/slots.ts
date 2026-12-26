/**
 * Verfügbarkeits-basierte Slot-Vorschläge (cal.diy-inspiriert).
 * Findet Zeitfenster an einem Tag, in denen alle betroffenen Personen verfügbar sind
 * und keine bestehenden Termine mit Uhrzeit liegen.
 */
import type { Calendar, ParentState } from './calendar';
import { PARENTS, type Item, type PersonId } from './types';

export interface Slot {
  start: string; // HH:MM
  end: string; // HH:MM
}

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const toHM = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Ist eine Eltern-Person an diesem Tag verfügbar (nicht abwesend)? */
export const isAvailable = (s: ParentState): boolean => s.status === 'vacation' && !s.away || s.status === 'homeoffice' || s.status === 'free';

/** Belegte Zeitfenster durch Termine mit Uhrzeit an einem Tag. */
const busyRanges = (cal: Calendar, date: string): { start: number; end: number }[] => {
  const day = cal.day(date);
  return day.events
    .filter((e) => e.time)
    .map((e) => {
      const s = toMin(e.time!);
      const end = e.endTime ? toMin(e.endTime) : s + 60;
      return { start: s, end };
    });
};

/**
 * Freie Zeitfenster an einem Tag für die gegebenen Personen.
 * @param cal Kalender
 * @param date YYYY-MM-DD
 * @param persons betroffene Personen (Eltern werden auf Verfügbarkeit geprüft)
 * @param dayStart Beginn des Suchfensters (z. B. "07:00")
 * @param dayEnd Ende des Suchfensters (z. B. "20:00")
 * @param minSlot Mindestlänge eines Slots in Minuten
 */
export function freeSlots(
  cal: Calendar,
  date: string,
  persons: PersonId[],
  dayStart = '07:00',
  dayEnd = '20:00',
  minSlot = 30,
): Slot[] {
  const day = cal.day(date);
  const adults = persons.filter((p) => PARENTS.includes(p));

  // Wenn ein betroffener Erwachsener abwesend ist, gibt es keine gemeinsamen Slots
  for (const p of adults) {
    if (!isAvailable(day.parents[p])) return [];
  }

  const start = toMin(dayStart);
  const end = toMin(dayEnd);
  const busy = busyRanges(cal, date).filter((b) => b.start < end && b.end > start);

  // Freie Bereiche = Tagesfenster minus Belegt
  const free: { start: number; end: number }[] = [];
  let cursor = start;
  const sorted = [...busy].sort((a, b) => a.start - b.start);
  for (const b of sorted) {
    if (b.start > cursor) free.push({ start: cursor, end: Math.min(b.start, end) });
    cursor = Math.max(cursor, b.end);
  }
  if (cursor < end) free.push({ start: cursor, end });

  return free.filter((f) => f.end - f.start >= minSlot).map((f) => ({ start: toHM(f.start), end: toHM(f.end) }));
}

/** Kompakte Anzeige: „07:00–09:00, 10:00–12:00“ */
export const slotsText = (slots: Slot[]): string => slots.map((s) => `${s.start}–${s.end}`).join(', ');
