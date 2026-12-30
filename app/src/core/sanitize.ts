import { isIso } from './dates';
import { ALL, type HolidayData, type Item, type PersonId, type Span } from './types';

/**
 * Einträge kommen nicht nur aus dieser App-Version: auch vom Server, vom Handy des Partners (ältere oder neuere
 * Version), aus dem ICS-Import und aus altem Speicher. Ein einziges defektes Feld darf die App nicht lahmlegen –
 * darum wird alles, was von außen hereinkommt, hier in eine sichere Form gebracht.
 */
const isPerson = (p: unknown): p is PersonId => typeof p === 'string' && (ALL as string[]).includes(p);

/** Eintrag in sichere Form bringen; `null`, wenn er gar nicht verwendbar ist (keine Id/Art). */
export function sanitizeItem(raw: unknown): Item | null {
  if (!raw || typeof raw !== 'object') return null;
  const x = raw as Record<string, unknown>;
  if (typeof x.id !== 'string' || !x.id || typeof x.kind !== 'string') return null;
  const it = { ...x } as unknown as Item;
  it.updated = typeof x.updated === 'number' && Number.isFinite(x.updated) ? x.updated : 0;
  it.persons = Array.isArray(x.persons) ? x.persons.filter(isPerson) : [];
  it.start = typeof x.start === 'string' ? x.start : '';
  it.end = typeof x.end === 'string' ? x.end : it.start;
  if (x.owner != null && !isPerson(x.owner)) it.owner = null;
  if (x.owners !== undefined) {
    const os = Array.isArray(x.owners) ? x.owners.filter(isPerson) : [];
    it.owners = os.length > 1 ? os : undefined;
    if (os.length && !it.owner) it.owner = os[0];
  }
  if (x.by !== undefined && !isPerson(x.by)) delete it.by;
  if (x.onlyFor !== undefined && !isPerson(x.onlyFor)) delete it.onlyFor;
  if (x.ask !== undefined) {
    const a = x.ask as Record<string, unknown> | null;
    if (!a || !isPerson(a.from) || !isPerson(a.to) || !['open', 'declined', 'accepted'].includes(a.state as string)) delete it.ask;
  }
  if (x.title !== undefined && typeof x.title !== 'string') it.title = String(x.title);
  if (x.dom !== undefined && !(Number.isInteger(x.dom) && (x.dom as number) >= 1 && (x.dom as number) <= 31)) delete it.dom;
  return it;
}

/** Liste von Einträgen säubern (Unbrauchbares fällt weg). */
export const sanitizeItems = (list: unknown): Item[] => (Array.isArray(list) ? list.map(sanitizeItem).filter((i): i is Item => !!i) : []);

const okSpan = (s: unknown): s is Span => !!s && typeof s === 'object' && isIso((s as Span).start) && isIso((s as Span).end) && typeof (s as Span).name === 'string';

/** Feiertags-/Feriendaten prüfen; `null`, wenn die Struktur nicht stimmt (dann bleibt der bisherige Stand). */
export function sanitizeHolidayData(raw: unknown): HolidayData | null {
  const x = raw as Partial<HolidayData> | null;
  if (!x || !Array.isArray(x.holidays) || !Array.isArray(x.school)) return null;
  const holidays = x.holidays.filter(okSpan);
  if (!holidays.length) return null;
  return { source: typeof x.source === 'string' ? x.source : '', fetchedAt: typeof x.fetchedAt === 'string' ? x.fetchedAt : '', holidays, school: x.school.filter(okSpan) };
}
