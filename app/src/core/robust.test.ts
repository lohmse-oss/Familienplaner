/**
 * Robustheit gegen defekte Daten (siehe TESTSTRATEGIE.md, Zuverlässigkeit): Einträge kommen auch vom Server, vom
 * Partnerhandy mit anderer App-Version und aus dem ICS-Import. Kein einzelnes kaputtes Feld darf die App einfrieren
 * oder jedes Zeichnen scheitern lassen.
 */
import { describe, expect, it } from 'vitest';
import hd from '../data/holidays.json';
import { agenda } from './agenda';
import { buildCalendar } from './calendar';
import { addDays, isIso, range, RANGE_MAX_DAYS } from './dates';
import { annotateChanges } from './describe';
import { dropMissing, pruneTombstones, TOMBSTONE_KEEP_MS } from './housekeeping';
import { nextFreeMealDay } from './meals';
import { advanceTask, daysInMonth, isDormant, matchesMonthly, nextDue, remindFrom } from './recur';
import { sanitizeHolidayData, sanitizeItem, sanitizeItems } from './sanitize';
import { ownerNames, personName, type HolidayData, type Item, type Lead } from './types';
import { buildWidgetData } from './widget';
import { parseLink } from '../links';

const data = hd as HolidayData;
const raw = (p: Record<string, unknown>) => ({ id: `r${Math.random()}`, kind: 'event', updated: 1, start: '2027-03-10', end: '2027-03-10', persons: [], ...p });

describe('Datumsrechnung mit ungültigen Werten', () => {
  it('isIso erkennt nur echte Kalendertage', () => {
    expect(isIso('2027-02-28')).toBe(true);
    for (const bad of ['', '2026-13-41', '2027-02-30', '9999-99-99', 'NaN', '2027-3-1', '2026-12-24T00:00:00', undefined, null, 20270101]) expect(isIso(bad)).toBe(false);
  });

  it('addDays wirft nicht und lässt Unsinn unverändert', () => {
    expect(addDays('', 1)).toBe('');
    expect(addDays('2026-13-41', -14)).toBe('2026-13-41');
    expect(addDays('2027-12-31', 1)).toBe('2028-01-01');
  });

  it('range endet immer: ungültig, vertauscht, absurd lang', () => {
    expect([...range('', '2027-01-05')]).toEqual([]);
    expect([...range('2027-01-01', 'NaN')]).toEqual([]);
    expect([...range('2027-01-01', '9999-99-99')]).toEqual([]);
    expect([...range('2027-01-05', '2027-01-01')]).toEqual([]);
    expect([...range('2027-01-01', '2027-01-03')]).toEqual(['2027-01-01', '2027-01-02', '2027-01-03']);
    expect([...range('2027-01-01', '9999-12-31')]).toHaveLength(RANGE_MAX_DAYS + 1); // gedeckelt statt endlos
  });

  it('Fristen: leeres Datum (Formular vor der Datumswahl) und unbekannter Vorlauf', () => {
    expect(remindFrom('', '2w')).toBe('');
    expect(remindFrom('2027-06-15', '2w')).toBe('2027-06-01');
    expect(remindFrom('2027-06-15', '9m' as Lead)).toBe('2027-06-15'); // neuere App-Version: wie ohne Vorlauf
    expect(isDormant({ kind: 'task', lead: '9m', start: '2027-06-15' } as unknown as Item, '2027-06-20')).toBe(false); // bleibt nicht ewig „vorgemerkt“
  });

  it('nächster freier Mahlzeiten-Tag endet auch bei unsinnigem Start', () => {
    expect(nextFreeMealDay([], 'kaputt')).toBe('kaputt');
  });
});

describe('Kalender mit defekten Einträgen', () => {
  const junk = [
    raw({ start: '' }),
    raw({ start: '2026-13-41', end: '2026-13-41' }),
    raw({ end: '9999-99-99' }),
    raw({ end: 'undefined' }),
    raw({ kind: 'presence', mode: 'vacation', persons: undefined }),
    raw({ kind: 'cover', persons: null }),
    raw({ kind: 'birthday', start: undefined }),
    raw({ persons: ['oma'], owner: 'opa', owners: ['opa', 'betty'] }),
    raw({ kind: 'task', ask: { from: 'x', to: 'y', state: 'open', at: 1 }, by: 'niemand' }),
    raw({ kind: 'event', recur: 'weekly', end: '' }),
    null,
    'text',
    { kind: 'event' },
  ];

  it('säubern: Personen, Zuständige, Anfragen – Unbrauchbares fällt weg', () => {
    const items = sanitizeItems(junk);
    expect(items).toHaveLength(10); // null, 'text' und der Eintrag ohne id fallen weg
    expect(items.every((i) => Array.isArray(i.persons) && typeof i.start === 'string' && typeof i.end === 'string')).toBe(true);
    const multi = items[7];
    expect(multi.persons).toEqual([]);
    expect(multi.owner).toBe('betty'); // einzige bekannte Zuständige rückt nach
    expect(multi.owners).toBeUndefined();
    expect(items[8].ask).toBeUndefined();
    expect(items[8].by).toBeUndefined();
    expect(sanitizeItems('kaputt')).toEqual([]);
    expect(sanitizeItem({ id: 'a', kind: 'list', title: 5, updated: 'x' })).toMatchObject({ title: '5', updated: 0, persons: [], start: '', end: '' });
    expect(sanitizeItem({ id: 'b', kind: 'event', start: '2027-01-01', owners: ['sebastian', 'betty'], onlyFor: 'x', ask: { from: 'betty', to: 'sebastian', state: 'open', at: 1 } })).toMatchObject({ end: '2027-01-01', owner: 'sebastian', owners: ['sebastian', 'betty'], ask: { state: 'open' } });
  });

  it('Kalender, Wochenliste und Widget-Daten bauen ohne Ausnahme – gute Einträge bleiben sichtbar', () => {
    const good = raw({ id: 'gut', title: 'Zahnarzt', start: '2027-03-10', end: '2027-03-10' }) as unknown as Item;
    const cal = buildCalendar([...sanitizeItems(junk), good], data);
    expect(cal.day('2027-03-10').events.some((e) => e.id === 'gut')).toBe(true);
    expect(() => agenda(cal, '2027-03-08', '2027-03-14')).not.toThrow();
    expect(() => buildWidgetData(cal, '2027-03-09', new Date(2027, 2, 9, 8, 0))).not.toThrow();
    // ungültiges Ende zählt als eintägig, ungültiger Start gar nicht
    expect(cal.day('2027-03-10').events).toHaveLength(5); // gut + zwei mit kaputtem Ende + der mit unbekannten Personen + erstes Vorkommen der Serie
    expect(cal.day('2027-03-11').events.filter((e) => !e.recur)).toHaveLength(0);
  });

  it('selbst ungesäuberte Einträge und kaputte Feriendaten stoppen den Aufbau nicht', () => {
    expect(() => buildCalendar([raw({ start: '' }), raw({ end: '9999-99-99' })] as unknown as Item[], { ...data, holidays: [{ name: 'x', start: '2027-01-01', end: '9999-99-99' }], school: undefined } as unknown as HolidayData)).not.toThrow();
    expect(sanitizeHolidayData(null)).toBeNull();
    expect(sanitizeHolidayData({ holidays: [], school: [] })).toBeNull();
    expect(sanitizeHolidayData({ holidays: [{ name: 'Neujahr', start: '2027-01-01', end: '2027-01-01' }] })).toBeNull(); // school fehlt
    expect(sanitizeHolidayData({ source: 'q', fetchedAt: '2027-01-01', holidays: [{ name: 'Neujahr', start: '2027-01-01', end: '2027-01-01' }, { name: 'kaputt', start: '2026-12-24T00:00:00', end: 'x' }], school: [{ name: 5 }] })).toEqual({
      source: 'q',
      fetchedAt: '2027-01-01',
      holidays: [{ name: 'Neujahr', start: '2027-01-01', end: '2027-01-01' }],
      school: [],
    });
  });

  it('unbekannte Personen-Kennung wird angezeigt statt abzustürzen', () => {
    expect(personName('betty')).toBe('Betty');
    expect(personName('oma')).toBe('oma');
    expect(ownerNames({ owner: 'oma' as never })).toBe('oma');
    // Server-Seite: ein unlesbarer Eintrag bricht die Aufbereitung nicht ab
    const out = annotateChanges([{ id: 'x', kind: 'task', updated: 5, created: 5, start: '2027-01-01', end: '2027-01-01', persons: undefined, ask: { from: 'x', to: 'y', state: 'open', at: 1 } } as unknown as Item]);
    expect(out).toHaveLength(1);
  });
});

describe('Serientermine', () => {
  const serie = (p: Partial<Item>) => ({ id: 's', kind: 'event', updated: 1, persons: [], title: 'Turnen', recur: 'weekly', start: '2025-10-01', end: '2025-10-01', ...p }) as Item;

  it('ohne Enddatum laufen sie unbegrenzt weiter (früher: nach 400 Tagen verschwunden)', () => {
    const cal = buildCalendar([serie({})], data);
    expect(cal.day('2025-10-01').events).toHaveLength(1);
    expect(cal.day('2026-12-30').events).toHaveLength(1); // 65 Wochen später, ebenfalls Mittwoch
    expect(cal.day('2030-01-02').events).toHaveLength(1);
    expect(cal.day('2026-12-29').events).toHaveLength(0);
    expect(cal.day('2025-09-24').events).toHaveLength(0); // vor dem ersten Vorkommen
  });

  it('mit Enddatum enden sie dort; monatlich trifft den Tag im Monat', () => {
    const cal = buildCalendar([serie({ end: '2025-10-15' }), serie({ id: 'm', recur: 'monthly', start: '2026-01-15', end: '2026-01-15' })], data);
    expect(cal.day('2025-10-15').events).toHaveLength(1);
    expect(cal.day('2025-10-22').events).toHaveLength(0);
    expect(cal.day('2027-06-15').events.map((e) => e.id)).toEqual(['m']);
  });
});

describe('Direktlinks', () => {
  it('„+“ im Widget öffnet die Auswahl; unmögliche Tage werden abgewiesen', () => {
    expect(parseLink('de.familie.planer://new')).toEqual({ type: 'pick' });
    expect(parseLink('de.familie.planer://new/task')).toEqual({ type: 'new', what: 'task' });
    expect(parseLink('de.familie.planer://day/2026-13-41')).toBeNull();
    expect(parseLink('de.familie.planer://day/2027-07-12')).toEqual({ type: 'day', date: '2027-07-12' });
  });
});

describe('Aufräumen gelöschter Einträge', () => {
  const DAY = 86_400_000;
  const now = Date.UTC(2027, 2, 15);
  const it0 = (id: string, updated: number, deleted = false): Item => ({ id, kind: 'event', start: '2027-03-10', end: '2027-03-10', persons: [], updated, ...(deleted ? { deleted: true } : {}) });

  it('alte, abgeglichene Löschungen werden vergessen – junge, offene und aktive Einträge bleiben', () => {
    const items = [it0('alt', now - 201 * DAY, true), it0('grenze', now - 199 * DAY, true), it0('offen', now - 400 * DAY, true), it0('aktiv', now - 900 * DAY)];
    expect(pruneTombstones(items, new Set(['offen']), now).map((i) => i.id)).toEqual(['grenze', 'offen', 'aktiv']);
    expect(TOMBSTONE_KEEP_MS).toBeGreaterThan(180 * DAY); // der Server (180 Tage) räumt zuerst auf
  });

  it('vollständiger Stand: nur Altes, Abgeglichenes, das der Server nicht mehr hat, fällt weg', () => {
    const items = [it0('da', 1), it0('weg', 1), it0('offen', 1), it0('neu', 100)];
    expect(dropMissing(items, new Set(['da']), new Set(['offen']), 50).map((i) => i.id)).toEqual(['da', 'offen', 'neu']);
  });
});

describe('Monatsrhythmus am 29.–31.', () => {
  it('monatliche Serie am 31. fällt in kürzeren Monaten auf den letzten Tag (statt auszufallen)', () => {
    const cal = buildCalendar([{ id: 's', kind: 'event', title: 'Miete', recur: 'monthly', start: '2027-01-31', end: '2027-01-31', persons: [], updated: 1 }], data);
    const on = (d: string) => cal.day(d).events.some((e) => e.id === 's');
    expect(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30', '2028-02-29'].map(on)).toEqual([true, true, true, true, true]);
    expect(['2027-02-27', '2027-03-30', '2027-04-29', '2027-03-28', '2028-02-28'].map(on)).toEqual([false, false, false, false, false]);
    // „jeden 30.“: nur der Februar weicht aus
    expect(matchesMonthly('2027-01-30', '2027-02-28')).toBe(true);
    expect(matchesMonthly('2027-01-30', '2027-03-31')).toBe(false);
    expect(matchesMonthly('2027-01-15', '2027-02-15')).toBe(true);
    expect(daysInMonth('2028-02-10')).toBe(29);
  });

  it('monatliche Aufgabe am 31. rutscht nach dem Februar nicht dauerhaft auf den 28.', () => {
    let t: { start: string; dom?: number } = { start: '2027-01-31' };
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) {
      t = advanceTask(t, 'month');
      seen.push(t.start);
    }
    expect(seen).toEqual(['2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31']);
    expect(t.dom).toBe(31);
    // normale Tage brauchen keinen gemerkten Monatstag, Wochenrhythmen sowieso nicht
    expect(advanceTask({ start: '2027-01-15' }, 'month')).toEqual({ start: '2027-02-15', end: '2027-02-15', dom: undefined });
    expect(advanceTask({ start: '2027-01-31' }, 'week')).toEqual({ start: '2027-02-07', end: '2027-02-07', dom: undefined });
    expect(advanceTask({ start: '2027-11-30', dom: 30 }, 'quarter').start).toBe('2028-02-29');
    expect(advanceTask({ start: '2028-02-29', dom: 30 }, 'quarter').start).toBe('2028-05-30');
    expect(nextDue('2028-02-29', 'year', 29)).toBe('2029-02-28');
    expect(nextDue('2027-02-28', 'month', 31)).toBe('2027-03-31');
  });

  it('gemerkter Monatstag wird beim Laden geprüft', () => {
    const base = { id: 'x', kind: 'task', start: '2027-02-28', end: '2027-02-28', persons: [], updated: 1 };
    expect(sanitizeItem({ ...base, dom: 31 })!.dom).toBe(31);
    expect(sanitizeItem({ ...base, dom: 45 })!.dom).toBeUndefined();
    expect(sanitizeItem({ ...base, dom: '31' })!.dom).toBeUndefined();
  });
});
