import type { Item, PersonId } from './types';

/**
 * Notizen: lose Sammlung ohne Termin (Geschenkideen, „irgendwann mal“). Aufgebaut wie die Einkaufslisten –
 * Kategorien sind `list` mit noteList, Einträge sind `check` (ohne parent = „Allgemeines“).
 *
 * „Nur für mich“ (onlyFor) blendet eine Kategorie auf den anderen Handys aus – reine Anzeige, kein Zugriffsschutz.
 */
/** Darf diese Person die Kategorie sehen? Ohne Person bleiben persönliche Kategorien verborgen. */
const canSee = (list: Item, me?: PersonId) => !list.onlyFor || list.onlyFor === me;

export const noteLists = (items: Item[], me?: PersonId) => items.filter((i) => i.kind === 'list' && i.noteList && !i.deleted && canSee(i, me)).sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0));

/** Gehört der Eintrag zu den Notizen (Kategorie oder Punkt darin)? */
export const isNoteItem = (it: Item, all: Item[]) => (it.kind === 'list' && !!it.noteList) || (it.kind === 'check' && (!it.parent || !!all.find((l) => l.id === it.parent)?.noteList));

/** Kategorie bzw. Notiz aus der persönlichen Kategorie eines anderen? */
export function isHiddenNote(it: Item, all: Item[], me?: PersonId): boolean {
  const list = it.kind === 'list' ? it : it.kind === 'check' ? all.find((l) => l.id === it.parent) : undefined;
  return !!list && !canSee(list, me);
}

/** Zahl der offenen Notizen, die diese Person sieht (Widget, „Mehr“). */
export function openNoteCount(items: Item[], me?: PersonId): number {
  const ids = new Set(noteLists(items, me).map((l) => l.id));
  return items.filter((i) => i.kind === 'check' && !i.deleted && !i.done && (!i.parent || ids.has(i.parent))).length;
}
