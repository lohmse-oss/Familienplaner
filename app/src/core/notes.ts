import type { Item } from './types';

/**
 * Notizen: lose Sammlung ohne Termin (Geschenkideen, „irgendwann mal“). Aufgebaut wie die Einkaufslisten –
 * Kategorien sind `list` mit noteList, Einträge sind `check` (ohne parent = „Allgemeines“).
 */
export const noteLists = (items: Item[]) => items.filter((i) => i.kind === 'list' && i.noteList && !i.deleted).sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0));

/** Gehört der Eintrag zu den Notizen (Kategorie oder Punkt darin)? */
export const isNoteItem = (it: Item, all: Item[]) => (it.kind === 'list' && !!it.noteList) || (it.kind === 'check' && (!it.parent || !!all.find((l) => l.id === it.parent)?.noteList));

/** Zahl der offenen Notizen (Widget, „Mehr“). */
export function openNoteCount(items: Item[]): number {
  const ids = new Set(noteLists(items).map((l) => l.id));
  return items.filter((i) => i.kind === 'check' && !i.deleted && !i.done && (!i.parent || ids.has(i.parent))).length;
}
