import { describe, expect, it } from 'vitest';
import hd from '../data/holidays.json';
import { buildCalendar } from './calendar';
import { freeSlots, isAvailable, slotsText } from './slots';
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

describe('isAvailable', () => {
  it('Urlaub zuhause = verfügbar', () => {
    expect(isAvailable({ status: 'vacation', away: false })).toBe(true);
  });
  it('Urlaub verreist = nicht verfügbar', () => {
    expect(isAvailable({ status: 'vacation', away: true })).toBe(false);
  });
  it('Homeoffice = verfügbar', () => {
    expect(isAvailable({ status: 'homeoffice', away: false })).toBe(true);
  });
  it('Büro = nicht verfügbar', () => {
    expect(isAvailable({ status: 'office', away: false })).toBe(false);
  });
  it('Dienstreise = nicht verfügbar', () => {
    expect(isAvailable({ status: 'trip', away: true })).toBe(false);
  });
  it('frei (Wochenende/Feiertag) = verfügbar', () => {
    expect(isAvailable({ status: 'free', away: false })).toBe(true);
  });
});

describe('freeSlots', () => {
  const day = '2027-03-15'; // Montag, Arbeitstag, kein Feiertag

  it('keine Einschränkung → ganzes Fenster frei (Homeoffice)', () => {
    const cal = buildCalendar([
      item({ kind: 'presence', mode: 'homeoffice', persons: ['sebastian', 'betty'], start: day }),
    ], data);
    const slots = freeSlots(cal, day, ['sebastian', 'betty'], '08:00', '18:00');
    expect(slots).toEqual([{ start: '08:00', end: '18:00' }]);
  });

  it('bestehender Termin blockiert Zeitfenster', () => {
    const cal = buildCalendar([
      item({ kind: 'presence', mode: 'homeoffice', persons: ['sebastian'], start: day }),
      item({ kind: 'event', title: 'Arzt', start: day, time: '10:00', endTime: '11:00', persons: ['sebastian'] }),
    ], data);
    const slots = freeSlots(cal, day, ['sebastian'], '08:00', '18:00');
    expect(slots).toEqual([
      { start: '08:00', end: '10:00' },
      { start: '11:00', end: '18:00' },
    ]);
  });

  it('Elternteil im Büro → keine Slots', () => {
    const cal = buildCalendar([], data); // Default = Büro an Arbeitstag
    const slots = freeSlots(cal, day, ['sebastian'], '08:00', '18:00');
    expect(slots).toEqual([]);
  });

  it('Elternteil im Homeoffice → Slots verfügbar', () => {
    const cal = buildCalendar([
      item({ kind: 'presence', mode: 'homeoffice', persons: ['sebastian'], start: day }),
    ], data);
    const slots = freeSlots(cal, day, ['sebastian'], '08:00', '18:00');
    expect(slots.length).toBe(1);
    expect(slots[0].start).toBe('08:00');
  });

  it('Elternteil im Urlaub zuhause → Slots verfügbar', () => {
    const cal = buildCalendar([
      item({ kind: 'presence', mode: 'vacation', persons: ['betty'], start: day, end: day }),
    ], data);
    const slots = freeSlots(cal, day, ['betty'], '08:00', '18:00');
    expect(slots.length).toBeGreaterThan(0);
  });

  it('Elternteil verreist → keine Slots', () => {
    const cal = buildCalendar([
      item({ kind: 'presence', mode: 'vacation', persons: ['sebastian'], start: day, end: day, away: true }),
    ], data);
    const slots = freeSlots(cal, day, ['sebastian'], '08:00', '18:00');
    expect(slots).toEqual([]);
  });

  it('zwei Termine erzeugen drei freie Bereiche', () => {
    const cal = buildCalendar([
      item({ kind: 'event', title: 'A', start: day, time: '09:00', endTime: '10:00', persons: ['sebastian'] }),
      item({ kind: 'event', title: 'B', start: day, time: '14:00', endTime: '15:00', persons: ['betty'] }),
      item({ kind: 'presence', mode: 'homeoffice', persons: ['sebastian', 'betty'], start: day }),
    ], data);
    const slots = freeSlots(cal, day, ['sebastian', 'betty'], '08:00', '18:00');
    expect(slots).toEqual([
      { start: '08:00', end: '09:00' },
      { start: '10:00', end: '14:00' },
      { start: '15:00', end: '18:00' },
    ]);
  });

  it('zu kurze Slots werden gefiltert (minSlot)', () => {
    const cal = buildCalendar([
      item({ kind: 'event', title: 'A', start: day, time: '09:00', endTime: '09:15', persons: ['sebastian'] }),
      item({ kind: 'presence', mode: 'homeoffice', persons: ['sebastian'], start: day }),
    ], data);
    const slots = freeSlots(cal, day, ['sebastian'], '08:00', '10:00', 30);
    // 08:00–09:00 (60 min, ok), 09:15–10:00 (45 min, ok) – beide >= 30
    expect(slots.length).toBe(2);
    const slotsShort = freeSlots(cal, day, ['sebastian'], '08:00', '10:00', 50);
    // nur 08:00–09:00 (60 min >= 50), 09:15–10:00 (45 min < 50) → 1 Slot
    expect(slotsShort.length).toBe(1);
  });

  it('Kinder als persons werden ignoriert (nur Eltern zählen)', () => {
    const cal = buildCalendar([], data);
    const slots = freeSlots(cal, day, ['ida'], '08:00', '18:00');
    expect(slots.length).toBe(1); // Ida ist Kind → keine Verfügbarkeitsprüfung
  });

  it('slotsText formatiert', () => {
    expect(slotsText([{ start: '08:00', end: '10:00' }, { start: '14:00', end: '16:00' }])).toBe('08:00–10:00, 14:00–16:00');
    expect(slotsText([])).toBe('');
  });
});
