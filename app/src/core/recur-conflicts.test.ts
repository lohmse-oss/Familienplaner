import { describe, expect, it } from 'vitest';
import hd from '../data/holidays.json';
import { buildCalendar } from './calendar';
import { toIcs } from './ics';
import { validInvite, invitePayload } from './invite';
import { describeChange } from './describe';
import { dow } from './dates';
import type { HolidayData, Item } from './types';

const data = hd as HolidayData;
let n = 0;
const item = (p: Partial<Item> & Pick<Item, 'kind' | 'start'>): Item => ({
  id: `t${++n}`,
  updated: Date.now(),
  end: p.start,
  persons: [],
  ...p,
});

describe('Erweiterte Recurrence – matchesRecur', () => {
  it('weekly: gleicher Wochentag', () => {
    // 2027-01-04 ist ein Montag
    const it = item({ kind: 'event', start: '2027-01-04', recur: 'weekly' });
    const cal = buildCalendar([it], data);
    expect(cal.day('2027-01-04').events.length).toBe(1); // Montag
    expect(cal.day('2027-01-11').events.length).toBe(1); // nächster Montag
    expect(cal.day('2027-01-05').events.length).toBe(0); // Dienstag
  });

  it('2weeks: alle 2 Wochen am gleichen Wochentag', () => {
    const it = item({ kind: 'event', start: '2027-01-04', recur: '2weeks' });
    const cal = buildCalendar([it], data);
    expect(cal.day('2027-01-04').events.length).toBe(1); // Woche 0
    expect(cal.day('2027-01-11').events.length).toBe(0); // Woche 1
    expect(cal.day('2027-01-18').events.length).toBe(1); // Woche 2
    expect(cal.day('2027-01-25').events.length).toBe(0); // Woche 3
    expect(cal.day('2027-02-01').events.length).toBe(1); // Woche 4
  });

  it('monthly: gleicher Tag im Monat', () => {
    const it = item({ kind: 'event', start: '2027-01-15', recur: 'monthly' });
    const cal = buildCalendar([it], data);
    expect(cal.day('2027-01-15').events.length).toBe(1);
    expect(cal.day('2027-02-15').events.length).toBe(1);
    expect(cal.day('2027-03-15').events.length).toBe(1);
    expect(cal.day('2027-01-16').events.length).toBe(0);
  });

  it('monthly-last: letzter Wochentag des Monats', () => {
    // 2027-01-29 ist der letzte Freitag im Januar 2027
    const it = item({ kind: 'event', start: '2027-01-29', recur: 'monthly-last' });
    const cal = buildCalendar([it], data);
    expect(dow('2027-01-29')).toBe(4); // Freitag
    expect(cal.day('2027-01-29').events.length).toBe(1); // letzter Freitag Jan
    expect(cal.day('2027-02-26').events.length).toBe(1); // letzter Freitag Feb (26.2.2027 ist Freitag)
    expect(cal.day('2027-01-22').events.length).toBe(0); // vorletzter Freitag
  });

  it('monthly-nth: n-ter Wochentag des Monats', () => {
    // 2. Dienstag: 2027-01-12 ist der 2. Dienstag im Januar 2027
    const it = item({ kind: 'event', start: '2027-01-12', recur: 'monthly-nth', nth: 2 });
    const cal = buildCalendar([it], data);
    expect(dow('2027-01-12')).toBe(1); // Dienstag
    expect(cal.day('2027-01-12').events.length).toBe(1); // 2. Di Jan
    expect(cal.day('2027-02-09').events.length).toBe(1); // 2. Di Feb
    expect(cal.day('2027-01-05').events.length).toBe(0); // 1. Di Jan
    expect(cal.day('2027-01-19').events.length).toBe(0); // 3. Di Jan
  });

  it('monthly-nth mit nth=5 (letzter)', () => {
    const it = item({ kind: 'event', start: '2027-01-26', recur: 'monthly-nth', nth: 5 });
    const cal = buildCalendar([it], data);
    expect(dow('2027-01-26')).toBe(1); // Dienstag
    expect(cal.day('2027-01-26').events.length).toBe(1); // letzter Di Jan (26. ist der letzte Dienstag)
    expect(cal.day('2027-02-23').events.length).toBe(1); // letzter Di Feb
    expect(cal.day('2027-01-19').events.length).toBe(0); // vorletzter Di
  });

  it('quarterly: alle 3 Monate am selben Tag', () => {
    const it = item({ kind: 'event', start: '2027-01-15', recur: 'quarterly' });
    const cal = buildCalendar([it], data);
    expect(cal.day('2027-01-15').events.length).toBe(1);
    expect(cal.day('2027-02-15').events.length).toBe(0);
    expect(cal.day('2027-04-15').events.length).toBe(1);
    expect(cal.day('2027-07-15').events.length).toBe(1);
    expect(cal.day('2027-10-15').events.length).toBe(1);
  });

  it('yearly: gleicher Tag im Jahr', () => {
    const it = item({ kind: 'event', start: '2027-06-15', recur: 'yearly' });
    const cal = buildCalendar([it], data);
    expect(cal.day('2027-06-15').events.length).toBe(1);
    expect(cal.day('2028-06-15').events.length).toBe(1);
    expect(cal.day('2027-06-16').events.length).toBe(0);
  });
});

describe('ICS RRULE-Export', () => {
  it('weekly → RRULE:FREQ=WEEKLY', () => {
    const ics = toIcs({ uid: '1', title: 'Test', start: '2027-01-04', end: '2027-01-04', recur: 'weekly' });
    expect(ics).toContain('RRULE:FREQ=WEEKLY');
  });

  it('2weeks → RRULE:FREQ=WEEKLY;INTERVAL=2', () => {
    const ics = toIcs({ uid: '1', title: 'Test', start: '2027-01-04', end: '2027-01-04', recur: '2weeks' });
    expect(ics).toContain('RRULE:FREQ=WEEKLY;INTERVAL=2');
  });

  it('monthly-last → BYSETPOS=-1', () => {
    const ics = toIcs({ uid: '1', title: 'Test', start: '2027-01-29', end: '2027-01-29', recur: 'monthly-last' });
    expect(ics).toContain('BYSETPOS=-1');
    expect(ics).toContain('BYDAY=FR');
  });

  it('monthly-nth nth=2 → BYSETPOS=2', () => {
    const ics = toIcs({ uid: '1', title: 'Test', start: '2027-01-12', end: '2027-01-12', recur: 'monthly-nth', nth: 2 });
    expect(ics).toContain('BYSETPOS=2');
    expect(ics).toContain('BYDAY=TU');
  });

  it('monthly-nth nth=5 → BYSETPOS=-1 (letzter)', () => {
    const ics = toIcs({ uid: '1', title: 'Test', start: '2027-01-26', end: '2027-01-26', recur: 'monthly-nth', nth: 5 });
    expect(ics).toContain('BYSETPOS=-1');
  });

  it('quarterly → RRULE:FREQ=MONTHLY;INTERVAL=3', () => {
    const ics = toIcs({ uid: '1', title: 'Test', start: '2027-01-15', end: '2027-01-15', recur: 'quarterly' });
    expect(ics).toContain('RRULE:FREQ=MONTHLY;INTERVAL=3');
  });

  it('yearly → RRULE:FREQ=YEARLY', () => {
    const ics = toIcs({ uid: '1', title: 'Test', start: '2027-06-15', end: '2027-06-15', recur: 'yearly' });
    expect(ics).toContain('RRULE:FREQ=YEARLY');
  });
});

describe('Invite-Validierung mit neuen Recur-Typen', () => {
  const base = { to: 'test@example.com', item: { id: '1', start: '2027-01-04', end: '2027-01-04', persons: [] } };
  it('2weeks akzeptiert', () => {
    expect(validInvite({ ...base, item: { ...base.item, recur: '2weeks' } }).ok).toBe(true);
  });
  it('quarterly akzeptiert', () => {
    expect(validInvite({ ...base, item: { ...base.item, recur: 'quarterly' } }).ok).toBe(true);
  });
  it('yearly akzeptiert', () => {
    expect(validInvite({ ...base, item: { ...base.item, recur: 'yearly' } }).ok).toBe(true);
  });
  it('monthly-nth mit nth=3 akzeptiert', () => {
    expect(validInvite({ ...base, item: { ...base.item, recur: 'monthly-nth', nth: 3 } }).ok).toBe(true);
  });
  it('ungültiger recur abgelehnt', () => {
    expect(validInvite({ ...base, item: { ...base.item, recur: 'daily' as never } }).ok).toBe(false);
  });
  it('nth außerhalb 1-5 abgelehnt', () => {
    expect(validInvite({ ...base, item: { ...base.item, recur: 'monthly-nth', nth: 6 } }).ok).toBe(false);
    expect(validInvite({ ...base, item: { ...base.item, recur: 'monthly-nth', nth: 0 } }).ok).toBe(false);
  });
  it('invitePayload überträgt nth', () => {
    const it = item({ kind: 'event', start: '2027-01-12', recur: 'monthly-nth', nth: 2, persons: ['sebastian'] });
    const p = invitePayload(it, 'a@b.de', 'sebastian');
    expect(p.item.recur).toBe('monthly-nth');
    expect(p.item.nth).toBe(2);
  });
});

describe('describeChange mit Recurrence', () => {
  it('zeigt Wiederholungslabel im Text', () => {
    const it = item({ kind: 'event', title: 'Sport', start: '2027-01-04', recur: '2weeks', created: Date.now(), updated: Date.now() });
    const d = describeChange(it);
    expect(d?.text).toContain('alle 2 Wochen');
  });
  it('zeigt nth bei monthly-nth', () => {
    const it = item({ kind: 'event', title: 'Elternabend', start: '2027-01-12', recur: 'monthly-nth', nth: 2, created: Date.now(), updated: Date.now() });
    const d = describeChange(it);
    expect(d?.text).toContain('2.');
  });
});

describe('Konflikterkennung – zeitliche Überschneidungen', () => {
  const day = '2027-03-15'; // Montag, Arbeitstag
  it('keine Warnung bei nicht überlappenden Terminen', () => {
    const cal = buildCalendar([
      item({ kind: 'event', title: 'Arzt', start: day, time: '09:00', endTime: '10:00', persons: ['sebastian'] }),
      item({ kind: 'event', title: 'Zahnarzt', start: day, time: '11:00', endTime: '12:00', persons: ['betty'] }),
    ], data);
    const w = cal.day(day).warnings.filter((x) => x.startsWith('Überschneidung'));
    expect(w.length).toBe(0);
  });

  it('Warnung bei überlappenden Terminen', () => {
    const cal = buildCalendar([
      item({ kind: 'event', title: 'Arzt', start: day, time: '09:00', endTime: '10:30', persons: ['sebastian'] }),
      item({ kind: 'event', title: 'Zahnarzt', start: day, time: '10:00', endTime: '11:00', persons: ['betty'] }),
    ], data);
    const w = cal.day(day).warnings.filter((x) => x.startsWith('Überschneidung'));
    expect(w.length).toBe(1);
    expect(w[0]).toContain('Arzt');
    expect(w[0]).toContain('Zahnarzt');
  });

  it('Warnung bei exakt gleicher Zeit', () => {
    const cal = buildCalendar([
      item({ kind: 'event', title: 'A', start: day, time: '14:00', persons: ['sebastian'] }),
      item({ kind: 'event', title: 'B', start: day, time: '14:00', persons: ['betty'] }),
    ], data);
    const w = cal.day(day).warnings.filter((x) => x.startsWith('Überschneidung'));
    expect(w.length).toBe(1);
  });

  it('keine Warnung bei angrenzenden Terminen (10:00–11:00 und 11:00–12:00)', () => {
    const cal = buildCalendar([
      item({ kind: 'event', title: 'A', start: day, time: '10:00', endTime: '11:00', persons: ['sebastian'] }),
      item({ kind: 'event', title: 'B', start: day, time: '11:00', endTime: '12:00', persons: ['betty'] }),
    ], data);
    const w = cal.day(day).warnings.filter((x) => x.startsWith('Überschneidung'));
    expect(w.length).toBe(0);
  });

  it('Termine ohne Uhrzeit werden nicht geprüft', () => {
    const cal = buildCalendar([
      item({ kind: 'event', title: 'Ganztägig A', start: day, persons: ['sebastian'] }),
      item({ kind: 'event', title: 'Ganztägig B', start: day, persons: ['betty'] }),
    ], data);
    const w = cal.day(day).warnings.filter((x) => x.startsWith('Überschneidung'));
    expect(w.length).toBe(0);
  });

  it('drei Termine, zwei kollidieren → eine Warnung', () => {
    const cal = buildCalendar([
      item({ kind: 'event', title: 'A', start: day, time: '09:00', endTime: '10:00', persons: ['sebastian'] }),
      item({ kind: 'event', title: 'B', start: day, time: '09:30', endTime: '10:30', persons: ['betty'] }),
      item({ kind: 'event', title: 'C', start: day, time: '14:00', endTime: '15:00', persons: ['sebastian'] }),
    ], data);
    const w = cal.day(day).warnings.filter((x) => x.startsWith('Überschneidung'));
    expect(w.length).toBe(1);
  });
});
