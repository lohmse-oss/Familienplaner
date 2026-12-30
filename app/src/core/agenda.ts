import { dayTag, evText, needsOwner, timeOn, type Calendar } from './calendar';
import { addDays, ageOn, dow, fmtShort, range, WD } from './dates';
import { ALL_LAYERS, type Layers } from './layers';
import { MODE_LABEL, ownerNames, ownersOf, PARENTS, PERSONS, type Item, type PersonId } from './types';

/**
 * „Was läuft diese Woche?“ – eine aufgeräumte Liste je Tag für Startseite und Text-Widget.
 * Mehrtägiges (Urlaub, Dienstreise, Ferien, Betreuungsbedarf, Festival …) steht nur einmal am ersten Tag
 * mit „bis …“ statt an jedem Tag erneut; Termine, Events, Aufgaben und Geburtstage stehen an ihrem Tag.
 */
export type AgendaIcon = 'flag' | 'school' | 'palm' | 'plane' | 'home' | 'baby' | 'hand' | 'addcal' | 'ticket' | 'tasks' | 'cake' | 'warn';
export interface AgendaLine {
  key: string;
  icon: AgendaIcon;
  text: string;
  alert?: boolean; // rot: Betreuung ungeklärt, Termin ohne Zuständigen, Warnung
  item?: Item; // zum Öffnen/Bearbeiten
  // Dieselbe Zeile in Einzelteilen – fürs Widget, das Uhrzeit, Titel und Zusatz getrennt setzt
  time?: string; // „15:00“ (fehlt = ganztägig)
  main?: string; // Titel ohne Uhrzeit und Zusätze
  sub?: string[]; // Zusätze: Personen, Ort, „Tag 2/3“ …
  who?: PersonId; // wessen Farbe die Zeile trägt
  until?: string; // „bis Fr 25.12.“ / „noch bis …“ / „letzter Tag“ (nur Mehrtägiges)
}
export interface AgendaDay {
  date: string;
  head: string; // „Mi 23.12.“
  lines: AgendaLine[];
}

const day = (s: string) => `${WD[dow(s)]} ${fmtShort(s)}`;
const names = (ps: PersonId[]) => (ps.length >= 4 ? 'Familie' : ps.map((p) => PERSONS[p].name).join(', '));

/**
 * Zeitraum „diese Woche“ ab übermorgen (heute und morgen haben auf der Startseite eigene Karten) bis Sonntag.
 * Bleibt davon höchstens der Sonntag (Fr–So), reicht er bis Sonntag der nächsten Woche.
 */
export function weekWindow(t: string): { from: string; to: string; title: string } {
  const from = addDays(t, 2);
  let to = addDays(t, 6 - dow(t));
  let title = 'Rest der Woche';
  if (to <= from) {
    title = from === to ? 'Sonntag & nächste Woche' : 'Nächste Woche'; // Fr: ab Sonntag · Sa: ab Montag
    to = addDays(to, 7);
  }
  return { from, to, title };
}

export function agenda(cal: Calendar, from: string, to: string, L: Layers = ALL_LAYERS): AgendaDay[] {
  const out = new Map<string, AgendaLine[]>();
  const spans = new Map<string, { line: AgendaLine; first: string; last: string; startedBefore: boolean; alert: boolean }>();
  const push = (date: string, l: AgendaLine) => {
    const list = out.get(date);
    if (list) list.push(l);
    else out.set(date, [l]);
  };
  /** Mehrtägiges nur am ersten sichtbaren Tag eintragen, danach nur das Enddatum fortschreiben. */
  const span = (date: string, l: AgendaLine, startedBefore: boolean, alert = false) => {
    const cur = spans.get(l.key);
    if (cur) {
      cur.last = date;
      cur.alert ||= alert;
      return;
    }
    spans.set(l.key, { line: l, first: date, last: date, startedBefore, alert });
    push(date, l);
  };

  for (const date of range(from, to)) {
    const d = cal.day(date);
    if (d.holiday) push(date, { key: `hol:${date}`, icon: 'flag', text: `Feiertag: ${d.holiday}`, main: d.holiday, sub: ['Feiertag'] });
    const schoolNeed = d.school.join(', ');
    for (const s of d.school) span(date, { key: `sch:${s}`, icon: 'school', text: s, main: s }, date === from && cal.day(addDays(date, -1)).school.includes(s), d.coverage === 'gap' && d.needs.some((n) => n.reason === schoolNeed));

    // Anwesenheit der Eltern (nur Abweichungen vom Büro)
    for (const p of PARENTS) {
      const s = d.parents[p];
      if (!s.item || (s.status !== 'vacation' && s.status !== 'trip' && s.status !== 'homeoffice')) continue;
      const it = s.item;
      span(date, {
        key: `pr:${p}:${it.id}`,
        icon: s.status === 'trip' ? 'plane' : s.status === 'vacation' ? 'palm' : 'home',
        text: `${PERSONS[p].name}: ${MODE_LABEL[s.status]}${it.title ? ` (${it.title})` : ''}${s.away && s.status === 'vacation' ? ' – verreist' : ''}`,
        item: it,
        main: `${PERSONS[p].name} · ${MODE_LABEL[s.status]}`,
        sub: [it.title ?? '', s.away && s.status === 'vacation' ? 'verreist' : ''].filter(Boolean),
        who: p,
      }, it.start < from);
    }

    // Betreuung: Bedarf (rot, wenn ungeklärt) und Betreuung durch Dritte
    for (const n of d.needs.filter((n) => n.reason !== schoolNeed)) // Ferien stehen schon oben als eigene Zeile
      span(date, { key: `need:${n.child}:${n.reason}`, icon: 'baby', text: `${PERSONS[n.child].name}: ${n.reason}`, main: `Betreuung ${PERSONS[n.child].name}`, sub: [n.reason], who: n.child }, false, d.coverage === 'gap');
    for (const c of d.cover) span(date, { key: `cov:${c.id}`, icon: 'hand', text: `Betreuung durch ${c.title || 'Dritte'}${c.persons.length ? ` (${names(c.persons)})` : ''}`, item: c, main: `Betreuung durch ${c.title || 'Dritte'}`, sub: c.persons.length ? [names(c.persons)] : [] }, c.start < from);

    // Termine und Events stehen an jedem ihrer Tage (mit Uhrzeit und „Tag x/y“) – man muss ja jeden Tag hin
    if (L.events) {
      for (const e of d.events) {
        const who = e.persons.length ? ` (${names(e.persons)})` : '';
        const os = ownersOf(e);
        const owner = os.length ? (os.every((o) => e.persons.includes(o)) ? '' : ` → ${ownerNames(e)}`) : needsOwner(e) ? ' · wer kümmert sich?' : '';
        const arrow = os.length && !os.every((o) => e.persons.includes(o)) ? `→ ${ownerNames(e)}` : ''; // „Ida → Betty“: für wen, wer kümmert sich
        push(date, {
          key: `ev:${e.id}:${date}`,
          icon: 'addcal',
          text: `${evText(e, date)}${who}${owner}`,
          alert: !os.length && needsOwner(e),
          item: e,
          time: timeOn(e, date) ?? undefined,
          main: e.title || 'Termin',
          sub: [dayTag(e, date), [e.persons.length ? names(e.persons) : '', arrow].filter(Boolean).join(' '), !os.length && needsOwner(e) ? 'wer kümmert sich?' : '', e.place ?? ''].filter(Boolean),
          who: e.owner ?? e.persons[0],
        });
      }
      for (const i of d.info)
        push(date, {
          key: `in:${i.id}:${date}`,
          icon: 'ticket',
          text: `${evText(i, date)}${i.persons.length ? ` (${names(i.persons)})` : ''}${i.away ? ' (auswärts)' : ''}`,
          item: i,
          time: timeOn(i, date) ?? undefined,
          main: i.title || 'Event',
          sub: [dayTag(i, date), i.persons.length ? names(i.persons) : '', i.away ? 'auswärts' : '', i.place ?? ''].filter(Boolean),
          who: i.persons[0],
        });
    }
    if (L.tasks)
      for (const x of d.tasks.filter((x) => !x.done))
        push(date, { key: `tk:${x.id}`, icon: 'tasks', text: `Aufgabe: ${x.title || ''}${x.owner ? ` → ${ownerNames(x)}` : ''}`, item: x, main: x.title || 'Aufgabe', sub: x.owner ? [ownerNames(x)] : [], who: x.owner ?? undefined });
    if (L.birthdays)
      for (const b of d.birthdays) {
        const age = ageOn(b.start, date);
        push(date, { key: `bd:${b.id}:${date}`, icon: 'cake', text: `Geburtstag: ${b.title || ''}${age > 0 ? ` (${age})` : ''}`, item: b, main: b.title || 'Geburtstag', sub: [age > 0 ? `wird ${age}` : 'Geburtstag'] });
      }
    for (const w of d.warnings) push(date, { key: `w:${date}:${w}`, icon: 'warn', text: w, alert: true });
  }

  // Zeiträume beschriften: „bis Fr 25.12.“ bzw. „noch bis …“, wenn sie schon vorher begonnen haben
  for (const s of spans.values()) {
    if (s.alert) s.line.alert = true;
    let realEnd = s.line.item && !s.line.item.recur ? s.line.item.end : s.last; // echtes Ende auch jenseits des Fensters
    if (s.line.icon === 'school') {
      const name = s.line.text;
      for (let n = 0; n < 60 && cal.day(addDays(realEnd, 1)).school.includes(name); n++) realEnd = addDays(realEnd, 1);
    }
    if (realEnd > s.first) s.line.until = `${s.startedBefore ? 'noch ' : ''}bis ${day(realEnd)}`;
    else if (s.startedBefore) s.line.until = 'letzter Tag';
    if (s.line.until) s.line.text += ` · ${s.line.until}`;
  }

  return [...out.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, lines]) => ({ date, head: day(date), lines }));
}
