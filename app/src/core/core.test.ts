import { describe, expect, it } from 'vitest';
import hd from '../data/holidays.json';
import { findBridges } from './bridges';
import { buildCalendar, dayTag, evText, isMultiDay } from './calendar';
import { addDays, ageOn, contiguousRuns, dayOfYear, dow, isoWeek, maskDateDigits, parseUserDate, planningYear, weekStart } from './dates';
import { annotateChanges, describeChange } from './describe';
import { marksOf } from './layers';
import { relevant } from './filter';
import { openNoteCount } from './notes';
import { search, parseDateQuery } from './search';
import { parseLink } from '../links';
import { buildWidgetData, widgetPlan } from './widget';
import { agenda, weekWindow } from './agenda';
import { overview } from './overview';
import { isDormant, isDueSoon, nextDue, remindFrom } from './recur';
import { bridgeTips, bridgeYear } from './tips';
import { gapRuns, nextGap } from './gaps';
import { parseIcs, toIcs } from './ics';
import { EMAIL_RE, inviteMail, invitePayload, validInvite, whenText } from './invite';
import { planPresence } from './presence';
import { ALL_NOTICE_CATS, DEFAULT_NOTICE_PREFS, LEAD_CHOICES, buildNotices, leadDays, normalizeNoticePrefs, type LeadChoice, type NoticeCat } from './notify';
import { budget, vacationReport } from './report';
import { doneMeals, mealOn, nextFreeMealDay, overdueMeals, plannedMeals, poolMeals, swapMeals } from './meals';
import { ownerNames, ownersOf, PERSONS, withOwners, type HolidayData, type Item, type PersonId } from './types';
import { groupShop, guessShopCat, learnedShopCat, parseShop, shopText } from './shop';
import { ingredientsOf, parseIngredients } from './meals';

const data = hd as HolidayData;
let n = 0;
const item = (p: Partial<Item> & Pick<Item, 'kind' | 'start'>): Item => ({
  id: `t${n++}`,
  updated: 1,
  end: p.start,
  persons: [],
  ...p,
});
const vac = (person: PersonId, start: string, end: string, extra: Partial<Item> = {}) =>
  item({ kind: 'presence', mode: 'vacation', persons: [person], start, end, ...extra });

describe('Datum', () => {
  it('Wochentag, Wochenanfang, Kalenderwoche', () => {
    expect(dow('2027-05-06')).toBe(3); // Do
    expect(weekStart('2027-05-06')).toBe('2027-05-03');
    expect(isoWeek('2027-01-04')).toBe(1);
    expect(isoWeek('2026-12-31')).toBe(53);
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
  });
  it('Planungsjahr ist das Folgejahr', () => expect(planningYear('2026-11-14')).toBe(2027));
});

describe('Feiertage & Ferien Sachsen 2027', () => {
  const cal = buildCalendar([], data);
  it('kennt Reformationstag und Buß- und Bettag', () => {
    expect(cal.holiday('2027-10-31')).toBe('Reformationstag');
    expect(cal.holiday('2027-11-17')).toBe('Buß- und Bettag');
  });
  it('Ida hat in den Sommerferien Betreuungsbedarf, Irma nicht', () => {
    const d = cal.day('2027-07-14');
    expect(d.needs.map((x) => x.child)).toEqual(['ida']);
    expect(d.coverage).toBe('gap'); // beide im Büro
  });
  it('am Wochenende und Feiertag kein Betreuungsbedarf', () => {
    expect(cal.day('2027-07-17').needs).toHaveLength(0); // Samstag
    expect(cal.day('2027-03-29').needs).toHaveLength(0); // Ostermontag in den Osterferien
  });
});

describe('Betreuungs-Ampel', () => {
  const day = '2027-07-14';
  it('Homeoffice → gelb', () => {
    const cal = buildCalendar([item({ kind: 'presence', mode: 'homeoffice', persons: ['betty'], start: day })], data);
    expect(cal.day(day).coverage).toBe('maybe');
  });
  it('Urlaub zu Hause → grün, verreist ohne Kind → rot', () => {
    expect(buildCalendar([vac('betty', day, day)], data).day(day).coverage).toBe('ok');
    expect(buildCalendar([vac('betty', day, day, { away: true })], data).day(day).coverage).toBe('gap');
  });
  it('Dienstreise zählt nicht als verfügbar', () => {
    const cal = buildCalendar([item({ kind: 'presence', mode: 'trip', persons: ['sebastian'], start: day })], data);
    expect(cal.day(day).coverage).toBe('gap');
  });
  it('Familienurlaub (Kind dabei) → kein Betreuungsbedarf', () => {
    const cal = buildCalendar([vac('betty', day, day, { persons: ['betty', 'sebastian', 'ida', 'irma'], away: true })], data);
    expect(cal.day(day).needs).toHaveLength(0);
    expect(cal.day(day).coverage).toBe('none');
  });
  it('Betreuung durch Oma löst rote Tage', () => {
    const cal = buildCalendar([item({ kind: 'cover', title: 'Oma', persons: ['ida'], start: day })], data);
    expect(cal.day(day).coverage).toBe('ok');
  });
  it('Schließtage kommen aus manuellen Einträgen (Kita/Schule gleichartig)', () => {
    const cal = buildCalendar([item({ kind: 'care', title: 'Schließtag Kita', persons: ['irma'], start: '2027-03-10' })], data);
    const d = cal.day('2027-03-10');
    expect(d.needs).toEqual([{ child: 'irma', reason: 'Schließtag Kita' }]);
    expect(d.coverage).toBe('gap');
  });
  it('Termin ohne Zuständigen / Zuständiger nicht vor Ort', () => {
    const cal = buildCalendar(
      [
        item({ kind: 'event', sub: 'arzt', title: 'Kinderarzt', persons: ['irma'], start: '2027-03-10', owner: 'betty' }),
        item({ kind: 'presence', mode: 'trip', persons: ['betty'], start: '2027-03-10' }),
      ],
      data,
    );
    expect(cal.day('2027-03-10').warnings[0]).toContain('Betty ist nicht vor Ort');
  });
  it('gelöschte Einträge zählen nicht', () => {
    const cal = buildCalendar([{ ...vac('betty', day, day), deleted: true }], data);
    expect(cal.day(day).coverage).toBe('gap');
  });
});

describe('Brückentage 2027', () => {
  const cal = buildCalendar([], data);
  const bridges = findBridges(cal, 2027);
  it('Christi Himmelfahrt (Do 6.5.) → Fr 7.5. = 4 Tage für 1 Urlaubstag; Ida ohnehin frei', () => {
    const b = bridges.find((x) => x.gapStart === '2027-05-07' && x.gapEnd === '2027-05-07')!;
    expect(b).toBeTruthy();
    expect(b.total).toBe(4);
    expect(b.idaFree).toBe(1);
  });
  it('liefert keine reinen Wochenend-Lücken', () => {
    expect(bridges.every((b) => b.days >= 1 && b.days <= 4)).toBe(true);
    expect(bridges.every((b) => b.holidays.length > 0)).toBe(true);
  });
});

describe('Urlaubsübersicht', () => {
  it('fasst Urlaub über Wochenende zusammen und zählt nur Arbeitstage', () => {
    const cal = buildCalendar(
      [
        vac('betty', '2027-03-01', '2027-03-05', { title: 'Skifahren' }),
        vac('betty', '2027-03-08', '2027-03-09'), // direkt anschließend (Wochenende dazwischen)
        vac('betty', '2027-04-14', '2027-04-14'),
        item({ kind: 'config', id: 'config:betty:2027', start: '2027-01-01', entitlement: 30 }),
      ],
      data,
    );
    const r = vacationReport(cal, 'betty', 2027);
    expect(r.periods.map((p) => [p.start, p.end, p.workdays])).toEqual([
      ['2027-03-01', '2027-03-09', 7],
      ['2027-04-14', '2027-04-14', 1],
    ]);
    expect(r.used).toBe(8);
    expect(r.rest).toBe(22);
    expect(r.periods[0].titles).toEqual(['Skifahren']);
  });
  it('Feiertag mitten im Urlaub wird nicht als Urlaubstag gezählt', () => {
    const cal = buildCalendar([vac('sebastian', '2027-05-03', '2027-05-07')], data); // 6.5. Himmelfahrt
    expect(vacationReport(cal, 'sebastian', 2027).used).toBe(4);
  });
});

describe('Benachrichtigungen', () => {
  const day = (iso: string, hhmm = '00:00') => new Date(`${iso}T${hhmm}:00`);
  it('warnt 14 und 3 Tage vor ungeklärter Betreuung, Wochenvorschau am Sonntag', () => {
    const cal = buildCalendar([item({ kind: 'event', sub: 'arzt', title: 'Kinderarzt', persons: ['irma'], start: '2027-07-14', time: '15:30' })], data);
    const notices = buildNotices(cal, day('2027-06-20'), '2027-06-20');
    const at = (n: { at: Date }) => `${n.at.getFullYear()}-${String(n.at.getMonth() + 1).padStart(2, '0')}-${String(n.at.getDate()).padStart(2, '0')} ${String(n.at.getHours()).padStart(2, '0')}:${String(n.at.getMinutes()).padStart(2, '0')}`;
    const gap = notices.filter((n) => n.title.startsWith('Betreuung'));
    expect(gap.map(at)).toEqual(['2027-06-28 09:00', '2027-07-09 09:00']);
    expect(gap[0].body).toContain('Ida');
    expect(notices.some((n) => n.title.startsWith('Wochenvorschau') && at(n) === '2027-06-27 18:00')).toBe(true);
    const arzt = notices.filter((n) => n.body.includes('Kinderarzt'));
    expect(arzt.some((n) => at(n) === '2027-07-14 14:30' && n.body.includes('niemand zuständig'))).toBe(true);
  });
  it('plant nichts in der Vergangenheit', () => {
    const cal = buildCalendar([], data);
    const notices = buildNotices(cal, day('2027-07-10'), '2027-07-10');
    expect(notices.every((n) => n.at.getTime() > day('2027-07-10').getTime())).toBe(true);
  });
  it('Kategorien abschaltbar: vacation/week ausblenden', () => {
    const cal = buildCalendar(
      [vac('betty', '2027-03-01', '2027-03-12'), item({ kind: 'config', id: 'config:betty:2027', start: '2027-01-01', entitlement: 5 })],
      data,
    );
    const all = buildNotices(cal, day('2027-06-01', '08:00'), '2027-06-01');
    expect(all.some((n) => n.title.includes('Urlaubskonto'))).toBe(true);
    expect(all.some((n) => n.title.startsWith('Wochenvorschau'))).toBe(true);
    const off = buildNotices(cal, day('2027-06-01', '08:00'), '2027-06-01', { ...ALL_NOTICE_CATS, vacation: false, week: false });
    expect(off.some((n) => n.title.includes('Urlaubskonto'))).toBe(false);
    expect(off.some((n) => n.title.startsWith('Wochenvorschau'))).toBe(false);
    expect(off.length).toBeGreaterThan(0); // Rest bleibt geplant
  });
  const at = (n: { at: Date }) => `${n.at.getFullYear()}-${String(n.at.getMonth() + 1).padStart(2, '0')}-${String(n.at.getDate()).padStart(2, '0')} ${String(n.at.getHours()).padStart(2, '0')}:${String(n.at.getMinutes()).padStart(2, '0')}`;
  const prefs = (lead: Partial<Record<NoticeCat, LeadChoice>> = {}, extra: Partial<typeof DEFAULT_NOTICE_PREFS> = {}) => ({
    ...DEFAULT_NOTICE_PREFS,
    ...extra,
    lead: { ...DEFAULT_NOTICE_PREFS.lead, ...lead },
  });
  it('Vorlauf Termine: einheitliche Auswahl (Default 1 Tag + 1 Std., 1 Std., Am Tag)', () => {
    const cal = buildCalendar([item({ kind: 'event', sub: 'arzt', title: 'Kinderarzt', persons: ['irma'], start: '2027-07-14', time: '15:30' })], data);
    const dflt = buildNotices(cal, day('2027-06-20'), '2027-06-20');
    expect(dflt.some((n) => n.title === 'Morgen' && at(n) === '2027-07-13 18:00' && n.body.includes('Kinderarzt'))).toBe(true);
    expect(dflt.some((n) => n.title === 'In 1 Stunde' && at(n) === '2027-07-14 14:30')).toBe(true);
    const d3 = buildNotices(cal, day('2027-06-20'), '2027-06-20', ALL_NOTICE_CATS, prefs({ events: '3d' }));
    expect(d3.some((n) => n.title === 'In 3 Tagen' && at(n) === '2027-07-11 18:00')).toBe(true);
    expect(d3.some((n) => n.title === 'Morgen')).toBe(false);
    expect(d3.some((n) => n.title === 'In 1 Stunde')).toBe(true); // timed: zusätzlich 1 Std. vorher
    const h1 = buildNotices(cal, day('2027-06-20'), '2027-06-20', ALL_NOTICE_CATS, prefs({ events: '1h' }));
    expect(h1.some((n) => n.title === 'In 1 Stunde' && n.body.includes('Kinderarzt'))).toBe(true);
    expect(h1.some((n) => n.body.includes('Kinderarzt') && at(n) === '2027-07-13 18:00')).toBe(false);
    const d0 = buildNotices(cal, day('2027-06-20'), '2027-06-20', ALL_NOTICE_CATS, prefs({ events: 'day' }));
    expect(d0.some((n) => n.title === 'Heute Termin' && at(n) === '2027-07-14 15:30')).toBe(true);
    expect(d0.some((n) => n.title === 'In 1 Stunde')).toBe(false);
  });
  it('Tagesvorschau-Frequenz: nur Werktage bzw. nur Wochenende', () => {
    const cal = buildCalendar(
      [
        item({ kind: 'event', sub: 'sonstiges', title: 'So-Termin', persons: [], start: '2027-06-20' }),
        item({ kind: 'event', sub: 'sonstiges', title: 'Mo-Termin', persons: [], start: '2027-06-21' }),
        item({ kind: 'event', sub: 'sonstiges', title: 'Sa-Termin', persons: [], start: '2027-06-26' }),
      ],
      data,
    );
    const today = (n: { title: string; at: Date }) => n.title === 'Heute';
    const wd = buildNotices(cal, day('2027-06-20'), '2027-06-20', ALL_NOTICE_CATS, prefs({}, { dayFreq: 'workdays' })).filter(today).map(at);
    expect(wd).toContain('2027-06-21 07:00');
    expect(wd).not.toContain('2027-06-20 07:00'); // Sonntag
    expect(wd).not.toContain('2027-06-26 07:00'); // Samstag
    const we = buildNotices(cal, day('2027-06-20'), '2027-06-20', ALL_NOTICE_CATS, prefs({}, { dayFreq: 'weekend' })).filter(today).map(at);
    expect(we).toContain('2027-06-20 07:00');
    expect(we).toContain('2027-06-26 07:00');
    expect(we).not.toContain('2027-06-21 07:00'); // Montag
  });
  it('Fristen: zusätzlich X Tage vor Ablauf melden', () => {
    const cal = buildCalendar([item({ kind: 'task', title: 'Ausweis', start: '2027-07-10', lead: '1m' })], data);
    const dflt = buildNotices(cal, day('2027-06-01'), '2027-06-01');
    expect(dflt.some((n) => n.title === 'Frist beachten' && at(n) === '2027-06-10 08:00')).toBe(true); // Vorlaufbeginn
    expect(dflt.some((n) => n.title.includes('läuft in'))).toBe(false);
    const d3 = buildNotices(cal, day('2027-06-01'), '2027-06-01', ALL_NOTICE_CATS, prefs({ deadlines: '3d' }));
    expect(d3.some((n) => n.title === 'Frist läuft in 3 Tagen ab' && at(n) === '2027-07-07 08:00' && n.body.includes('10.07.2027'))).toBe(true);
  });
  it('Betreuung: erste Warnung X Tage vorher, Wiederholung 3 Tage vorher', () => {
    const cal = buildCalendar([item({ kind: 'event', sub: 'arzt', title: 'Kinderarzt', persons: ['irma'], start: '2027-07-14', time: '15:30' })], data);
    const gap = (ns: { title: string; at: Date }[]) => ns.filter((n) => n.title.startsWith('Betreuung')).map(at);
    expect(gap(buildNotices(cal, day('2027-06-20'), '2027-06-20'))).toEqual(['2027-06-28 09:00', '2027-07-09 09:00']);
    const n7 = buildNotices(cal, day('2027-06-20'), '2027-06-20', ALL_NOTICE_CATS, prefs({ care: '7d' }));
    expect(gap(n7)).toEqual(['2027-07-05 09:00', '2027-07-09 09:00']);
    const n3 = buildNotices(cal, day('2027-06-20'), '2027-06-20', ALL_NOTICE_CATS, prefs({ care: '3d' }));
    expect(gap(n3)).toEqual(['2027-07-09 09:00']); // keine Doppelung bei 3 Tagen
  });
  it('Aufgaben: überfällige bei taskRepeat täglich erneut bis erledigt', () => {
    const cal = buildCalendar([item({ kind: 'task', title: 'Steuer', start: '2027-06-18' })], data);
    const off = buildNotices(cal, day('2027-06-20'), '2027-06-20');
    expect(off.some((n) => n.title.includes('überfällig'))).toBe(false);
    const on = buildNotices(cal, day('2027-06-20'), '2027-06-20', ALL_NOTICE_CATS, prefs({}, { taskRepeat: true }));
    const over = on.filter((n) => n.title === 'Aufgabe überfällig!').map(at);
    expect(over).toContain('2027-06-20 08:00');
    expect(over).toContain('2027-06-25 08:00'); // läuft täglich weiter
    expect(on.find((n) => n.title === 'Aufgabe überfällig!')?.body).toContain('fällig seit 18.06.2027');
    const done = buildCalendar([item({ kind: 'task', title: 'Steuer', start: '2027-06-18', done: true })], data);
    expect(buildNotices(done, day('2027-06-20'), '2027-06-20', ALL_NOTICE_CATS, prefs({}, { taskRepeat: true })).some((n) => n.title.includes('überfällig'))).toBe(false);
  });
  it('normalizeNoticePrefs: alte numerische Vorlauf-Felder übernehmen', () => {
    const old = normalizeNoticePrefs({ dayFreq: 'workdays', taskRepeat: true, eventLeadDays: 3, deadlineLeadDays: 7, careLeadDays: 30 } as never);
    expect(old.dayFreq).toBe('workdays');
    expect(old.taskRepeat).toBe(true);
    expect(old.lead.events).toBe('3d');
    expect(old.lead.deadlines).toBe('7d');
    expect(old.lead.care).toBe('14d'); // 30 nicht in der Liste -> Default
    expect(normalizeNoticePrefs({ eventLeadDays: 0 } as never).lead.events).toBe('1h');
    expect(LEAD_CHOICES).toContain('day');
    expect(leadDays('day')).toBe(0);
    expect(leadDays('1h')).toBe(0);
    expect(leadDays('14d')).toBe(14);
  });
});

describe('Mehrfach-Eintrag (planPresence)', () => {
  let k = 0;
  const nid = () => `n${k++}`;
  const apply = (items: Item[], ops: Item[]) => {
    const m = new Map(items.map((i) => [i.id, i]));
    for (const o of ops) m.set(o.id, o);
    return [...m.values()].filter((i) => !i.deleted);
  };
  const spans = (items: Item[], p: PersonId) =>
    items.filter((i) => i.kind === 'presence' && i.persons.includes(p)).map((i) => [i.mode, i.start, i.end]).sort();

  it('trägt Zeitraum ein und teilt bestehende Einträge', () => {
    const base = [vac('betty', '2027-03-01', '2027-03-12')];
    const out = apply(base, planPresence(base, ['betty'], '2027-03-04', '2027-03-05', 'homeoffice', {}, nid));
    expect(spans(out, 'betty')).toEqual([
      ['homeoffice', '2027-03-04', '2027-03-05'],
      ['vacation', '2027-03-01', '2027-03-03'],
      ['vacation', '2027-03-06', '2027-03-12'],
    ]);
  });
  it('mehrere Personen: gemeinsamer Eintrag, andere Person im alten Eintrag bleibt unberührt', () => {
    const base = [vac('betty', '2027-03-01', '2027-03-05', { persons: ['betty', 'sebastian'] })];
    const out = apply(base, planPresence(base, ['betty', 'ida'], '2027-03-02', '2027-03-03', 'vacation', { title: 'Ski' }, nid));
    expect(spans(out, 'sebastian')).toEqual([['vacation', '2027-03-01', '2027-03-05']]); // Sebastian unverändert
    expect(spans(out, 'betty')).toEqual([
      ['vacation', '2027-03-01', '2027-03-01'],
      ['vacation', '2027-03-02', '2027-03-03'],
      ['vacation', '2027-03-04', '2027-03-05'],
    ]);
    expect(out.find((i) => i.persons.includes('ida'))?.persons).toEqual(['betty', 'ida']);
  });
  it('„Büro“ setzt zurück; onlyMode lässt andere Arten stehen', () => {
    const base = [vac('betty', '2027-03-01', '2027-03-05'), item({ kind: 'presence', mode: 'trip', persons: ['betty'], start: '2027-03-03' })];
    const onlyVac = apply(base, planPresence(base, ['betty'], '2027-03-01', '2027-03-05', 'office', { onlyMode: 'vacation' }, nid));
    expect(spans(onlyVac, 'betty')).toEqual([['trip', '2027-03-03', '2027-03-03']]);
    const all = apply(base, planPresence(base, ['betty'], '2027-03-01', '2027-03-05', 'office', {}, nid));
    expect(spans(all, 'betty')).toEqual([]);
  });
  it('Ergebnis wirkt in der Ampel: Urlaub für beide im Sommer → grün', () => {
    const ops = planPresence([], ['betty'], '2027-07-12', '2027-07-16', 'vacation', {}, nid);
    const cal = buildCalendar(ops, data);
    expect(cal.day('2027-07-14').coverage).toBe('ok');
  });
  it('fasst Tage zu Zeiträumen zusammen', () => {
    expect(contiguousRuns(['2027-05-04', '2027-05-03', '2027-05-07', '2027-05-04'])).toEqual([
      { start: '2027-05-03', end: '2027-05-04' },
      { start: '2027-05-07', end: '2027-05-07' },
    ]);
    expect(dayOfYear('2027-03-01')).toBe(60);
  });
});

describe('Betreuungslücken & Urlaubsbudget', () => {
  it('findet Lücken im Zeitraum und die nächste Lücke', () => {
    const cal = buildCalendar([], data);
    const runs = gapRuns(cal, '2027-07-01', '2027-08-31');
    expect(runs[0]).toMatchObject({ start: '2027-07-12', end: '2027-08-20', who: 'Ida', why: 'Sommerferien' });
    expect(runs[0].days).toBe(30); // 6 Wochen à 5 Arbeitstage
    expect(nextGap(cal, '2027-06-01', 60)?.start).toBe('2027-07-12');
    expect(nextGap(cal, '2027-06-01', 30)).toBeUndefined();
  });
  it('Urlaubskonto: genommen + geplant + frei = Anspruch', () => {
    const cal = buildCalendar(
      [
        vac('betty', '2027-03-01', '2027-03-05'),
        vac('betty', '2027-08-02', '2027-08-06'),
        item({ kind: 'config', id: 'config:betty:2027', start: '2027-01-01', entitlement: 30 }),
      ],
      data,
    );
    expect(budget(cal, 'betty', 2027, '2027-06-01')).toEqual({ entitlement: 30, taken: 5, planned: 5, free: 20 });
    expect(budget(cal, 'sebastian', 2027, '2027-06-01')).toEqual({ entitlement: undefined, taken: 0, planned: 0, free: undefined });
  });
});

describe('Urlaubstage korrekt zählen (Feiertage, 24.12./31.12. halb)', () => {
  const cal0 = buildCalendar([], data);
  it('Tageswerte: Wochenende/Feiertag 0, Heiligabend und Silvester 0,5 (an Arbeitstagen)', () => {
    expect(cal0.weight('2027-12-24')).toBe(0.5); // Freitag
    expect(cal0.weight('2027-12-31')).toBe(0.5); // Freitag
    expect(cal0.weight('2028-12-24')).toBe(0); // Sonntag
    expect(cal0.weight('2027-12-25')).toBe(0); // Feiertag (und Samstag)
    expect(cal0.weight('2026-12-25')).toBe(0); // 1. Weihnachtsfeiertag, Freitag
    expect(cal0.weight('2027-05-06')).toBe(0); // Christi Himmelfahrt
    expect(cal0.weight('2027-05-07')).toBe(1);
  });
  it('Urlaub über Weihnachten/Silvester: 23.–31.12.2027 = 6 Tage in einem Zeitraum', () => {
    const cal = buildCalendar([vac('betty', '2027-12-23', '2027-12-31')], data);
    const r = vacationReport(cal, 'betty', 2027);
    expect(r.periods).toHaveLength(1);
    expect(r.periods[0].workdays).toBe(1 + 0.5 + 4 + 0.5); // Do 23., Fr 24. halb, Mo–Do 27.–30., Fr 31. halb
    expect(r.used).toBe(6);
  });
  it('Urlaub mit Feiertag mitten drin: Weihnachten 2026 (25.12. Feiertag, 24.12. halb)', () => {
    const cal = buildCalendar([vac('sebastian', '2026-12-21', '2026-12-31')], data);
    // 21.–23. = 3, 24. = 0,5, 25./26. Feiertag/Samstag = 0, 28.–30. = 3, 31. = 0,5
    expect(vacationReport(cal, 'sebastian', 2026).used).toBe(7);
  });
  it('Budget mit halben Tagen', () => {
    const cal = buildCalendar(
      [vac('betty', '2027-12-23', '2027-12-24'), item({ kind: 'config', id: 'config:betty:2027', start: '2027-01-01', entitlement: 30 })],
      data,
    );
    expect(budget(cal, 'betty', 2027, '2027-06-01')).toEqual({ entitlement: 30, taken: 0, planned: 1.5, free: 28.5 });
  });
  it('Brückentage rund um Weihnachten 2026 kosten 3,5 statt 4 Urlaubstage', () => {
    const b = findBridges(cal0, 2026);
    const before = b.find((x) => x.gapStart === '2026-12-21')!;
    expect(before).toMatchObject({ gapEnd: '2026-12-24', days: 4, cost: 3.5, total: 9 });
    const after = b.find((x) => x.gapStart === '2026-12-28')!;
    expect(after).toMatchObject({ gapEnd: '2026-12-31', days: 4, cost: 3.5, total: 10 });
  });
});

describe('Wiederkehrende Termine (recur)', () => {
  it('wöchentlich: gleicher Wochentag ab erstem Vorkommen', () => {
    const cal = buildCalendar([item({ kind: 'event', sub: 'sonstiges', title: 'Training', persons: ['ida'], start: '2027-03-10', recur: 'weekly' })], data);
    expect(cal.day('2027-03-10').events.map((e) => e.title)).toEqual(['Training']); // Mi
    expect(cal.day('2027-03-17').events.map((e) => e.title)).toEqual(['Training']); // nächster Mi
    expect(cal.day('2027-03-18').events).toHaveLength(0);
  });
  it('monatlich: gleicher Kalendertag, in kürzeren Monaten der letzte Tag, Serienende respektieren', () => {
    const cal = buildCalendar([item({ kind: 'event', sub: 'sonstiges', title: 'Club', persons: [], start: '2027-01-31', end: '2027-04-30', recur: 'monthly' })], data);
    expect(cal.day('2027-01-31').events).toHaveLength(1);
    expect(cal.day('2027-02-28').events).toHaveLength(1); // Februar hat keinen 31. -> letzter Tag
    expect(cal.day('2027-02-27').events).toHaveLength(0);
    expect(cal.day('2027-03-31').events).toHaveLength(1);
    expect(cal.day('2027-03-28').events).toHaveLength(0);
    expect(cal.day('2027-04-30').events).toHaveLength(1); // letzter Tag im April, noch im Serienzeitraum
    expect(cal.day('2027-05-31').events).toHaveLength(0); // nach Serienende
  });
  it('ohne recur bleibt ein einzelner Termin', () => {
    const cal = buildCalendar([item({ kind: 'event', sub: 'sonstiges', title: 'Einmalig', persons: [], start: '2027-03-10' })], data);
    expect(cal.day('2027-03-17').events).toHaveLength(0);
  });
});

describe('ICS-Import', () => {
  it('parst VEVENTs: Allday, Uhrzeiten, Escapes, Zeilenfaltung', () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'DTSTART;VALUE=DATE:20270507',
      'DTEND;VALUE=DATE:20270508',
      'SUMMARY:Unterrichtsfrei',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'DTSTART:20270512T150000',
      'DTEND:20270512T163000',
      'SUMMARY:Elternabend \\\\ Klassenraum 3\\, Obergeschoss',
      'DESCRIPTION:Unterlagen mitbringen\\nund Stühle',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'DTSTART:20270601T090000Z',
      'SUMMARY:Sehr langer Terminname der umgebro',
      ' chen wird',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    const evs = parseIcs(ics);
    expect(evs).toHaveLength(3);
    expect(evs[0]).toMatchObject({ title: 'Unterrichtsfrei', start: '2027-05-07', end: '2027-05-07' });
    expect(evs[0].time).toBeUndefined();
    expect(evs[1]).toMatchObject({
      title: 'Elternabend \\ Klassenraum 3, Obergeschoss',
      start: '2027-05-12',
      end: '2027-05-12',
      time: '15:00',
      endTime: '16:30',
      note: 'Unterlagen mitbringen\nund Stühle',
    });
    expect(evs[2]).toMatchObject({ title: 'Sehr langer Terminname der umgebrochen wird', start: '2027-06-01', time: '11:00' }); // 09:00 UTC = 11:00 Sommerzeit
  });
  it('leeres/kaputtes ICS liefert keine Termine', () => {
    expect(parseIcs('BEGIN:VCALENDAR\r\nEND:VCALENDAR')).toEqual([]);
    expect(parseIcs('hallo welt')).toEqual([]);
  });
  it('Allday (VALUE=DATE): DTEND exklusiv; ohne DTEND ein Tag; mit Uhrzeit mehrtägig', () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'DTSTART;VALUE=DATE:20270501',
      'DTEND;VALUE=DATE:20270504',
      'SUMMARY:Brückenwoche',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'DTSTART;VALUE=DATE:20270510',
      'SUMMARY:Ein Tag',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'DTSTART:20270601T090000Z',
      'DTEND:20270603T170000Z',
      'SUMMARY:Mit Uhrzeit über mehrere Tage',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    const evs = parseIcs(ics);
    expect(evs).toHaveLength(3);
    expect(evs[0]).toMatchObject({ start: '2027-05-01', end: '2027-05-03', time: undefined }); // DTEND exklusiv
    expect(evs[1]).toMatchObject({ start: '2027-05-10', end: '2027-05-10' });
    expect(evs[2]).toMatchObject({ start: '2027-06-01', end: '2027-06-03', time: '11:00', endTime: '19:00' }); // UTC -> Ortszeit
  });
  const vcal = (...events: string[][]) => ['BEGIN:VCALENDAR', ...events.flatMap((e) => ['BEGIN:VEVENT', ...e, 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');

  it('Zeitzonen: UTC und fremde Zonen werden in Ortszeit umgerechnet – auch über Mitternacht und die Zeitumstellung', () => {
    const evs = parseIcs(
      vcal(
        ['DTSTART:20270115T140000Z', 'DTEND:20270115T150000Z', 'SUMMARY:Winter UTC'],
        ['DTSTART:20270610T223000Z', 'SUMMARY:über Mitternacht'],
        ['DTSTART;TZID=Europe/Berlin:20270610T160000', 'SUMMARY:schon Ortszeit'],
        ['DTSTART;TZID="America/New_York":20270610T120000', 'DTEND;TZID="America/New_York":20270610T130000', 'SUMMARY:New York'],
        ['DTSTART;TZID=W. Europe Standard Time:20270610T093000', 'SUMMARY:Outlook-Zone unbekannt'],
        ['DTSTART:20270610T081500', 'SUMMARY:ohne Zone'],
        ['DTSTART;TZID=America/New_York:20270328T020000', 'SUMMARY:Umstellungstag'],
      ),
    );
    expect(evs.map((e) => [e.title, e.start, e.time, e.endTime])).toEqual([
      ['Winter UTC', '2027-01-15', '15:00', '16:00'],
      ['über Mitternacht', '2027-06-11', '00:30', undefined],
      ['schon Ortszeit', '2027-06-10', '16:00', undefined],
      ['New York', '2027-06-10', '18:00', '19:00'],
      ['Outlook-Zone unbekannt', '2027-06-10', '09:30', undefined],
      ['ohne Zone', '2027-06-10', '08:15', undefined],
      ['Umstellungstag', '2027-03-28', '08:00', undefined], // USA schon Sommerzeit, hier ab 03:00 ebenfalls
    ]);
    // andere Ortszeit als Ziel
    expect(parseIcs(vcal(['DTSTART:20270115T140000Z', 'SUMMARY:X']), 'UTC')[0].time).toBe('14:00');
  });

  it('prüft Datum und Uhrzeit: Unmögliches wird verworfen, vertauschtes Ende korrigiert, „bis Mitternacht“ bleibt ein Tag', () => {
    const evs = parseIcs(
      vcal(
        ['DTSTART;VALUE=DATE:20261341', 'SUMMARY:kein Datum'],
        ['DTSTART:20270510T256100', 'SUMMARY:keine Uhrzeit'],
        ['DTSTART;VALUE=DATE:20270510', 'DTEND;VALUE=DATE:20270501', 'SUMMARY:Ende vor Start'],
        ['DTSTART;VALUE=DATE:20270510', 'DTEND;VALUE=DATE:20279999', 'SUMMARY:Ende kaputt'],
        ['DTSTART:20270510T200000', 'DTEND:20270511T000000', 'SUMMARY:bis Mitternacht'],
        ['DTSTART;VALUE=DATE-TIME:20270510T200000', 'DTEND;VALUE=DATE-TIME:20270511T010000', 'SUMMARY:über Nacht'],
      ),
    );
    expect(evs.map((e) => [e.title, e.start, e.end, e.time, e.endTime])).toEqual([
      ['keine Uhrzeit', '2027-05-10', '2027-05-10', undefined, undefined],
      ['Ende vor Start', '2027-05-10', '2027-05-10', undefined, undefined],
      ['Ende kaputt', '2027-05-10', '2027-05-10', undefined, undefined],
      ['bis Mitternacht', '2027-05-10', '2027-05-10', '20:00', '23:59'],
      ['über Nacht', '2027-05-10', '2027-05-11', '20:00', '01:00'],
    ]);
  });

  it('DURATION ersetzt ein fehlendes DTEND', () => {
    const evs = parseIcs(
      vcal(
        ['DTSTART:20270510T150000', 'DURATION:PT1H30M', 'SUMMARY:anderthalb Stunden'],
        ['DTSTART;VALUE=DATE:20270510', 'DURATION:P3D', 'SUMMARY:drei Tage'],
        ['DTSTART;VALUE=DATE:20270510', 'DURATION:P1W', 'SUMMARY:eine Woche'],
        ['DTSTART:20270510T230000', 'DURATION:PT2H', 'SUMMARY:in den nächsten Tag'],
        ['DTSTART:20270510T150000', 'DURATION:kaputt', 'SUMMARY:unlesbar'],
      ),
    );
    expect(evs.map((e) => [e.start, e.end, e.time, e.endTime])).toEqual([
      ['2027-05-10', '2027-05-10', '15:00', '16:30'],
      ['2027-05-10', '2027-05-12', undefined, undefined],
      ['2027-05-10', '2027-05-16', undefined, undefined],
      ['2027-05-10', '2027-05-11', '23:00', '01:00'],
      ['2027-05-10', '2027-05-10', '15:00', undefined],
    ]);
  });

  it('Serien (RRULE): wöchentlich und monatlich mit Ende, mehrere Wochentage als eigene Serien', () => {
    // 2027-03-08 ist ein Montag
    const evs = parseIcs(
      vcal(
        ['DTSTART:20270308T160000', 'DTEND:20270308T170000', 'RRULE:FREQ=WEEKLY', 'SUMMARY:Turnen'],
        ['DTSTART:20270308T160000', 'RRULE:FREQ=WEEKLY;UNTIL=20270405T220000Z', 'SUMMARY:bis April'],
        ['DTSTART;VALUE=DATE:20270308', 'RRULE:FREQ=WEEKLY;COUNT=3', 'SUMMARY:dreimal'],
        ['DTSTART:20270308T080000', 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=5', 'SUMMARY:Mo+Mi'],
        ['DTSTART:20270309T080000', 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20270310', 'SUMMARY:nur noch Mittwoch'],
        ['DTSTART;VALUE=DATE:20270131', 'RRULE:FREQ=MONTHLY;COUNT=3', 'SUMMARY:Monatsende'],
        ['DTSTART;VALUE=DATE:20270115', 'RRULE:FREQ=MONTHLY;BYMONTHDAY=15', 'SUMMARY:jeden 15.'],
        ['DTSTART;VALUE=DATE:20270131', 'RRULE:FREQ=MONTHLY;BYMONTHDAY=28,29,30,31;BYSETPOS=-1', 'SUMMARY:eigener Export'],
        ['DTSTART;VALUE=DATE:20270308', 'RRULE:FREQ=WEEKLY;COUNT=1', 'SUMMARY:einmal'],
      ),
    );
    expect(evs.map((e) => [e.title, e.start, e.end, e.recur])).toEqual([
      ['Turnen', '2027-03-08', '2027-03-08', 'weekly'], // ohne Ende: end = start
      ['bis April', '2027-03-08', '2027-04-05', 'weekly'],
      ['dreimal', '2027-03-08', '2027-03-22', 'weekly'],
      ['Mo+Mi', '2027-03-08', '2027-03-22', 'weekly'], // Mo 8., Mi 10., Mo 15., Mi 17., Mo 22.
      ['Mo+Mi', '2027-03-10', '2027-03-17', 'weekly'],
      ['nur noch Mittwoch', '2027-03-10', '2027-03-10', undefined], // ein einziges Vorkommen: keine Serie
      ['Monatsende', '2027-01-31', '2027-03-31', 'monthly'],
      ['jeden 15.', '2027-01-15', '2027-01-15', 'monthly'],
      ['eigener Export', '2027-01-31', '2027-01-31', 'monthly'],
      ['einmal', '2027-03-08', '2027-03-08', undefined],
    ]);
    expect(evs[0]).toMatchObject({ time: '16:00', endTime: '17:00' });
    expect(evs.every((e) => !e.hint)).toBe(true);
    // Rundreise: was die App exportiert, liest sie auch wieder als Serie
    const back = parseIcs(toIcs({ uid: 'r', title: 'Club', start: '2027-01-31', end: '2027-01-31', recur: 'monthly' }, new Date(Date.UTC(2027, 0, 5))));
    expect(back[0]).toMatchObject({ start: '2027-01-31', recur: 'monthly' });
  });

  it('Serien, die die App nicht abbilden kann, kommen als Einzeltermin mit Hinweis an', () => {
    const evs = parseIcs(
      vcal(
        ['DTSTART;VALUE=DATE:20270308', 'RRULE:FREQ=WEEKLY;INTERVAL=2', 'SUMMARY:alle zwei Wochen'],
        ['DTSTART;VALUE=DATE:20270308', 'RRULE:FREQ=MONTHLY;BYDAY=2TU', 'SUMMARY:zweiter Dienstag'],
        ['DTSTART;VALUE=DATE:20270308', 'RRULE:FREQ=YEARLY', 'SUMMARY:jährlich'],
        ['DTSTART;VALUE=DATE:20270308', 'RRULE:FREQ=WEEKLY;BYDAY=1MO', 'SUMMARY:Ordnungszahl'],
        ['DTSTART;VALUE=DATE:20270308', 'RRULE:FREQ=WEEKLY;COUNT=99999', 'SUMMARY:absurd viele'],
        ['DTSTART;VALUE=DATE:20270308', 'RRULE:FREQ=MONTHLY;BYMONTHDAY=1', 'SUMMARY:anderer Tag'],
        ['DTSTART;VALUE=DATE:20270308', 'RRULE:FREQ=DAILY', 'SUMMARY:täglich ohne Ende'],
        ['DTSTART;VALUE=DATE:20270308', 'RRULE:FREQ=DAILY;COUNT=400', 'SUMMARY:täglich zu lang'],
        ['DTSTART;VALUE=DATE:20270308', 'RRULE:FREQ=WEEKLY;BYDAY=TU;UNTIL=20270301', 'SUMMARY:Ende vor Beginn'],
      ),
    );
    expect(evs).toHaveLength(9);
    expect(evs.every((e) => !e.recur && e.start === '2027-03-08' && e.end === '2027-03-08' && /nur als Einzeltermin/.test(e.hint ?? ''))).toBe(true);
    // tägliche Folge mit Ende: ein mehrtägiger Termin; Ausnahmen und geänderte Einzeltermine werden benannt
    const more = parseIcs(
      vcal(
        ['DTSTART;VALUE=DATE:20270308', 'RRULE:FREQ=DAILY;COUNT=5', 'SUMMARY:Projektwoche'],
        ['DTSTART;VALUE=DATE:20270308', 'RRULE:FREQ=DAILY;UNTIL=20270310', 'EXDATE;VALUE=DATE:20270309', 'SUMMARY:mit Ausnahme'],
        ['DTSTART:20270308T160000', 'RRULE:FREQ=WEEKLY', 'EXDATE:20270315T160000', 'SUMMARY:Serie mit Ausnahme'],
        ['DTSTART:20270316T170000', 'RECURRENCE-ID:20270315T160000', 'RRULE:FREQ=WEEKLY', 'SUMMARY:verschoben'],
      ),
    );
    expect(more.map((e) => [e.title, e.start, e.end, e.recur, e.hint])).toEqual([
      ['Projektwoche', '2027-03-08', '2027-03-12', undefined, undefined],
      ['mit Ausnahme', '2027-03-08', '2027-03-10', undefined, 'Ausnahmen der Serie (EXDATE) nicht übernommen'],
      ['Serie mit Ausnahme', '2027-03-08', '2027-03-08', 'weekly', 'Ausnahmen der Serie (EXDATE) nicht übernommen'],
      ['verschoben', '2027-03-16', '2027-03-16', undefined, 'Geänderter Einzeltermin einer Serie zusätzlich übernommen'],
    ]);
  });

  it('VEVENT ohne gültiges DTSTART wird übersprungen', () => {
    const ics = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'DTSTART:kaputt', 'SUMMARY:X', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    expect(parseIcs(ics)).toEqual([]);
  });
});

describe('Datumseingabe (Text) & Alter', () => {
  it('parseUserDate: TT.MM.JJJJ und JJJJ-MM-TT, ungültige Daten → null', () => {
    expect(parseUserDate('7.5.1955')).toBe('1955-05-07');
    expect(parseUserDate('07.05.1955')).toBe('1955-05-07');
    expect(parseUserDate('1955-05-07')).toBe('1955-05-07');
    expect(parseUserDate('31.02.2027')).toBeNull();
    expect(parseUserDate('32.01.2027')).toBeNull();
    expect(parseUserDate('13.13.2027')).toBeNull();
    expect(parseUserDate('hallo')).toBeNull();
    expect(parseUserDate('')).toBeNull();
  });

  it('maskDateDigits: laufende Ziffern automatisch als TT.MM.JJJJ segmentieren', () => {
    expect(maskDateDigits('')).toBe('');
    expect(maskDateDigits('2')).toBe('2');
    expect(maskDateDigits('23')).toBe('23');
    expect(maskDateDigits('231')).toBe('23.1');
    expect(maskDateDigits('2311')).toBe('23.11');
    expect(maskDateDigits('23112')).toBe('23.11.2');
    expect(maskDateDigits('23112026')).toBe('23.11.2026');
    expect(maskDateDigits('23.11.2026')).toBe('23.11.2026');
    expect(maskDateDigits('231120269999')).toBe('23.11.2026'); // max. 8 Ziffern
    expect(maskDateDigits('a2b3')).toBe('23');
    // Plausibilität: keine ungültigen Tag/Monat-Werte beim Tippen
    expect(maskDateDigits('4')).toBe('04'); // Tag/Monat 4 -> 04
    expect(maskDateDigits('234')).toBe('23.04'); // Monat 4 -> 04 (nie 43)
    expect(maskDateDigits('2313')).toBe('23.1.3'); // Monat 13 nicht möglich
    expect(maskDateDigits('31022027')).toBe('31.02.2027'); // 31.02. als Text ok, parseUserDate lehnt ab
  });
  it('ageOn: Alter am Stichtag; Geburtsjahr nur fürs Alter (Kalender zählt nur MM-TT)', () => {
    expect(ageOn('1955-05-07', '2027-05-06')).toBe(71);
    expect(ageOn('1955-05-07', '2027-05-07')).toBe(72);
    expect(ageOn('1955-05-07', '2027-12-31')).toBe(72);
    expect(ageOn('1955-05-07', '1955-05-06')).toBe(-1); // Tag vor der Geburt
    expect(ageOn('2027-05-07', '2027-05-07')).toBe(0);
    expect(ageOn('2027-05-07', '2027-05-06')).toBe(-1);
    expect(ageOn('2027-05-07', '2026-12-31')).toBe(-1); // Geburtsjahr in der Zukunft → kein Alter
  });
  it('Geburtstag im Kalender jährlich am MM-TT – Jahr spielt keine Rolle', () => {
    const cal = buildCalendar([item({ kind: 'birthday', title: 'Oma', persons: [], start: '1955-05-07' })], data);
    expect(cal.day('2027-05-07').birthdays.map((b) => b.title)).toEqual(['Oma']);
    expect(cal.day('2027-05-08').birthdays).toHaveLength(0);
    expect(cal.day('1955-05-07').birthdays).toHaveLength(1);
  });
});

describe('Urlaubskonto-Warnung', () => {
  it('meldet Überziehung (Anspruch < genommen+geplant) für aktuelles Jahr', () => {
    const cal = buildCalendar(
      [vac('betty', '2027-03-01', '2027-03-12'), item({ kind: 'config', id: 'config:betty:2027', start: '2027-01-01', entitlement: 5 })],
      data,
    );
    const notices = buildNotices(cal, new Date('2027-06-01T08:00:00'), '2027-06-01');
    const over = notices.filter((n) => n.title === 'Urlaubskonto überzogen');
    expect(over).toHaveLength(1);
    expect(over[0].body).toContain('Betty');
    expect(over[0].body).toContain('2027');
    expect(over[0].body).toContain('-5');
  });
});

describe('Personenfilter', () => {
  const ev = (persons: PersonId[], owner: PersonId | null = null) => item({ kind: 'event', start: '2027-03-10', persons, owner });
  it('alle zeigt alles, eine Person zeigt Betroffene, Zuständige und Familien-Einträge', () => {
    expect(relevant(ev(['irma']), 'all')).toBe(true);
    expect(relevant(ev(['irma']), ['irma'])).toBe(true);
    expect(relevant(ev(['irma']), ['ida'])).toBe(false);
    expect(relevant(ev(['irma'], 'betty'), ['betty'])).toBe(true); // Betty kümmert sich
    expect(relevant(ev(['irma'], 'betty'), ['sebastian'])).toBe(false);
    expect(relevant(ev([]), ['ida'])).toBe(true); // Familie
  });
  it('Mehrfachauswahl: Eintrag genügt, wenn eine der gewählten Personen betroffen ist', () => {
    expect(relevant(ev(['irma']), ['ida', 'irma'])).toBe(true);
    expect(relevant(ev(['irma', 'ida']), ['ida', 'betty'])).toBe(true);
    expect(relevant(ev(['irma']), ['ida', 'betty'])).toBe(false);
    expect(relevant(ev([], 'betty'), ['sebastian', 'betty'])).toBe(true);
    expect(relevant(ev([]), [])).toBe(true); // leere Auswahl = alle
  });
});

describe('Widget-Daten', () => {
  it('liefert pro Tag die Zahl der Einträge, die Ampel und die offenen Einkaufsartikel', () => {
    const cal = buildCalendar(
      [
        item({ kind: 'presence', mode: 'trip', persons: ['sebastian'], start: '2027-07-13', end: '2027-07-14' }),
        item({ kind: 'presence', mode: 'homeoffice', persons: ['betty'], start: '2027-07-12' }),
        item({ kind: 'event', sub: 'arzt', title: 'Kinderarzt', time: '15:30', persons: ['irma'], start: '2027-07-14' }),
        item({ kind: 'event', sub: 'schule', title: 'Elternabend', time: '18:00', persons: ['irma'], owner: 'betty', start: '2027-07-12' }),
        item({ kind: 'shop', title: 'Milch', ts: 2, start: '2027-07-10' }),
        item({ kind: 'shop', title: 'Brot', ts: 1, start: '2027-07-10' }),
        item({ kind: 'shop', title: 'Eier', ts: 0, done: true, start: '2027-07-10' }),
        item({ kind: 'task', title: 'Geschenk', start: '2027-07-20', owner: 'betty' }),
        item({ kind: 'task', title: 'Anmeldung', start: '2027-07-01' }), // überfällig
        item({ kind: 'task', title: 'Heute fällig', start: '2027-07-12' }),
        item({ kind: 'task', title: 'Erledigt', start: '2027-07-05', done: true }),
      ],
      data,
    );
    const w = buildWidgetData(cal, '2027-07-12', new Date(2027, 6, 12, 8, 5), 'glass');
    expect(w.days).toHaveLength(14);
    expect(w).toMatchObject({ style: 'glass', scaleNothing: 1.75, scaleStandard: 1, scaleCircle: 1.75, updated: 'Stand 08:05', shopN: 2, taskN: 3, taskToday: 1, taskOverdue: 1 });
    // Skalierung individuell übergebbar
    expect(buildWidgetData(cal, '2027-07-12', new Date(2027, 6, 12, 8, 5), 'dark', { nothing: 2, standard: 0.75, circle: 2.5 })).toMatchObject({ scaleNothing: 2, scaleStandard: 0.75, scaleCircle: 2.5 });
    expect(w.days.slice(0, 3)).toEqual([
      { date: '2027-07-12', n: 3, cov: 'maybe' }, // Elternabend + Aufgabe fällig + Betreuungsbedarf Ida (Sommerferien)
      { date: '2027-07-13', n: 2, cov: 'gap' }, // Dienstreise Sebastian + Betreuungsbedarf
      { date: '2027-07-14', n: 3, cov: 'gap' }, // Dienstreise + Kinderarzt + Betreuungsbedarf
    ]);
    expect(w.days[5]).toMatchObject({ date: '2027-07-17', n: 0, cov: 'none' }); // Wochenende, nichts los
  });

  it('liefert Termindetails (entries) für Android Auto, je Tag ganztägige zuerst', () => {
    const cal = buildCalendar(
      [
        item({ kind: 'event', sub: 'arzt', title: 'Kinderarzt', time: '15:30', endTime: '16:00', place: 'Praxis', persons: ['irma'], start: '2027-07-14' }),
        item({ kind: 'event', sub: 'schule', title: 'Elternabend', time: '18:00', persons: ['irma'], owner: 'betty', start: '2027-07-12' }),
        item({ kind: 'presence', mode: 'homeoffice', persons: ['betty'], start: '2027-07-12' }),
        item({ kind: 'presence', mode: 'trip', persons: ['sebastian'], title: 'Messe', start: '2027-07-13', end: '2027-07-14' }),
        item({ kind: 'task', title: 'Heute fällig', start: '2027-07-12' }),
        item({ kind: 'birthday', title: 'Irma', start: '2010-07-14' }),
      ],
      data,
    );
    const w = buildWidgetData(cal, '2027-07-12', new Date(2027, 6, 12, 8, 5));
    // chronologisch über die Tage, innerhalb des Tages nach Zeit (leer = ganztägig zuerst)
    expect(w.entries.every((e, i) => i === 0 || w.entries[i - 1].date <= e.date)).toBe(true);
    const day12 = w.entries.filter((e) => e.date === '2027-07-12');
    expect(day12.map((e) => [e.time, e.title, e.kind])).toEqual([
      ['', 'Heute fällig', 'task'],
      ['', 'Homeoffice Betty', 'presence'],
      ['', 'Betreuung: Ida', 'care'],
      ['18:00', 'Elternabend', 'event'],
    ]);
    expect(day12[3].detail).toBe('Irma');
    const day14 = w.entries.filter((e) => e.date === '2027-07-14');
    expect(day14.map((e) => [e.time, e.title, e.kind])).toEqual([
      ['', 'Irma', 'birthday'],
      ['', 'Dienstreise Sebastian', 'presence'],
      ['', 'Betreuung: Ida', 'care'],
      ['15:30–16:00', 'Kinderarzt', 'event'],
    ]);
    expect(day14[0].detail).toBe('17 Jahre');
    expect(day14[1].detail).toContain('Messe');
    expect(day14[3].detail).toBe('Irma · Praxis');
  });

  it('Plan fürs Standard-Widget: Zeilen mit Uhrzeit, Symbol, Zusatz und Personenfarbe', () => {
    const cal = buildCalendar(
      [
        item({ kind: 'presence', mode: 'homeoffice', persons: ['betty'], start: '2027-07-12' }),
        item({ kind: 'presence', mode: 'trip', persons: ['sebastian'], title: 'Messe', start: '2027-07-13' }),
        item({ kind: 'event', sub: 'arzt', title: 'Kinderarzt', time: '15:30', persons: ['irma'], start: '2027-07-12' }), // ohne owner -> (offen)
        item({ kind: 'event', sub: 'schule', title: 'Elternabend', time: '18:00', persons: ['irma'], owner: 'betty', start: '2027-07-12' }),
        item({ kind: 'task', title: 'Heute fällig', start: '2027-07-12', owner: 'sebastian' }),
        item({ kind: 'meal', title: 'Nudeln', start: '2027-07-12' }),
        item({ kind: 'birthday', title: 'Irma', start: '2010-07-13' }),
      ],
      data,
    );
    const w = buildWidgetData(cal, '2027-07-12', new Date(2027, 6, 12, 8, 5));
    expect(w.at).toBe(new Date(2027, 6, 12, 8, 5).getTime());
    expect(w.plans.map((p) => p.from)).toEqual(['2027-07-12', '2027-07-13']); // ab heute und ab morgen
    const [d0, d1] = w.plans[0].days;
    expect(w.plans[0].days).toHaveLength(7);
    expect(d0.date).toBe('2027-07-12');
    expect(d0.cov).toBe('maybe');
    const main0 = d0.rows.map((r) => r.main);
    // Ganztägiges zuerst, dann Termine nach Uhrzeit, zuletzt die Mahlzeit
    expect(main0.indexOf('Kinderarzt')).toBeLessThan(main0.indexOf('Elternabend'));
    expect(main0.indexOf('Betty · Homeoffice')).toBeLessThan(main0.indexOf('Kinderarzt'));
    expect(d0.rows[d0.rows.length - 1]).toEqual({ ic: 'meal', main: 'Nudeln', link: 'meals' });
    // Uhrzeit, Zusatz, Personenfarbe und Alarm getrennt
    expect(d0.rows.find((r) => r.main === 'Kinderarzt')).toEqual({ ic: 'event', main: 'Kinderarzt', t: '15:30', sub: 'Irma · wer kümmert sich?', c: PERSONS.irma.color, alert: true });
    expect(d0.rows.find((r) => r.main === 'Elternabend')).toEqual({ ic: 'event', main: 'Elternabend', t: '18:00', sub: 'Irma → Betty', c: PERSONS.betty.color });
    expect(d0.rows.find((r) => r.main === 'Heute fällig')).toEqual({ ic: 'task', main: 'Heute fällig', sub: 'Sebastian', c: PERSONS.sebastian.color, link: 'tasks' });
    expect(d0.rows.find((r) => r.ic === 'home')).toEqual({ ic: 'home', main: 'Betty · Homeoffice', c: PERSONS.betty.color });
    expect(d0.rows.some((r) => r.ic === 'school' && /bis /.test(r.sub ?? ''))).toBe(true); // Sommerferien einmal mit „bis …“
    // Morgen: Dienstreise, Betreuung ungeklärt als Alarm, Geburtstag
    expect(d1.date).toBe('2027-07-13');
    expect(d1.cov).toBe('gap');
    expect(d1.rows.find((r) => r.ic === 'plane')).toEqual({ ic: 'plane', main: 'Sebastian · Dienstreise', sub: 'Messe', c: PERSONS.sebastian.color });
    expect(d1.rows.find((r) => r.ic === 'cake')).toMatchObject({ main: 'Irma', sub: 'wird 17', link: 'birthdays' });
    expect(d0.rows.find((r) => r.ic === 'school')?.alert).toBe(true); // die Lücke morgen färbt die Ferien-Zeile rot; der Tag selbst trägt cov = gap
    // Der Plan ab morgen beginnt mit dem laufenden Zeitraum („noch bis …“) – er gilt, wenn das Widget über Nacht nicht aufgefrischt wurde
    const n0 = w.plans[1].days[0];
    expect(n0.date).toBe('2027-07-13');
    expect(n0.rows.some((r) => r.ic === 'school' && /^noch bis /.test(r.sub ?? ''))).toBe(true);
    expect(w.plans[0].days[1].rows.some((r) => r.ic === 'school')).toBe(false); // im Plan ab heute steht er nur am ersten Tag
    // Wochenende zurückhaltender im Wochenstreifen
    expect(w.days.filter((d) => d.off).map((d) => d.date).slice(0, 2)).toEqual(['2027-07-17', '2027-07-18']);
  });

  it('Plan: leerer Tag ohne Zeilen, viele Einträge gedeckelt mit „more“', () => {
    const many = Array.from({ length: 15 }, (_, i) => item({ kind: 'event', sub: 'sonstiges', title: `T${i}`, start: '2027-07-17' }));
    const none = { ...data, holidays: [], school: [] };
    const w = buildWidgetData(buildCalendar(many, none), '2027-07-17', new Date(2027, 6, 17, 9, 0));
    expect(w.plans[0].days[0].rows).toHaveLength(12);
    expect(w.plans[0].days[0].more).toBe(3);
    const w2 = widgetPlan(buildCalendar([], none), '2027-07-17');
    expect(w2.days).toHaveLength(7);
    expect(w2.days.every((d) => d.rows.length === 0 && d.more === undefined)).toBe(true);
  });
});

describe('Wochenkarte „Was läuft“ (Startseite + Text-Widget)', () => {
  it('Fenster: ab übermorgen bis Sonntag, Fr/Sa bis Ende nächster Woche', () => {
    expect(weekWindow('2027-07-12')).toEqual({ from: '2027-07-14', to: '2027-07-18', title: 'Rest der Woche' }); // Mo
    expect(weekWindow('2027-07-15')).toEqual({ from: '2027-07-17', to: '2027-07-18', title: 'Rest der Woche' }); // Do
    expect(weekWindow('2027-07-16')).toEqual({ from: '2027-07-18', to: '2027-07-25', title: 'Sonntag & nächste Woche' }); // Fr
    expect(weekWindow('2027-07-17')).toEqual({ from: '2027-07-19', to: '2027-07-25', title: 'Nächste Woche' }); // Sa
    expect(weekWindow('2027-07-18')).toEqual({ from: '2027-07-20', to: '2027-07-25', title: 'Nächste Woche' }); // So: Di–So (Mo = Morgen-Karte)
  });

  it('Mehrtägiges einmal mit „bis“, Termine/Events je Tag, Alarm bei offenem Termin', () => {
    const cal = buildCalendar(
      [
        item({ id: 'u', kind: 'presence', mode: 'vacation', persons: ['betty'], title: 'Ostsee', start: '2027-03-15', end: '2027-03-19' }),
        item({ id: 'k', kind: 'event', sub: 'arzt', title: 'Kinderarzt', time: '15:30', persons: ['irma'], start: '2027-03-16' }),
        item({ id: 'f', kind: 'info', title: 'Festival', time: '18:00', persons: ['ida'], start: '2027-03-17', end: '2027-03-18' }),
        item({ id: 'a', kind: 'task', title: 'Steuer', owner: 'sebastian', start: '2027-03-18' }),
      ],
      data,
    );
    const g = agenda(cal, '2027-03-15', '2027-03-21');
    const all = g.flatMap((d) => d.lines.map((l) => `${d.head} ${l.text}`));
    expect(all.filter((l) => l.includes('Ostsee'))).toEqual(['Mo 15.03. Betty: Urlaub (Ostsee) · bis Fr 19.03.']);
    expect(all).toContain('Di 16.03. 15:30 Kinderarzt (Irma) · wer kümmert sich?');
    expect(g.find((d) => d.date === '2027-03-16')!.lines.find((l) => l.text.includes('Kinderarzt'))!.alert).toBe(true);
    expect(all).toContain('Mi 17.03. 18:00 Festival (Tag 1/2) (Ida)');
    expect(all).toContain('Do 18.03. 18:00 Festival (Tag 2/2) (Ida)');
    expect(all).toContain('Do 18.03. Aufgabe: Steuer → Sebastian');
    // schon laufender Urlaub: „noch bis“
    const g2 = agenda(cal, '2027-03-17', '2027-03-21');
    expect(g2[0].lines[0].text).toBe('Betty: Urlaub (Ostsee) · noch bis Fr 19.03.');
  });

  it('Widget-Plan: Termin mit Uhrzeit, Personen und Zuständigem', () => {
    const cal = buildCalendar([item({ kind: 'event', sub: 'sport', title: 'Turnen', owner: 'betty', persons: ['ida'], time: '16:00', place: 'Halle', start: '2027-03-17' })], data);
    const w = buildWidgetData(cal, '2027-03-15', new Date(2027, 2, 15, 8, 0));
    expect(w.plans[0].days[2]).toEqual({ date: '2027-03-17', cov: 'none', rows: [{ ic: 'event', main: 'Turnen', t: '16:00', sub: 'Ida → Betty · Halle', c: PERSONS.betty.color }] });
  });
});

describe('Änderungs-Hinweise', () => {
  it('beschreibt Einträge lesbar', () => {
    const trip = item({ kind: 'presence', mode: 'trip', persons: ['sebastian'], start: '2027-07-13', end: '2027-07-14', title: 'Messe Köln', by: 'sebastian', created: 1000, updated: 1500 });
    expect(describeChange(trip)).toEqual({ verb: 'new', text: 'Dienstreise Sebastian, Di 13.07.–Mi 14.07.2027 – Messe Köln' });
    const arzt = item({ kind: 'event', sub: 'arzt', title: 'Kinderarzt U8', persons: ['irma'], start: '2027-07-14', time: '15:30', endTime: '16:00', place: 'Praxis Dr. Müller', created: 1000, updated: 1000 + 600_000 });
    expect(describeChange(arzt)).toEqual({ verb: 'edit', text: 'Kinderarzt U8 (Irma), Mi 14.07.2027, 15:30–16:00, Praxis Dr. Müller' });
    expect(describeChange({ ...arzt, deleted: true })?.verb).toBe('del');
    expect(describeChange(item({ kind: 'shop', title: 'Milch', start: '2027-07-10' }))).toBeNull();
    expect(describeChange(item({ kind: 'config', start: '2027-01-01' }))).toBeNull();
  });
  it('meldet beim Eintragen eines Urlaubs nicht die technischen Umbauten bestehender Einträge', () => {
    const at = { by: 'sebastian' as PersonId, created: 1000 };
    const items = [
      item({ kind: 'presence', mode: 'vacation', persons: ['sebastian'], start: '2027-08-02', end: '2027-08-13', ...at, updated: 1100 }), // neu
      item({ kind: 'presence', mode: 'vacation', persons: ['sebastian'], start: '2027-08-02', end: '2027-08-03', ...at, created: 1, updated: 5_000_000 }), // gekürzter alter Eintrag
      item({ kind: 'presence', mode: 'homeoffice', persons: ['sebastian'], start: '2027-08-05', ...at, created: 1, deleted: true, updated: 5_000_000 }), // ersetzt
      item({ kind: 'event', title: 'Arzt', persons: [], start: '2027-08-04', ...at, updated: 5_000_000 }), // echte Änderung bleibt
    ];
    const r = annotateChanges(items);
    expect(r.map((x) => x._text !== undefined)).toEqual([true, false, false, true]);
  });
});

describe('Kalender-Ebenen', () => {
  const cal = buildCalendar(
    [
      item({ kind: 'birthday', title: 'Oma Helga', start: '1957-07-18' }),
      item({ kind: 'task', title: 'Geschenk', start: '2027-07-18', owner: 'betty' }),
      item({ kind: 'task', title: 'Erledigt', start: '2027-07-18', done: true }),
      item({ kind: 'event', sub: 'arzt', title: 'Arzt', start: '2027-07-18', persons: ['irma'] }),
      item({ kind: 'info', title: 'Stadtfest', start: '2027-07-18' }),
    ],
    data,
  );
  it('zählt Geburtstage, offene Aufgaben, Termine und Infos am Tag', () => {
    expect(marksOf(cal.day('2027-07-18'), '2027-07-12')).toEqual({ events: 1, tasks: 1, overdue: false, birthdays: 1, info: 1, total: 4 });
  });
  it('überfällige Aufgaben werden erkannt, abgewählte Ebenen ausgeblendet', () => {
    expect(marksOf(cal.day('2027-07-18'), '2027-07-20').overdue).toBe(true);
    const m = marksOf(cal.day('2027-07-18'), '2027-07-12', { events: false, tasks: true, birthdays: false });
    expect(m).toMatchObject({ events: 0, info: 0, birthdays: 0, tasks: 1, total: 1 });
  });
});

describe('Suche', () => {
  const items = [
    item({ kind: 'event', sub: 'arzt', title: 'Kinderarzt U8', persons: ['irma'], start: '2027-07-14', place: 'Praxis Dr. Müller', note: 'Impfpass mitbringen' }),
    item({ kind: 'presence', mode: 'vacation', persons: ['betty'], start: '2027-08-02', end: '2027-08-13', title: 'Ostsee' }),
    item({ kind: 'birthday', title: 'Oma Helga', start: '1957-07-18' }),
    item({ kind: 'task', title: 'Geschenk für Oma', start: '2027-07-10', owner: 'betty' }),
    item({ kind: 'shop', title: 'Milch', start: '2027-07-10', ts: 1 }),
    item({ id: 'list-drogerie', kind: 'list', shopList: true, title: 'Drogerie', start: '2027-07-10' }),
    item({ kind: 'shop', title: 'Shampoo', parent: 'list-drogerie', start: '2027-07-10', ts: 2 }),
    { ...item({ kind: 'event', title: 'Gelöscht', start: '2027-07-20' }), deleted: true },
    item({ kind: 'config', start: '2027-01-01', entitlement: 30 }),
  ];
  const today = '2027-07-12';
  it('findet in Titel, Notiz, Ort und Art – alle Suchwörter müssen passen', () => {
    expect(search(items, 'arzt', today)).toHaveLength(1);
    expect(search(items, 'impfpass', today)).toHaveLength(1); // Notiz
    expect(search(items, 'müller', today)).toHaveLength(1); // Ort
    expect(search(items, 'urlaub', today)[0].item.title).toBe('Ostsee'); // Art
    expect(search(items, 'betty ostsee', today)).toHaveLength(1);
    expect(search(items, 'arzt ostsee', today)).toHaveLength(0);
    expect(search(items, '  ', today)).toEqual([]);
    expect(search(items, 'gelöscht', today)).toEqual([]);
  });
  it('Geburtstag springt zum nächsten Auftreten, sortiert: kommende zuerst, dann Vergangenes, dann Einkauf', () => {
    const r = search(items, 'oma', today);
    expect(r.map((h) => [h.kind, h.date])).toEqual([['birthday', '2027-07-18'], ['task', '2027-07-10']]);
    const all = search(items, 'e', today); // „e“ kommt fast überall vor
    expect(all[all.length - 1].kind).toBe('shop');
    expect(search(items, 'oma', '2027-09-01')[0].date).toBe('2028-07-18'); // Geburtstag schon vorbei → nächstes Jahr
  });
  it('Einkaufslisten: als „Einkaufsliste“ gelistet und über „einkauf“ findbar, Artikel mit parent', () => {
    const l = search(items, 'drogerie', today);
    expect(l).toHaveLength(1);
    expect(l[0].text).toBe('Einkaufsliste: Drogerie');
    expect(l[0].date).toBe('');
    expect(search(items, 'einkauf drogerie', today)).toHaveLength(1); // shopList-Suchwörter enthalten „einkauf“
    expect(search(items, 'shampoo', today)[0].text).toBe('Shampoo');
  });
  it('erkennt Datumseingaben', () => {
    expect(parseDateQuery('14.7.', today)).toBe('2027-07-14');
    expect(parseDateQuery('3.11.26', today)).toBe('2026-11-03');
    expect(parseDateQuery('01.02.2028', today)).toBe('2028-02-01');
    expect(parseDateQuery('31.02.', today)).toBeNull();
    expect(parseDateQuery('arzt', today)).toBeNull();
  });
});

describe('Direktlinks', () => {
  it('parst Widget- und Schnellaktions-Links', () => {
    expect(parseLink('de.familie.planer://shop')).toEqual({ type: 'tab', tab: 'shop' });
    expect(parseLink('de.familie.planer://notes')).toEqual({ type: 'tab', tab: 'notes' });
    expect(parseLink('de.familie.planer://tasks')).toEqual({ type: 'tab', tab: 'tasks' });
    expect(parseLink('de.familie.planer://today')).toEqual({ type: 'today' });
    expect(parseLink('de.familie.planer://day/2027-07-12')).toEqual({ type: 'day', date: '2027-07-12' });
    expect(parseLink('de.familie.planer://new/event')).toEqual({ type: 'new', what: 'event' });
    expect(parseLink('de.familie.planer://new/shop')).toEqual({ type: 'new', what: 'shop' });
    expect(parseLink('de.familie.planer://day/morgen')).toBeNull();
    expect(parseLink('https://example.org/shop')).toBeNull();
    expect(parseLink('de.familie.planer://unbekannt')).toBeNull();
  });
});

describe('Mehrtägige Termine (Festival)', () => {
  const fest = item({ kind: 'event', title: 'Festival', start: '2027-07-09', end: '2027-07-11', time: '16:00' });
  const cal = buildCalendar([fest], data);
  it('erscheint an jedem Tag des Zeitraums', () => {
    for (const d of ['2027-07-09', '2027-07-10', '2027-07-11']) expect(cal.day(d).events.map((e) => e.id)).toContain(fest.id);
    expect(cal.day('2027-07-12').events).toHaveLength(0);
  });
  it('Uhrzeit nur am ersten Tag, danach „Tag x/y“', () => {
    expect(isMultiDay(fest)).toBe(true);
    expect(evText(fest, '2027-07-09')).toBe('16:00 Festival (Tag 1/3)');
    expect(evText(fest, '2027-07-10')).toBe('Festival (Tag 2/3)');
    expect(dayTag(item({ kind: 'event', start: '2027-07-09' }), '2027-07-09')).toBe('');
  });
  it('wiederkehrender Termin ist nicht mehrtägig', () => {
    expect(isMultiDay(item({ kind: 'event', start: '2027-07-05', end: '2027-09-05', recur: 'weekly' }))).toBe(false);
  });
  it('erinnert nur vor dem ersten Tag', () => {
    const morgen = buildNotices(cal, new Date('2027-07-01T10:00:00'), '2027-07-01').filter((x) => x.title === 'Morgen');
    expect(morgen).toHaveLength(1);
  });
  it('Beschreibung nennt den ganzen Zeitraum', () => {
    expect(describeChange({ ...fest, created: 1, updated: 1 })!.text).toContain('09.07.–So 11.07.2027');
  });
});

describe('Übersicht beim Eintragen', () => {
  const fest = item({ kind: 'info', title: 'Festival', start: '2027-07-09', end: '2027-07-11', away: true });
  const arzt = item({ kind: 'event', title: 'Arzt', start: '2027-07-10', time: '09:00' });
  const cal = buildCalendar([fest, arzt, vac('betty', '2027-07-05', '2027-07-16')], data);
  it('ein Tag: Kreise für zwei Tage davor/danach, Liste nur für den Tag', () => {
    const o = overview(cal, '2027-07-10', '2027-07-10');
    expect(o.days.map((d) => d.date)).toEqual(['2027-07-08', '2027-07-09', '2027-07-10', '2027-07-11', '2027-07-12']);
    expect(o.days.filter((d) => d.inRange)).toHaveLength(1);
    const texts = o.entries.map((e) => e.text);
    expect(texts).toContain('Festival (auswärts)');
    expect(texts).toContain('09:00 Arzt');
    expect(texts.some((t) => t.startsWith('Betty: Urlaub'))).toBe(true);
  });
  it('der bearbeitete Eintrag zählt nicht mit; Zeitraum fasst Tage zusammen', () => {
    const o = overview(cal, '2027-07-09', '2027-07-11', fest.id);
    expect(o.entries.map((e) => e.text)).not.toContain('Festival (auswärts)');
    expect(o.entries.find((e) => e.text.startsWith('Betty'))!.when).toBe('09.07.–11.07.');
    expect(o.days.find((d) => d.date === '2027-07-10')!.n).toBe(1); // Arzt (Betty-Urlaub am Samstag zählt nicht)
  });
});

describe('Wiederkehrende Aufgaben', () => {
  it('nächste Fälligkeit ab bisheriger Fälligkeit, Monatsende wird abgefangen', () => {
    expect(nextDue('2027-01-31', 'month')).toBe('2027-02-28');
    expect(nextDue('2028-01-31', 'month')).toBe('2028-02-29');
    expect(nextDue('2027-11-15', 'quarter')).toBe('2028-02-15');
    expect(nextDue('2027-12-30', 'week')).toBe('2028-01-06');
    expect(nextDue('2027-03-01', '2weeks')).toBe('2027-03-15');
    expect(nextDue('2028-02-29', 'year')).toBe('2029-02-28');
  });
  it('Beschreibung nennt den Rhythmus', () => {
    expect(describeChange(item({ kind: 'task', title: 'Kita-Beitrag', start: '2027-02-01', every: 'month', created: 1, updated: 1 }))!.text).toContain('(monatlich)');
  });
});

describe('Übernahme-Anfrage', () => {
  const base = item({ kind: 'event', title: 'Kinderarzt', start: '2027-03-10', created: 1, updated: 1 });
  it('Hinweistext je nach Stand', () => {
    expect(describeChange({ ...base, ask: { from: 'betty', to: 'sebastian', state: 'open', at: 1 } })!.text).toMatch(/^Bitte übernehmen \(Sebastian\): Kinderarzt/);
    expect(describeChange({ ...base, ask: { from: 'betty', to: 'sebastian', state: 'accepted', at: 1 } })!.text).toMatch(/^Übernimmt: /);
    expect(describeChange({ ...base, ask: { from: 'betty', to: 'sebastian', state: 'declined', at: 1 } })!.text).toMatch(/^Kann nicht übernehmen: /);
  });
});

describe('Brückentage-Tipps', () => {
  it('kommende Brücken, lohnendste zuerst, ohne schon von beiden verplante', () => {
    const cal0 = buildCalendar([], data);
    const tips = bridgeTips(cal0, '2027-01-02', 10);
    expect(tips.length).toBeGreaterThan(0);
    for (let i = 1; i < tips.length; i++) expect(tips[i - 1].total / tips[i - 1].cost).toBeGreaterThanOrEqual(tips[i].total / tips[i].cost);
    const first = tips[0];
    const cal1 = buildCalendar([vac('sebastian', first.gapStart, first.gapEnd), vac('betty', first.gapStart, first.gapEnd)], data);
    expect(bridgeTips(cal1, '2027-01-02', 10).map((t) => t.gapStart)).not.toContain(first.gapStart);
    const cal2 = buildCalendar([vac('betty', first.gapStart, first.gapEnd)], data);
    expect(bridgeTips(cal2, '2027-01-02', 10).find((t) => t.gapStart === first.gapStart)!.taken).toEqual(['betty']);
  });
  it('Jahresbilanz summiert Kosten und freie Tage', () => {
    const y = bridgeYear(buildCalendar([], data), 2027);
    expect(y.count).toBe(findBridges(buildCalendar([], data), 2027).length);
    expect(y.total).toBeGreaterThan(y.cost);
  });
});

describe('Listen und Infomappe', () => {
  const list = item({ kind: 'list', title: 'Packliste Urlaub', start: '2027-01-01' });
  const chk = item({ kind: 'check', title: 'Sonnencreme', parent: list.id, start: '2027-01-01' });
  const fact = item({ kind: 'fact', title: 'Kinderarzt Dr. Müller', contact: '0371 123', private: true, start: '2027-01-01' });
  it('erscheinen nicht im Kalender', () => {
    const cal = buildCalendar([list, chk, fact], data);
    expect(cal.day('2027-01-01').events).toHaveLength(0);
    expect(cal.day('2027-01-01').info).toHaveLength(0);
  });
  it('sind durchsuchbar, private Karten nicht im Lesezugriff', () => {
    expect(search([list, chk, fact], 'sonnencreme', '2027-01-01')[0].text).toBe('Sonnencreme – Packliste Urlaub');
    expect(search([list, chk, fact], 'kinderarzt', '2027-01-01')).toHaveLength(1);
    expect(search([list, chk, fact], 'kinderarzt', '2027-01-01', 40, { hidePrivate: true })).toHaveLength(0);
  });
});

describe('Fristen mit Vorlauf (Ablaufdaten)', () => {
  const ausweis = item({ kind: 'task', title: 'Personalausweis Betty', start: '2031-06-15', lead: '3m', created: 1, updated: 1 });
  it('Vorlauf und Zustand', () => {
    expect(remindFrom('2031-06-15', '3m')).toBe('2031-03-15');
    expect(remindFrom('2031-06-15', '2w')).toBe('2031-06-01');
    expect(remindFrom('2031-05-31', '1m')).toBe('2031-04-30');
    expect(isDormant(ausweis, '2027-01-01')).toBe(true);
    expect(isDueSoon(ausweis, '2031-03-15')).toBe(true);
    expect(isDueSoon(ausweis, '2031-06-16')).toBe(false); // abgelaufen → überfällig
  });
  it('vorgemerkte Fristen zählen im Widget nicht als offen', () => {
    const cal = buildCalendar([ausweis, item({ kind: 'task', title: 'Geschenk', start: '2027-01-05' })], data);
    expect(buildWidgetData(cal, '2027-01-01', new Date('2027-01-01T10:00:00')).taskN).toBe(1);
    expect(buildWidgetData(cal, '2031-04-01', new Date('2031-04-01T10:00:00')).taskN).toBe(2);
  });
  it('Benachrichtigung am ersten Tag des Vorlaufs', () => {
    const cal = buildCalendar([ausweis], data);
    const n = buildNotices(cal, new Date('2031-03-01T10:00:00'), '2031-03-01').filter((x) => x.title === 'Frist beachten');
    expect(n).toHaveLength(1);
    expect(n[0].body).toBe('Personalausweis Betty: läuft am 15.06.2031 ab – jetzt kümmern');
  });
  it('Beschreibung', () => {
    expect(describeChange(ausweis)!.text).toBe('Frist: Personalausweis Betty, läuft ab So 15.06.2031, Erinnerung 3 Monate vorher');
  });
});

describe('Mahlzeiten (fortlaufende Liste, Pool, Tauschen)', () => {
  const m = (id: string, start: string, extra: Partial<Item> = {}) => item({ id, kind: 'meal', title: `Essen ${id}`, start, ...extra });
  it('Geplant/Pool/Erledigt getrennt; Pool zeitlich absteigend (neueste zuerst, alte hinten)', () => {
    const items = [
      m('a', '2027-07-12'),
      m('b', '2027-07-10', { pool: true }),
      m('c', '2027-07-14', { pool: true }),
      m('d', '2027-07-11', { done: true }),
      m('e', '2027-07-13', { deleted: true }),
    ];
    expect(plannedMeals(items).map((x) => x.id)).toEqual(['a']);
    expect(poolMeals(items).map((x) => x.id)).toEqual(['c', 'b']);
    expect(doneMeals(items).map((x) => x.id)).toEqual(['d']);
    expect(mealOn(items, '2027-07-12')?.id).toBe('a');
    expect(mealOn(items, '2027-07-10')).toBeUndefined(); // Pool-Eintrag belegt keinen Tag
  });
  it('Rollover: vergangene, nicht bestätigte Mahlzeiten → Pool (heute noch nicht)', () => {
    const items = [m('a', '2027-07-10'), m('b', '2027-07-12'), m('c', '2027-07-10', { done: true }), m('d', '2027-07-09', { pool: true })];
    expect(overdueMeals(items, '2027-07-11').map((x) => x.id)).toEqual(['a']);
    expect(overdueMeals(items, '2027-07-12').map((x) => x.id)).toEqual(['a']); // heute selbst noch nicht
    expect(overdueMeals(items, '2027-07-13').map((x) => x.id)).toEqual(['a', 'b']);
  });
  it('Tauschen Tag ↔ Tag: die Tage tauschen', () => {
    const [a, b] = swapMeals(m('a', '2027-07-12'), m('b', '2027-07-14'));
    expect(a.start).toBe('2027-07-14');
    expect(b.start).toBe('2027-07-12');
    expect(a.pool).toBeUndefined();
  });
  it('Tauschen Tag ↔ Pool: Pool-Eintrag übernimmt den Tag, Tag-Eintrag wandert in den Pool', () => {
    const [a, b] = swapMeals(m('a', '2027-07-12'), m('p', '2027-07-08', { pool: true }));
    expect(a.pool).toBe(true);
    expect(a.start).toBe('2027-07-12');
    expect(b.pool).toBe(false);
    expect(b.start).toBe('2027-07-12');
  });
  it('Tauschen Pool ↔ Pool: unverändert', () => {
    const [a, b] = swapMeals(m('p', '2027-07-08', { pool: true }), m('q', '2027-07-09', { pool: true }));
    expect(a.pool).toBe(true);
    expect(b.pool).toBe(true);
    expect(a.start).toBe('2027-07-08');
  });
  it('Pool -> naechster freier Tag nach heute (heute zaehlt nicht)', () => {
    const items = [m('a', '2027-07-12'), m('b', '2027-07-13'), m('t', '2027-07-11')];
    expect(nextFreeMealDay(items, '2027-07-11')).toBe('2027-07-14'); // 12./13. belegt, heute nicht
    expect(nextFreeMealDay([], '2027-07-11')).toBe('2027-07-12'); // alles frei -> morgen
    expect(nextFreeMealDay([m('x', '2027-07-12')], '2027-07-12')).toBe('2027-07-13'); // heute selbst frei -> trotzdem nicht heute
  });
  it('Suche findet Mahlzeiten (auch Stichwort Pool), Beschreibung für Hinweise', () => {
    const items = [m('a', '2027-07-12', { title: 'Spinat' })];
    expect(search(items, 'spinat', '2027-07-11')[0].text).toContain('Mahlzeit: Spinat');
    expect(search(items, 'pool', '2027-07-11')).toHaveLength(1);
    expect(describeChange(m('p', '2027-07-08', { pool: true, title: 'Suppe' }))!.text).toContain('Mahlzeit: Suppe');
    expect(describeChange(m('p', '2027-07-08', { pool: true, title: 'Suppe' }))!.text).toContain('(Pool)');
  });
});

describe('ICS-Export (toIcs) – Termineinladung', () => {
  const now = new Date(Date.UTC(2027, 0, 5, 10, 30, 0));
  it('Termin mit Uhrzeit: METHOD:REQUEST, TZID Europe/Berlin, DTSTART/DTEND, alle Felder', () => {
    const ics = toIcs({ uid: 'ev1', title: 'Kinderarzt U8', start: '2027-03-10', end: '2027-03-10', time: '15:00', endTime: '15:30', place: 'Praxis Dr. M., Markt 3', contact: '0371 123456', link: 'https://example.de', note: 'Impfpass\nmitbringen', persons: ['Ida'] }, now);
    expect(ics).toContain('BEGIN:VCALENDAR\r\nVERSION:2.0');
    expect(ics).toContain('METHOD:REQUEST');
    expect(ics).toContain('UID:ev1@familienplaner');
    expect(ics).toContain('DTSTAMP:20270105T103000Z');
    expect(ics).toContain('DTSTART;TZID=Europe/Berlin:20270310T150000');
    expect(ics).toContain('DTEND;TZID=Europe/Berlin:20270310T153000');
    expect(ics).not.toContain('DURATION');
    expect(ics).toContain('SUMMARY:Kinderarzt U8');
    expect(ics).toContain('LOCATION:Praxis Dr. M.\\, Markt 3');
    expect(ics).toContain('CONTACT:0371 123456');
    expect(ics).toContain('DESCRIPTION:Betroffen: Ida\\nImpfpass\\nmitbringen');
    expect(ics).toContain('URL:https://example.de');
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });
  it('ohne End-Uhrzeit: DURATION PT1H; Allday: VALUE=DATE mit exklusivem DTEND (+1 Tag)', () => {
    const timed = toIcs({ uid: 'a', title: 'X', start: '2027-03-10', end: '2027-03-10', time: '09:00' }, now);
    expect(timed).toContain('DURATION:PT1H');
    const allday = toIcs({ uid: 'b', title: 'Fest', start: '2027-05-01', end: '2027-05-03' }, now);
    expect(allday).toContain('DTSTART;VALUE=DATE:20270501');
    expect(allday).toContain('DTEND;VALUE=DATE:20270504'); // exklusiv
    const oneDay = toIcs({ uid: 'c', title: 'Fest', start: '2027-05-01', end: '2027-05-01' }, now);
    expect(oneDay).toContain('DTEND;VALUE=DATE:20270502');
  });
  it('mehrtägig mit Uhrzeit: DTEND am letzten Tag; Wiederholung -> RRULE', () => {
    const multi = toIcs({ uid: 'm', title: 'Festival', start: '2027-07-10', end: '2027-07-12', time: '18:00', endTime: '23:00' }, now);
    expect(multi).toContain('DTSTART;TZID=Europe/Berlin:20270710T180000');
    expect(multi).toContain('DTEND;TZID=Europe/Berlin:20270712T230000');
    expect(toIcs({ uid: 'w', title: 'Y', start: '2027-03-10', end: '2027-03-10', recur: 'weekly' }, now)).toContain('RRULE:FREQ=WEEKLY');
    expect(toIcs({ uid: 'mo', title: 'Y', start: '2027-03-10', end: '2027-03-10', recur: 'monthly' }, now)).toContain('RRULE:FREQ=MONTHLY\r\n');
    // ab dem 29.: „dieser Tag, sonst der letzte des Monats“
    expect(toIcs({ uid: 'm31', title: 'Y', start: '2027-01-31', end: '2027-01-31', recur: 'monthly' }, now)).toContain('RRULE:FREQ=MONTHLY;BYMONTHDAY=28,29,30,31;BYSETPOS=-1');
    expect(toIcs({ uid: 'm29', title: 'Y', start: '2027-01-29', end: '2027-01-29', recur: 'monthly' }, now)).toContain('RRULE:FREQ=MONTHLY;BYMONTHDAY=28,29;BYSETPOS=-1');
  });
  it('Escaping von ; , \\ und Zeilenumbrüchen im Titel', () => {
    const ics = toIcs({ uid: 'e', title: 'Elternabend; Raum 3, OG\nachmittags', start: '2027-03-10', end: '2027-03-10' }, now);
    expect(ics).toContain('SUMMARY:Elternabend\\; Raum 3\\, OG\\nachmittags');
  });
  it('Zeilenfaltung auf max. 75 Oktette (nie mitten im UTF-8-Zeichen) – Roundtrip über parseIcs', () => {
    const note = 'Sehr lange Notiz mit Umlauten äöüß und vielen Wörtern, damit die Zeile gefaltet werden muss – ' + 'x'.repeat(120);
    const ics = toIcs({ uid: 'f', title: 'Faltung', start: '2027-03-10', end: '2027-03-10', note }, now);
    for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(ics).toContain('\r\n '); // Fortsetzungszeile
    const evs = parseIcs(ics);
    expect(evs).toHaveLength(1);
    expect(evs[0]).toMatchObject({ title: 'Faltung', start: '2027-03-10', end: '2027-03-10', note });
  });
});

describe('Einladung (invitePayload / validInvite / inviteMail)', () => {
  const ev = item({ kind: 'event', start: '2027-08-14', title: 'Kinderarzt U8', time: '15:00', endTime: '16:00', place: 'Praxis', contact: '0371 1', link: 'https://x.de', note: 'Impfpass', persons: ['ida'] });
  it('invitePayload: löst Personen zu Namen auf, trimmt die Adresse', () => {
    const p = invitePayload(ev, '  oma@example.de ', 'sebastian');
    expect(p.to).toBe('oma@example.de');
    expect(p.sender).toBe('Sebastian');
    expect(p.item.persons).toEqual(['Ida']);
    expect(p.item.title).toBe('Kinderarzt U8');
    expect(p.item.time).toBe('15:00');
  });
  it('validInvite: gültiger Payload ok, ungültige Fälle abgelehnt', () => {
    const p = invitePayload(ev, 'oma@example.de', 'betty');
    const ok = validInvite(p);
    expect(ok.ok).toBe(true);
    expect(validInvite(null).ok).toBe(false);
    expect(validInvite({ to: 'kaputt', item: p.item }).ok).toBe(false);
    expect(validInvite({ to: 'a@b.de', item: { ...p.item, start: '2027-08-15', end: '2027-08-14' } }).ok).toBe(false); // Ende vor Start
    expect(validInvite({ to: 'a@b.de', item: { ...p.item, time: '25:00' } }).ok).toBe(false);
    expect(validInvite({ to: 'a@b.de', item: { ...p.item, start: 'kaputt' } }).ok).toBe(false);
    expect(validInvite({ to: 'a@b.de', item: { ...p.item, id: '' } }).ok).toBe(false);
    expect(validInvite({ to: 'a@b.de', item: { ...p.item, recur: 'daily' as never } }).ok).toBe(false);
    expect(validInvite({ to: 'a@b.de', item: { ...p.item, persons: ['x', 5 as never] } }).ok).toBe(false);
    expect(validInvite({ to: 'a@b.de', item: { ...p.item, title: 'y'.repeat(301) } }).ok).toBe(false);
    expect(validInvite({ to: 'a@b.de', item: { ...p.item, note: 7 as never } }).ok).toBe(false);
    expect(validInvite({ to: 'a@b.de', sender: 3 as never, item: p.item }).ok).toBe(false);
    expect(validInvite({ to: `${'a'.repeat(300)}@x.de`, item: p.item }).ok).toBe(false);
  });
  it('EMAIL_RE', () => {
    expect(EMAIL_RE.test('oma@example.de')).toBe(true);
    expect(EMAIL_RE.test('a.b+tag@sub.domain.co')).toBe(true);
    expect(EMAIL_RE.test('kaputt')).toBe(false);
    expect(EMAIL_RE.test('a@b')).toBe(false);
    expect(EMAIL_RE.test('a b@c.de')).toBe(false);
  });
  it('whenText: eintägig/ganztägig/mehrtägig mit und ohne Uhrzeit (14.08.2027 = Samstag)', () => {
    expect(dow('2027-08-14')).toBe(5);
    expect(whenText({ id: 'x', start: '2027-08-14', end: '2027-08-14', time: '15:00', endTime: '16:00', persons: [] })).toBe('Samstag, 14.08.2027, 15:00–16:00 Uhr');
    expect(whenText({ id: 'x', start: '2027-08-14', end: '2027-08-14', time: '15:00', persons: [] })).toBe('Samstag, 14.08.2027, 15:00 Uhr');
    expect(whenText({ id: 'x', start: '2027-08-14', end: '2027-08-14', persons: [] })).toBe('Samstag, 14.08.2027 (ganztägig)');
    expect(whenText({ id: 'x', start: '2027-08-14', end: '2027-08-16', persons: [] })).toBe('Samstag, 14.08.2027 – Montag, 16.08.2027');
    expect(whenText({ id: 'x', start: '2027-08-14', end: '2027-08-16', time: '18:00', endTime: '23:00', persons: [] })).toBe('Samstag, 14.08.2027, 18:00 Uhr – Montag, 16.08.2027, 23:00 Uhr');
    expect(whenText({ id: 'x', start: '2027-08-14', end: '2027-08-16', time: '18:00', persons: [] })).toBe('Samstag, 14.08.2027 – Montag, 16.08.2027, ab 18:00 Uhr');
  });
  it('inviteMail: Betreff + Text mit allen Details und Grußzeile', () => {
    const m = inviteMail(invitePayload(ev, 'oma@example.de', 'sebastian'));
    expect(m.subject).toContain('Einladung: Kinderarzt U8');
    expect(m.subject).toContain('Samstag, 14.08.2027, 15:00–16:00 Uhr');
    expect(m.text).toContain('du bist eingeladen zu „Kinderarzt U8“');
    expect(m.text).toContain('Betroffen: Ida');
    expect(m.text).toContain('Ort: Praxis');
    expect(m.text).toContain('Kontakt: 0371 1');
    expect(m.text).toContain('Link: https://x.de');
    expect(m.text).toContain('Notiz: Impfpass');
    expect(m.text).toContain('termin.ics');
    expect(m.text).toContain('Liebe Grüße, Sebastian (Familienplaner)');
    const noSender = inviteMail({ to: 'x@y.de', item: { id: 'i', start: '2027-08-14', end: '2027-08-14', persons: [] } });
    expect(noSender.subject).toContain('Einladung: Termin');
    expect(noSender.text).toContain('Liebe Grüße, Familienplaner');
    expect(noSender.text).not.toContain('Ort:');
  });
});

describe('Mehrere Zuständige', () => {
  it('owners mit Rückfall auf owner, Namen, Filter', () => {
    expect(ownersOf({ owner: 'betty' })).toEqual(['betty']);
    expect(ownersOf({ owner: 'sebastian', owners: ['sebastian', 'betty'] })).toEqual(['sebastian', 'betty']);
    expect(withOwners(['sebastian', 'betty'])).toEqual({ owner: 'sebastian', owners: ['sebastian', 'betty'] });
    expect(withOwners(['betty'])).toEqual({ owner: 'betty', owners: undefined });
    expect(withOwners([])).toEqual({ owner: null, owners: undefined });
    const e = item({ kind: 'event', title: 'Elternabend', start: '2027-03-16', persons: ['ida'], ...withOwners(['sebastian', 'betty']) });
    expect(ownerNames(e)).toBe('Sebastian & Betty');
    expect(relevant(e, ['betty'])).toBe(true); // zweite Zuständige zählt beim Personenfilter
  });

  it('„nicht vor Ort“ nur, wenn keiner der Zuständigen da ist', () => {
    const e = item({ kind: 'event', title: 'Elternabend', start: '2027-03-16', ...withOwners(['sebastian', 'betty']) });
    const trip = item({ kind: 'presence', mode: 'trip', persons: ['sebastian'], start: '2027-03-16' });
    expect(buildCalendar([e, trip], data).day('2027-03-16').warnings).toEqual([]);
    const trip2 = item({ kind: 'presence', mode: 'trip', persons: ['betty'], start: '2027-03-16' });
    expect(buildCalendar([e, trip, trip2], data).day('2027-03-16').warnings).toEqual(['Elternabend: Sebastian & Betty sind nicht vor Ort']);
    const w = buildWidgetData(buildCalendar([e], data), '2027-03-16', new Date(2027, 2, 16, 8, 0));
    expect(w.plans[0].days[0].rows.find((r) => r.main === 'Elternabend')?.sub).toBe('→ Sebastian & Betty');
  });
});

describe('Betreuung ignorieren', () => {
  it('ignorierter Bedarf: keine Ampel, keine Lücke, aber nachvollziehbar', () => {
    const care = item({ kind: 'care', title: 'Schließtag Kita', persons: ['irma'], start: '2027-03-15', end: '2027-03-19' });
    const ign = item({ kind: 'cover', ignore: true, title: 'Ignoriert', persons: ['irma'], start: '2027-03-15', end: '2027-03-19' });
    const before = buildCalendar([care], data);
    expect(before.day('2027-03-16').coverage).toBe('gap');
    expect(gapRuns(before, '2027-03-01', '2027-03-31')[0]).toMatchObject({ start: '2027-03-15', end: '2027-03-19', children: ['irma'] });
    const cal = buildCalendar([care, ign], data);
    const d = cal.day('2027-03-16');
    expect(d.coverage).toBe('none');
    expect(d.needs).toEqual([]);
    expect(d.ignored).toEqual([{ child: 'irma', reason: 'Schließtag Kita' }]);
    expect(d.ignoredBy.map((c) => c.id)).toEqual([ign.id]);
    expect(d.cover).toEqual([]); // zählt nicht als „Betreuung durch Dritte“
    expect(gapRuns(cal, '2027-03-01', '2027-03-26')).toEqual([]); // ab 30.03. Osterferien = echte Lücke
  });
  it('gilt nur für das genannte Kind', () => {
    const care = item({ kind: 'care', title: 'Krank', persons: ['ida', 'irma'], start: '2027-03-16' });
    const ign = item({ kind: 'cover', ignore: true, persons: ['irma'], start: '2027-03-16' });
    const d = buildCalendar([care, ign], data).day('2027-03-16');
    expect(d.needs.map((n) => n.child)).toEqual(['ida']);
    expect(d.coverage).toBe('gap');
  });
});

describe('Einkauf: Mengen und Gänge', () => {
  it('Mengen aus der Eingabe lösen', () => {
    expect(parseShop('2 Milch')).toEqual({ title: 'Milch', qty: '2×' });
    expect(parseShop('Milch x2')).toEqual({ title: 'Milch', qty: '2×' });
    expect(parseShop('500g Mehl')).toEqual({ title: 'Mehl', qty: '500 g' });
    expect(parseShop('Mehl 500 g')).toEqual({ title: 'Mehl', qty: '500 g' });
    expect(parseShop('2 Dosen Tomaten')).toEqual({ title: 'Tomaten', qty: '2 Dosen' });
    expect(parseShop('1,5 l Wasser')).toEqual({ title: 'Wasser', qty: '1,5 l' });
    expect(parseShop('7up')).toEqual({ title: '7up' });
    expect(shopText({ title: 'Milch', qty: '2×' })).toBe('2× Milch');
  });
  it('Gänge raten – Wortende zählt bei Komposita', () => {
    const cases: [string, string][] = [['Reis', 'vorrat'], ['Eis', 'tk'], ['Vollmilch', 'kuehl'], ['Orangensaft', 'getraenke'], ['Kirschtomaten', 'obst'], ['Hackfleisch', 'fleisch'], ['Klopapier', 'drogerie'], ['Toastbrot', 'brot'], ['Geschenkpapier', 'sonst']];
    for (const [t, c] of cases) expect(guessShopCat(t), t).toBe(c);
  });
  it('gemerkter Gang und Gruppierung in Ladenreihenfolge', () => {
    const a = item({ kind: 'shop', title: 'Erdnussbutter', shopCat: 'vorrat', start: '2027-01-01', updated: 5 });
    expect(learnedShopCat([a], 'erdnussbutter')).toBe('vorrat');
    const list = [item({ kind: 'shop', title: 'Klopapier', start: '2027-01-01' }), item({ kind: 'shop', title: 'Milch', start: '2027-01-01' }), item({ kind: 'shop', title: 'Bananen', start: '2027-01-01' }), a];
    expect(groupShop(list).map((g) => g.label)).toEqual(['Obst & Gemüse', 'Kühlregal', 'Vorrat & Konserven', 'Drogerie']);
  });
});

describe('Mahlzeiten: Zutaten', () => {
  it('Freitext → Liste, gemerkte Zutaten vom gleichen Gericht', () => {
    expect(parseIngredients('500 g Spaghetti\nHack, Tomaten ,  \nHack')).toEqual(['500 g Spaghetti', 'Hack', 'Tomaten']);
    const old = item({ kind: 'meal', title: 'Spaghetti Bolognese', start: '2027-01-01', ingredients: ['Spaghetti', 'Hack'] });
    const neu = item({ kind: 'meal', title: 'spaghetti bolognese ', start: '2027-02-01' });
    expect(ingredientsOf(neu, [old, neu])).toEqual(['Spaghetti', 'Hack']);
    expect(ingredientsOf({ ...neu, ingredients: ['Zucchini'] }, [old, neu])).toEqual(['Zucchini']);
    expect(ingredientsOf(item({ kind: 'meal', title: 'Pizza', start: '2027-02-02' }), [old])).toEqual([]);
  });
});

describe('Notizen', () => {
  const list = item({ kind: 'list', noteList: true, title: 'Geschenke', start: '2027-07-01' });
  const all = [
    list,
    item({ kind: 'check', parent: list.id, title: 'Puzzle für Irma', start: '2027-07-01' }),
    item({ kind: 'check', title: 'Keller aufräumen', start: '2027-07-01' }),
    item({ kind: 'check', title: 'schon erledigt', done: true, start: '2027-07-01' }),
    item({ kind: 'check', parent: 'checkliste', title: 'Zelt', start: '2027-07-01' }), // Punkt einer Checkliste
  ];

  it('zählt nur offene Notizen, nicht die Punkte von Checklisten', () => {
    expect(openNoteCount(all)).toBe(2);
    expect(buildWidgetData(buildCalendar(all, data), '2027-07-12', new Date(2027, 6, 12, 8, 0)).noteN).toBe(2);
  });

  it('ist über die Suche findbar, im Lesezugriff aber verborgen', () => {
    expect(search(all, 'puzzle', '2027-07-12')[0].text).toBe('Puzzle für Irma – Geschenke');
    expect(search(all, 'keller', '2027-07-12')[0].text).toBe('Keller aufräumen – Notizen');
    expect(search(all, 'puzzle', '2027-07-12', 40, { hidePrivate: true })).toEqual([]);
  });

  it('„Nur für mich“: für andere weder gezählt noch findbar', () => {
    const mine = item({ kind: 'list', noteList: true, onlyFor: 'betty', title: 'Für Sebastian', start: '2027-07-01' });
    const notes = [mine, item({ kind: 'check', parent: mine.id, title: 'Uhr', start: '2027-07-01' })];
    expect(openNoteCount(notes, 'betty')).toBe(1);
    expect(openNoteCount(notes, 'sebastian')).toBe(0);
    expect(search(notes, 'uhr', '2027-07-12', 40, { me: 'betty' })).toHaveLength(1);
    expect(search(notes, 'uhr', '2027-07-12', 40, { me: 'sebastian' })).toEqual([]);
    expect(search(notes, 'sebastian', '2027-07-12', 40, { me: 'sebastian' })).toEqual([]);
    const cal = buildCalendar(notes, data);
    expect(buildWidgetData(cal, '2027-07-12', new Date(2027, 6, 12, 8, 0), 'dark', undefined, 'sebastian').noteN).toBe(0);
  });

  it('Widget-Zeilen bringen ihr Sprungziel mit', () => {
    const cal = buildCalendar(
      [item({ kind: 'task', title: 'Anmeldung', start: '2027-07-12' }), item({ kind: 'birthday', title: 'Oma', start: '1950-07-15' }), item({ kind: 'meal', title: 'Suppe', start: '2027-07-12' })],
      data,
    );
    const w = buildWidgetData(cal, '2027-07-12', new Date(2027, 6, 12, 8, 0));
    expect(w.plans[0].days[0].rows.map((r) => r.link)).toEqual(expect.arrayContaining(['tasks', 'meals']));
    expect(w.plans[0].days.flatMap((d) => d.rows).find((r) => r.ic === 'cake')?.link).toBe('birthdays');
  });
});
