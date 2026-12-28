import type { DayInfo } from './calendar';

/** Welche Arten von Einträgen der Kalender zusätzlich zu Anwesenheit/Betreuung zeigt. */
export interface Layers {
  events: boolean;
  tasks: boolean;
  birthdays: boolean;
  external: boolean; // externe Kalender (ICS-Feeds, source gesetzt)
}
export const ALL_LAYERS: Layers = { events: true, tasks: true, birthdays: true, external: true };

export interface DayMarks {
  events: number; // Termine
  tasks: number; // offene Aufgaben, die an diesem Tag fällig sind
  overdue: boolean; // mindestens eine davon ist überfällig
  birthdays: number;
  info: number; // Infos (Festival, Veranstaltung)
  external: number; // externe Kalender-Einträge
  total: number;
}

/** Info-Einträge ohne externe Kalender filtern (wenn Ebene „external“ aus ist). */
export const visibleInfo = (d: DayInfo, layers: Layers): DayInfo['info'] =>
  layers.external ? d.info : d.info.filter((i) => !i.source);

/** Marker eines Tages für die Kalenderansichten – nach den gewählten Ebenen. */
export function marksOf(d: DayInfo, today: string, layers: Layers = ALL_LAYERS): DayMarks {
  const tasks = layers.tasks ? d.tasks.filter((t) => !t.done) : [];
  const ext = layers.external ? d.info.filter((i) => !!i.source) : [];
  const m: DayMarks = {
    events: layers.events ? d.events.length : 0,
    tasks: tasks.length,
    overdue: tasks.length > 0 && d.date < today,
    birthdays: layers.birthdays ? d.birthdays.length : 0,
    info: layers.events ? d.info.filter((i) => !i.source).length : 0,
    external: ext.length,
    total: 0,
  };
  m.total = m.events + m.tasks + m.birthdays + m.info + m.external;
  return m;
}
