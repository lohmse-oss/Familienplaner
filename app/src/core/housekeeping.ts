import type { Item } from './types';

/**
 * Gelöschte Einträge bleiben als Hülle liegen, damit die Löschung jedes Gerät erreicht. Der Server räumt sie
 * nach 180 Tagen ab; die App behält sie etwas länger (damit der Server zuerst aufräumt) und vergisst sie dann.
 */
export const TOMBSTONE_KEEP_MS = 200 * 86_400_000;

/** Alte, bereits abgeglichene Löschungen endgültig vergessen. Was noch nicht hochgeladen ist, bleibt. */
export function pruneTombstones(items: Item[], dirty: ReadonlySet<string>, now: number): Item[] {
  const cut = now - TOMBSTONE_KEEP_MS;
  return items.filter((i) => !(i.deleted && !dirty.has(i.id) && i.updated < cut));
}

/**
 * Vollständiger Stand vom Server (das Gerät war länger weg, als Löschungen aufbewahrt werden): Was es dort nicht
 * mehr gibt, wurde gelöscht und die Löschung schon aufgeräumt – also auch hier entfernen. Sicher ausgenommen:
 * noch nicht Hochgeladenes und alles, was jünger ist als die Aufräum-Grenze (`purgedBefore`, Zeitstempel in ms).
 */
export function dropMissing(items: Item[], serverIds: ReadonlySet<string>, keep: ReadonlySet<string>, purgedBefore: number): Item[] {
  return items.filter((i) => serverIds.has(i.id) || keep.has(i.id) || i.updated >= purgedBefore);
}
