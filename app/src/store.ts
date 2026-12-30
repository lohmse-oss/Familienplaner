import { useEffect, useState } from 'preact/hooks';
import bundled from './data/holidays.json';
import { buildCalendar, type Calendar } from './core/calendar';
import { contiguousRuns, fmtShort, today } from './core/dates';
import { mealOn, overdueMeals, swapMeals } from './core/meals';
import { advanceTask } from './core/recur';
import { planPresence, type PresenceOptions } from './core/presence';
import type { PersonFilter } from './core/filter';
import type { CalView } from './nav';
import { ALL_LAYERS, type Layers } from './core/layers';
import { ensureNotifyPermission, scheduleNotifications, showNow } from './notifications';
import { ALL_NOTICE_CATS, DEFAULT_NOTICE_PREFS, normalizeNoticePrefs, type NoticeCats, type NoticePrefs } from './core/notify';
import { nativeConfigure, nativeMarkSeen, nativeSeen } from './native';
import { VERB_TEXT, type Verb } from './core/describe';
import type { WidgetStyle } from './core/widget';
import { pushWidget } from './widget';
import { learnedShopCat, parseShop } from './core/shop';
import { PERSONS, personName, withOwners, type ShopCat, type HolidayData, type Item, type Mode, type PersonId } from './core/types';
import { dropMissing, pruneTombstones } from './core/housekeeping';
import { sanitizeHolidayData, sanitizeItem, sanitizeItems } from './core/sanitize';
import { logError } from './errlog';

export interface Settings {
  widgetStyle: WidgetStyle;
  shopSort?: 'aisle' | 'new'; // Einkaufsliste: nach Gängen im Laden (Standard) oder neueste zuerst
  widgetScale: { nothing: number; standard: number; circle: number }; // Schriftgröße: Nothing-Label, Standard-Widget, Kreis-Zahlen (1 = normal; Default 175 %/100 %/175 %)
  notifyPartner: boolean; // Hinweis, wenn der Partner etwas einträgt
  theme: 'system' | 'light' | 'dark';
  filter: PersonFilter; // Personenfilter für Kalender und Aufgaben
  calView: CalView; // zuletzt genutzte Kalenderansicht
  layers: Layers; // im Kalender sichtbare Ebenen (Termine, Aufgaben, Geburtstage)
  role: 'write' | 'read'; // vom Server: Vollzugriff oder nur Lesen
  me: PersonId; // wer nutzt dieses Handy
  server: string; // z. B. https://familienplaner.<konto>.workers.dev
  code: string; // Familiencode
  notify: boolean;
  notifyCats: NoticeCats; // welche Benachrichtigungs-Kategorien aktiv sind
  noticePrefs: NoticePrefs; // Frequenz und Vorlauf (Tage vorher) je Kategorie
}
export type SyncState = { status: 'off' | 'idle' | 'syncing' | 'error'; last?: number; msg?: string };

const LS = {
  items: 'fp.items',
  dirty: 'fp.dirty',
  rev: 'fp.rev',
  settings: 'fp.settings',
  hd: 'fp.hd',
  epoch: 'fp.epoch', // Kennung der Server-Datenbank – ändert sie sich, wurde der Server neu aufgesetzt
};
const read = <T,>(k: string, fallback: T): T => {
  try {
    const v = localStorage.getItem(k);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
};
let storageFull = false;
const write = (k: string, v: unknown): boolean => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
    storageFull = false;
    return true;
  } catch (e) {
    // Speicher voll oder gesperrt – App läuft weiter, aber der Fehler bleibt nicht unbemerkt
    if (!storageFull) logError('speicher', e);
    storageFull = true;
    return false;
  }
};

let items: Item[] = sanitizeItems(read<unknown>(LS.items, [])); // auch alter/fremder Speicherstand darf die App nicht stoppen
// ältere Version: Terminkategorie 'elternabend' -> 'schule'
for (const i of items) if ((i.sub as string) === 'elternabend') i.sub = 'schule';
// ältere Version: Infomappen-Kategorie 'groessen' entfällt -> 'sonstiges'
for (const i of items) if (i.kind === 'fact' && (i.cat as string) === 'groessen') i.cat = 'sonstiges';
let dirty = new Set<string>(read<string[]>(LS.dirty, []));
let rev = read<number>(LS.rev, 0);
let epoch = read<string>(LS.epoch, '');
items = pruneTombstones(items, dirty, Date.now()); // alte, längst abgeglichene Löschungen nicht ewig mitschleppen
let hd: HolidayData = sanitizeHolidayData(read<unknown>(LS.hd, null)) ?? (bundled as HolidayData);
if ((bundled as HolidayData).fetchedAt > hd.fetchedAt) hd = bundled as HolidayData; // neuere App-Version bringt neueren Stand mit
export const DEFAULT_SERVER = 'https://familienplaner-sync.lohmse.workers.dev';
let settings: Settings = { widgetStyle: 'dark', widgetScale: { nothing: 1.75, standard: 1, circle: 1.75 }, notifyPartner: true, theme: 'system', filter: 'all', calView: 'week', layers: ALL_LAYERS, role: 'write', me: 'sebastian', server: DEFAULT_SERVER, code: '', notify: true, notifyCats: ALL_NOTICE_CATS, noticePrefs: DEFAULT_NOTICE_PREFS, ...read<Partial<Settings>>(LS.settings, {}) };

/** Dunkelmodus und Kopfzeilenfarbe (Farbe der Person, der dieses Handy gehört) anwenden */
function applyLook() {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (settings.theme === 'system') delete root.dataset.theme;
  else root.dataset.theme = settings.theme;
  root.style.setProperty('--head', PERSONS[settings.me].color);
}
// ältere Version: weekView 'day' → calView 'day'
if ((settings as unknown as { weekView?: string }).weekView === 'day' && settings.calView === 'week') settings.calView = 'day';
if (settings.calView === 'day') settings.calView = 'week'; // Tag-Ansicht entfällt, Details über DaySheet
// ältere Versionen: timeLayout (Zeilen/Spalten) entfällt, Personenfilter war Einzelauswahl
delete (settings as unknown as Record<string, unknown>).timeLayout;
if (typeof settings.filter === 'string' && settings.filter !== 'all') settings.filter = [settings.filter as PersonId];
// ältere Version: widgetScale ohne circle-Wert -> Default ergänzen
settings.widgetScale = { nothing: 1.75, standard: 1, circle: 1.75, ...(settings.widgetScale as Partial<typeof settings.widgetScale>) };
// ältere Versionen: notifyCats ohne neue Kategorien -> Default ergänzen
settings.notifyCats = { ...ALL_NOTICE_CATS, ...(settings.notifyCats as Partial<NoticeCats>) };
// ältere Versionen: noticePrefs normalisieren (Default ergänzen, alte numerische Vorlauf-Felder übernehmen)
settings.noticePrefs = normalizeNoticePrefs(settings.noticePrefs as Partial<NoticePrefs> & Record<string, unknown>);
applyLook();
const configured = () => !!settings.server && !!settings.code;
let syncState: SyncState = { status: configured() ? 'idle' : 'off' };

let calendar: Calendar | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function useStore() {
  const [, set] = useState(0);
  useEffect(() => {
    const f = () => set((n) => n + 1);
    listeners.add(f);
    f(); // Änderungen nachholen, die zwischen erstem Rendern und Abonnieren eintrafen
    return () => void listeners.delete(f);
  }, []);
  return { items, settings, hd, sync: syncState, cal: getCalendar(), undo: undoInfo ? { id: undoInfo.id, label: undoInfo.label, detail: undoInfo.detail } : null, notice, readOnly: settings.role === 'read' };
}

export function getCalendar(): Calendar {
  return (calendar ??= buildCalendar(items, hd));
}

/** Aktueller Abgleich-Status außerhalb von React (Tests, Diagnose). */
export const getSyncState = (): SyncState => syncState;

/** Server-Zugang + eigene Person für Aufrufe außerhalb von React (z. B. Termineinladung senden). */
export const getAccess = () => ({ server: settings.server, code: settings.code, role: settings.role, me: settings.me });

let batchDepth = 0;
let batchPending = false;
/** Mehrere Änderungen zusammenfassen: einmal speichern/neu zeichnen statt pro Eintrag. */
export function batch(fn: () => void) {
  batchDepth++;
  try {
    fn();
  } finally {
    batchDepth--;
    if (!batchDepth && batchPending) {
      batchPending = false;
      persist();
    }
  }
}

/* ---------- Hinweis: Partner hat etwas eingetragen ---------- */
export interface Notice {
  id: number;
  title: string;
  lines: string[];
  date?: string; // Tag, zu dem „Anzeigen“ springt
}
let notice: Notice | null = null;
let noticeTimer: ReturnType<typeof setTimeout> | undefined;
type Remote = Item & { _rev?: number; _text?: string; _verb?: Verb };

function flashReadOnly() {
  notice = { id: Date.now(), title: 'Nur Lesezugriff', lines: ['Mit diesem Zugang kann nichts geändert werden.'] };
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(dismissNotice, 4000);
  emit();
}

export function dismissNotice() {
  notice = null;
  clearTimeout(noticeTimer);
  emit();
}

/** Allgemeinen Hinweis-Banner anzeigen (z. B. Ergebnis des Einladungsversands). */
export function showNotice(title: string, lines: string[]) {
  notice = { id: Date.now(), title, lines };
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(dismissNotice, 8000);
  emit();
}

function announce(fresh: Remote[]) {
  if (!settings.notifyPartner || !fresh.length) return;
  const name = personName(fresh[0].by ?? '');
  const title = fresh.length === 1 ? `${name} ${VERB_TEXT[fresh[0]._verb ?? 'new']}` : `${name}: ${fresh.length} Änderungen`;
  const lines = fresh.slice(0, 3).map((r) => r._text!);
  if (fresh.length > 3) lines.push(`… und ${fresh.length - 3} weitere`);
  if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
    notice = { id: Date.now(), title, lines, date: fresh[0].start };
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(dismissNotice, 12000);
    emit();
  } else {
    void showNow(title, lines.join('\n')).catch(() => {});
  }
}

/* ---------- Rückgängig ---------- */
let undoInfo: { id: number; label: string; detail?: string; restore: () => void } | null = null;
let undoTimer: ReturnType<typeof setTimeout> | undefined;

/** Änderungen ausführen und für ein paar Sekunden „Rückgängig“ anbieten. detail = Bestätigung, was genau gespeichert wurde. */
export function withUndo(label: string, fn: () => void, detail?: string) {
  const before = new Map(items.map((i) => [i.id, i]));
  batch(fn);
  const changed = items.filter((i) => before.get(i.id) !== i);
  const restore = () =>
    batch(() => {
      for (const cur of changed) {
        const old = before.get(cur.id);
        saveItem(old ? { ...old } : { ...cur, deleted: true });
      }
    });
  undoInfo = { id: Date.now(), label, detail, restore };
  clearTimeout(undoTimer);
  undoTimer = setTimeout(() => {
    undoInfo = null;
    emit();
  }, 7000); // Auto-Dismiss bleibt; zusätzlich per Tap/X/Wischen schließbar (dismissUndo)
  emit();
}

/** Snackbar (Info + Rückgängig) schließen, ohne rückgängig zu machen. */
export function dismissUndo() {
  undoInfo = null;
  clearTimeout(undoTimer);
  emit();
}

export function undoLast() {
  const u = undoInfo;
  if (!u) return;
  undoInfo = null;
  clearTimeout(undoTimer);
  u.restore();
}

function persist() {
  if (batchDepth) {
    batchPending = true;
    return;
  }
  write(LS.items, items);
  write(LS.dirty, [...dirty]);
  calendar = null;
  emit();
  scheduleSoon();
}

export const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function saveItem(it: Omit<Item, 'updated' | 'by'> & Partial<Pick<Item, 'updated' | 'by'>>): Item {
  if (settings.role === 'read') {
    flashReadOnly();
    return { ...it, updated: 0 } as Item;
  }
  const cur = items.find((i) => i.id === it.id);
  // created: erstes Speichern (neu); ältere Einträge ohne Zeitpunkt gelten als „schon länger vorhanden“
  // updated muss streng wachsen – auch wenn die Uhr des Partnerhandys vorgeht. Sonst verwirft der Server die Änderung
  // still (Last-Write-Wins) und beide Handys zeigen dauerhaft Verschiedenes.
  const now = Date.now();
  const full: Item = { ...it, created: it.created ?? cur?.created ?? (cur ? 1 : now), updated: Math.max(now, (cur?.updated ?? 0) + 1), by: settings.me };
  items = [...items.filter((i) => i.id !== full.id), full];
  dirty.add(full.id);
  persist();
  syncSoon();
  return full;
}

/** Aufgabe abhaken. Wiederkehrende Aufgaben rücken stattdessen auf die nächste Fälligkeit (mit „Rückgängig“). */
export function toggleTask(t: Item) {
  if (!t.done && t.every) {
    const next = advanceTask(t, t.every);
    withUndo(`Erledigt – nächste Fälligkeit ${fmtShort(next.start)}`, () => saveItem({ ...t, ...next, done: false }), t.title);
  } else saveItem({ ...t, done: !t.done });
}

/** Übernahme-Anfrage beantworten: Zusagen macht mich zuständig, Ablehnen meldet es zurück. */
export function answerAsk(it: Item, yes: boolean) {
  if (!it.ask) return;
  const ask = { ...it.ask, state: yes ? ('accepted' as const) : ('declined' as const), at: Date.now() };
  saveItem({ ...it, ...(yes ? withOwners([settings.me]) : {}), ask });
}

/* ---------- Checklisten ---------- */
const listEntries = (listId: string) => items.filter((i) => i.kind === 'check' && !i.deleted && i.parent === listId);

/** Punkte zu einer Liste hinzufügen (mehrere mit Komma oder Zeilenumbruch). */
export function addChecks(listId: string, text: string, splitComma = true) {
  const parts = text.split(splitComma ? /[,\n]/ : /\n/).map((s) => s.trim()).filter(Boolean);
  const base = Date.now();
  batch(() => parts.forEach((t, n) => saveItem({ id: newId(), kind: 'check', parent: listId, title: t, persons: [], start: nowIso(), end: nowIso(), ts: base + n })));
}

/** Neue Checkliste oder Vorlage; optional als Kopie einer anderen Liste (Vorlage → aktive Liste und umgekehrt). */
export function createList(title: string, template: boolean, from?: string): string {
  const id = newId();
  const base = Date.now();
  batch(() => {
    saveItem({ id, kind: 'list', title: title.trim() || (template ? 'Neue Vorlage' : 'Neue Checkliste'), template, persons: [], start: nowIso(), end: nowIso(), ts: base });
    if (from)
      listEntries(from)
        .sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0))
        .forEach((c, n) => saveItem({ id: newId(), kind: 'check', parent: id, title: c.title, persons: [], start: nowIso(), end: nowIso(), ts: base + n + 1 }));
  });
  return id;
}

/** Liste samt Punkten/Artikeln löschen (mit „Rückgängig“). */
export function deleteList(listId: string) {
  const l = items.find((i) => i.id === listId);
  withUndo(`${l?.shopList ? 'Einkaufsliste' : l?.noteList ? 'Notizliste' : l?.template ? 'Vorlage' : 'Checkliste'} gelöscht`, () => {
    for (const c of items.filter((i) => !i.deleted && (i.kind === 'check' || i.kind === 'shop') && i.parent === listId)) saveItem({ ...c, deleted: true });
    if (l) saveItem({ ...l, deleted: true });
  }, l?.title);
}

/** Alle Haken einer Liste entfernen (z. B. Packliste für die nächste Reise). */
export function resetList(listId: string) {
  withUndo('Haken zurückgesetzt', () => {
    for (const c of listEntries(listId)) if (c.done) saveItem({ ...c, done: false });
  });
}

export function deleteItem(id: string) {
  const cur = items.find((i) => i.id === id);
  if (!cur) return;
  saveItem({ ...cur, deleted: true });
}

export function setEntitlement(person: PersonId, year: number, days: number | undefined) {
  const id = `config:${person}:${year}`;
  const cur = items.find((i) => i.id === id);
  saveItem({ ...(cur ?? { id, kind: 'config', start: `${year}-01-01`, end: `${year}-12-31`, persons: [person] }), entitlement: days, deleted: days === undefined });
}

/**
 * Anwesenheit für Personen in einem Zeitraum setzen (Büro = Standard, entfernt nur).
 * Bestehende Einträge werden geteilt/gekürzt; Reste bleiben erhalten.
 */
export function setPresenceRange(persons: PersonId[], start: string, end: string, mode: Mode | 'office', opts: PresenceOptions = {}) {
  batch(() => {
    for (const it of planPresence(items, persons, start, end, mode, opts, newId)) saveItem(it);
  });
}

/** Einzelner Tag (Schnellauswahl in der Wochenansicht) */
export function setPresence(person: PersonId, date: string, mode: Mode | 'office') {
  setPresenceRange([person], date, date, mode);
}

/** Mehrfachauswahl von Tagen: je zusammenhängendem Zeitraum ein Eintrag */
export function applyToDays(
  dates: string[],
  action:
    | { type: 'presence'; persons: PersonId[]; mode: Mode | 'office'; title?: string; away?: boolean }
    | { type: 'care' | 'cover'; persons: PersonId[]; title?: string },
) {
  batch(() => {
    for (const r of contiguousRuns(dates)) {
      if (action.type === 'presence') {
        setPresenceRange(action.persons, r.start, r.end, action.mode, { title: action.title, away: action.away });
      } else {
        saveItem({ id: newId(), kind: action.type, persons: action.persons, title: action.title, start: r.start, end: r.end });
      }
    }
  });
}

/* ---------- Einkaufsliste ---------- */
const nowIso = () => new Date().toISOString().slice(0, 10);

/* ---------- Notizen ---------- */
/** Neue Notiz-Kategorie (z. B. „Geschenke“); Notizen ohne parent liegen in „Allgemeines“. */
export function createNoteList(title: string, onlyMe = false): string {
  const id = newId();
  saveItem({ id, kind: 'list', noteList: true, onlyFor: onlyMe ? settings.me : undefined, title: title.trim() || 'Neue Kategorie', persons: [], start: nowIso(), end: nowIso(), ts: Date.now() });
  return id;
}
/** Eine Notiz eintragen (ein Eintrag je Eingabe – Kommas gehören zum Text). */
export function addNote(text: string, parent?: string) {
  const t = text.trim();
  if (t) saveItem({ id: newId(), kind: 'check', parent, title: t, persons: [], start: nowIso(), end: nowIso(), ts: Date.now() });
}
/** Notiz in eine andere Kategorie verschieben (mit „Rückgängig“). */
export function moveNote(id: string, listId?: string) {
  const cur = items.find((i) => i.id === id);
  if (!cur || cur.kind !== 'check' || cur.parent === listId) return;
  withUndo('Notiz verschoben', () => saveItem({ ...cur, parent: listId }), cur.title);
}

/** Neue Einkaufsliste (z. B. „Drogerie“); Artikel ohne parent liegen in der Standardliste „Allgemeines“. */
export function createShopList(title: string): string {
  const id = newId();
  saveItem({ id, kind: 'list', shopList: true, title: title.trim() || 'Neue Liste', persons: [], start: nowIso(), end: nowIso(), ts: Date.now() });
  return id;
}

/**
 * Artikel eintragen; Menge wird aus dem Text gelöst („2 Milch“, „500 g Mehl“). Steht der Artikel schon offen auf der
 * Liste, wird nur eine neu angegebene Menge übernommen (true) – sonst gilt er als Duplikat (false).
 */
export function addShop(title: string, parent?: string): boolean {
  const { title: t, qty } = parseShop(title);
  if (!t) return false;
  const dup = items.find((i) => i.kind === 'shop' && !i.deleted && !i.done && i.parent === parent && i.title?.toLowerCase() === t.toLowerCase());
  if (dup) {
    if (!qty || qty === dup.qty) return false;
    saveItem({ ...dup, qty });
    return true;
  }
  const shopCat = learnedShopCat(items, t); // von Hand umsortierte Artikel landen wieder im selben Gang
  saveItem({ id: newId(), kind: 'shop', title: t, qty, shopCat, parent, persons: [], start: nowIso(), end: nowIso(), ts: Date.now() });
  return true;
}
/** Mehrere Artikel auf eine Einkaufsliste (z. B. Zutaten einer Mahlzeit): wie viele neu, wie viele standen schon drauf. */
export function addManyToShop(list: string[], parent?: string): { added: number; dup: number } {
  let added = 0;
  batch(() => {
    for (const t of list) if (addShop(t, parent)) added++;
  });
  return { added, dup: list.length - added };
}

/** Gang eines Artikels von Hand setzen – wird für denselben Artikel künftig gemerkt. */
export function setShopCat(id: string, cat: ShopCat) {
  const cur = items.find((i) => i.id === id);
  if (cur && cur.shopCat !== cat) saveItem({ ...cur, shopCat: cat });
}
/** Betreuungsphase bewusst ignorieren (keine Ampel, kein Achtung-Hinweis) – mit „Rückgängig“. */
export function ignoreCare(children: PersonId[], start: string, end: string) {
  withUndo('Betreuung ignoriert', () => saveItem({ id: newId(), kind: 'cover', ignore: true, title: 'Ignoriert', persons: children, start, end }), `${children.map((c) => PERSONS[c].name).join(' & ')}, ${fmtShort(start)}–${fmtShort(end)}`);
}
/** Ignorieren zurücknehmen: die Phase zählt wieder als Betreuungsbedarf. */
export function unignoreCare(ids: string[]) {
  withUndo('Betreuung wird wieder geprüft', () => batch(() => ids.forEach((id) => deleteItem(id))));
}

/** Text eines Artikels ändern (z. B. „Milch“ → „2 Milch 3,5 %“) – Menge wird wieder herausgelöst. */
export function renameShop(id: string, text: string) {
  const cur = items.find((i) => i.id === id);
  const { title: t, qty } = parseShop(text);
  if (cur && t && (t !== cur.title || qty !== cur.qty)) saveItem({ ...cur, title: t, qty });
}
export function toggleShop(id: string) {
  const cur = items.find((i) => i.id === id);
  if (cur) saveItem({ ...cur, done: !cur.done });
}
export function removeShop(ids: string[]) {
  batch(() => {
    for (const id of ids) deleteItem(id);
  });
}

/** Artikel in eine andere Einkaufsliste verschieben (ohne listId = Standardliste „Allgemeines“; mit „Rückgängig“). */
export function moveShop(id: string, listId?: string) {
  const cur = items.find((i) => i.id === id);
  if (!cur || cur.kind !== 'shop' || (cur.parent ?? undefined) === (listId || undefined)) return;
  withUndo('Artikel verschoben', () => saveItem({ ...cur, parent: listId || undefined }), cur.title);
}

/* ---------- Mahlzeiten (fortlaufende Liste je Tag + Pool) ---------- */

/** Mahlzeit für einen Tag eintragen; belegter Tag: die bisherige Mahlzeit wandert in den Pool. Leerer Tag → heute. */
export function addMeal(date: string, title: string) {
  const t = title.trim();
  if (!t) return;
  const d = date || today();
  batch(() => {
    const old = mealOn(items, d);
    if (old) saveItem({ ...old, pool: true });
    saveItem({ id: newId(), kind: 'meal', title: t, persons: [], start: d, end: d, ts: Date.now() });
  });
}

/** Mahlzeit direkt in den Pool eintragen (ohne Tag; Pool-Sortierung läuft über start = heute). */
export function addMealToPool(title: string) {
  const t = title.trim();
  if (!t) return;
  const d = today();
  saveItem({ id: newId(), kind: 'meal', title: t, persons: [], start: d, end: d, pool: true, ts: Date.now() });
}

/** Mahlzeit als gegessen bestätigen (bleibt als erledigt in der Liste). */
export function confirmMeal(id: string) {
  const m = items.find((i) => i.id === id);
  if (!m || m.done) return;
  withUndo('Als gegessen markiert', () => saveItem({ ...m, done: true }), m.title);
}

export function unconfirmMeal(id: string) {
  const m = items.find((i) => i.id === id);
  if (m?.done) saveItem({ ...m, done: false });
}

/** Mahlzeit auf ein anderes Datum legen (Donnerstag → Freitag; Pool-Eintrag → Tag); belegtes Datum: die Einträge tauschen. */
export function setMealDate(id: string, date: string) {
  const m = items.find((i) => i.id === id);
  if (!m || !date || (!m.pool && m.start === date)) return;
  const other = mealOn(items, date);
  batch(() => {
    if (other && other.id !== id) {
      const [a, b] = swapMeals(m, other);
      saveItem(a);
      saveItem(b);
    } else saveItem({ ...m, start: date, end: date, pool: false });
  });
}

/** Zwei Mahlzeiten tauschen: Tag ↔ Tag (Datum tauschen) oder Tag ↔ Pool (Plätze tauschen). */
export function swapMealEntries(aId: string, bId: string) {
  const a = items.find((i) => i.id === aId);
  const b = items.find((i) => i.id === bId);
  if (!a || !b || a.id === b.id || !!a.pool === !!b.pool && a.pool) return; // Pool ↔ Pool: nichts zu tauschen
  batch(() => {
    const [x, y] = swapMeals(a, b);
    saveItem(x);
    saveItem(y);
  });
}

export function deleteMeal(id: string) {
  const m = items.find((i) => i.id === id);
  withUndo('Mahlzeit gelöscht', () => deleteItem(id), m?.title);
}

/** Nicht bestätigte Mahlzeiten vergangener Tage wandern automatisch in den Pool (nach Tagesablauf). */
export function rolloverMeals() {
  if (settings.role === 'read') return;
  const due = overdueMeals(items, today());
  if (due.length) batch(() => void due.forEach((m) => saveItem({ ...m, pool: true })));
}

let rolloverTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleRollover() {
  clearTimeout(rolloverTimer);
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 30); // kurz nach Mitternacht
  rolloverTimer = setTimeout(() => {
    rolloverMeals();
    scheduleRollover();
  }, next.getTime() - now.getTime());
}
rolloverMeals();
scheduleRollover();

export function updateSettings(patch: Partial<Settings>) {
  const norm = (u: string) => u.trim().replace(/\/+$/, '').toLowerCase();
  const serverChanged = 'server' in patch && norm(patch.server ?? '') !== norm(settings.server);
  settings = { ...settings, ...patch };
  write(LS.settings, settings);
  applyLook();
  if ('server' in patch || 'code' in patch) syncState = { status: configured() ? 'idle' : 'off' };
  if (serverChanged) {
    // anderer Server: von vorn abgleichen und den eigenen Bestand dorthin übertragen (sonst bliebe er nur lokal)
    rev = 0;
    write(LS.rev, rev);
    epoch = '';
    write(LS.epoch, epoch);
    if (settings.role !== 'read') {
      dirty = new Set(items.map((i) => i.id));
      write(LS.dirty, [...dirty]);
    }
  }
  emit();
  scheduleSoon();
  if (configured()) void sync();
}

/* ---------- Benachrichtigungen (gebündelt) ---------- */
let schedTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleSoon() {
  clearTimeout(schedTimer);
  schedTimer = setTimeout(() => {
    void scheduleNotifications(getCalendar(), settings.notify, settings.notifyCats, settings.noticePrefs).catch(() => {});
    // Partner-Hinweise aus dem Hintergrund brauchen die Erlaubnis auch dann, wenn die Erinnerungen aus sind
    if (settings.notifyPartner && !settings.notify && configured() && settings.role !== 'read') void ensureNotifyPermission().catch(() => {});
    void pushWidget(getCalendar(), settings.widgetStyle, settings.widgetScale, settings.me, settings.role === 'read').catch(() => {});
  }, 1500);
}

/* ---------- Synchronisierung (Cloudflare Worker + D1) ---------- */
const SYNC_TIMEOUT_MS = 25_000; // eine Anfrage, die so lange keine Antwort liefert, gilt als gescheitert
const SYNC_STUCK_MS = 90_000; // Notbremse: so lange darf ein Abgleich insgesamt höchstens „laufen“
const PUSH_CHUNK = 300; // so viele geänderte Einträge je Anfrage (Rest folgt direkt im Anschluss)
const HOLIDAY_EVERY_MS = 12 * 3600_000;

let syncTimer: ReturnType<typeof setTimeout> | undefined;
let running = false;
let runningSince = 0;
let runId = 0;
let again = false; // während eines Laufs kam eine weitere Änderung – danach noch einmal abgleichen
function syncSoon() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => void sync(), 800);
}

/**
 * fetch mit Zeitlimit (gilt bis die Antwort vollständig gelesen ist). Ohne Limit kann eine Anfrage nach App-Wechsel,
 * Netzwechsel oder Stromsparmodus für immer hängen – der Abgleich wäre dann bis zum Neustart der App blockiert.
 */
async function fetchJson(url: string, init: RequestInit, ms = SYNC_TIMEOUT_MS): Promise<{ status: number; ok: boolean; data: unknown }> {
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      ctl?.abort();
      reject(new Error('Zeitüberschreitung'));
    }, ms);
  });
  const run = (async () => {
    const res = await fetch(url, { ...init, signal: ctl?.signal });
    const data: unknown = await res.json().catch(() => null);
    return { status: res.status, ok: res.ok, data };
  })();
  run.catch(() => {}); // läuft nach dem Zeitlimit ins Leere – keine „unbehandelte Ablehnung“
  try {
    return await Promise.race([run, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Promise mit Zeitlimit; danach gilt der Ersatzwert (für Aufrufe in die native Schicht). */
const within = <T,>(p: Promise<T>, ms: number, fallback: T): Promise<T> =>
  Promise.race([p.catch(() => fallback), new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);

export async function sync(): Promise<void> {
  if (!settings.server || !settings.code) return;
  if (running) {
    if (Date.now() - runningSince < SYNC_STUCK_MS) {
      again = true; // kein Warten in einer Schleife – der laufende Abgleich startet danach selbst noch einmal
      return;
    }
    logError('sync', new Error('Abgleich hing länger als 90 s – wird neu gestartet'));
  }
  const my = ++runId;
  running = true;
  runningSince = Date.now();
  again = false;
  syncState = { ...syncState, status: 'syncing' };
  emit();
  let changed = false;
  try {
    const base = settings.server.replace(/\/+$/, '');
    const headers = { 'content-type': 'application/json', 'x-family-code': settings.code };
    const allDirty = settings.role === 'read' ? [] : items.filter((i) => dirty.has(i.id));
    const push = allDirty.slice(0, PUSH_CHUNK);
    if (allDirty.length > push.length) again = true;
    const res = await fetchJson(`${base}/api/sync`, { method: 'POST', headers, body: JSON.stringify({ since: rev, items: push }) });
    if (my !== runId) return; // ein neuerer Lauf hat übernommen
    if (res.status === 401) throw new Error('Familiencode falsch');
    if (res.status === 403) {
      // Server kennt uns nur mit Lesezugriff: eigene Änderungen verwerfen
      settings = { ...settings, role: 'read' };
      write(LS.settings, settings);
      dirty = new Set();
      changed = true;
      throw new Error('Nur Lesezugriff');
    }
    if (!res.ok) throw new Error(`Server ${res.status}`);
    const data = res.data as { rev?: number; role?: 'write' | 'read'; items?: unknown[]; epoch?: unknown; full?: unknown; purged?: unknown } | null;
    if (!data || typeof data.rev !== 'number' || !Array.isArray(data.items)) throw new Error('Antwort des Servers unlesbar');
    if (data.role && data.role !== settings.role) {
      settings = { ...settings, role: data.role, ...(data.role === 'read' ? { notifyPartner: false } : {}) };
      write(LS.settings, settings);
      changed = true;
    }
    const since = rev;
    // Gleiche Adresse, andere Datenbank (Server neu aufgesetzt): wie ein Serverwechsel behandeln (s. unten)
    const serverEpoch = typeof data.epoch === 'string' ? data.epoch : '';
    const serverReset = !!epoch && !!serverEpoch && serverEpoch !== epoch;
    // Vollständiger Stand: das Gerät war länger weg, als der Server Löschungen aufbewahrt
    const fullState = !serverReset && data.full === true && typeof data.purged === 'number';
    const quiet = serverReset || fullState; // dann ist „neu vom Partner“ keine Aussage – keine Hinweise

    const sent = new Set(push.map((i) => i.id));
    const sentVersions = new Map(push.map((i) => [i.id, i.updated]));
    const map = new Map(items.map((i) => [i.id, i]));
    const adopted = new Set<string>();
    const fresh: Remote[] = [];
    for (const raw of data.items) {
      const remote = sanitizeItem(raw) as Remote | null; // nichts Ungeprüftes übernehmen
      if (!remote) continue;
      const { _rev, _text, _verb, ...clean } = remote;
      void _rev;
      void _text;
      void _verb;
      const local = map.get(clean.id);
      if (!local || clean.updated > local.updated) {
        map.set(clean.id, clean.kind === 'fact' && (clean.cat as string) === 'groessen' ? { ...clean, cat: 'sonstiges' } as Item : (clean as Item));
        adopted.add(clean.id);
        if (since > 0 && !quiet && clean.by && clean.by !== settings.me && typeof remote._text === 'string') fresh.push(remote);
      }
    }
    if (adopted.size) {
      items = [...map.values()];
      changed = true;
    }
    // eigene Änderung per Last-Write-Wins verloren (neuere Version eines anderen Geräts hat gewonnen) -> Hinweis
    const lost = [...sent]
      .map((id) => map.get(id))
      .filter((w): w is Item => !!w && (sentVersions.get(w.id) ?? 0) < w.updated && !!w.by && w.by !== settings.me);
    if (lost.length) {
      notice = {
        id: Date.now(),
        title: 'Änderung überschrieben',
        lines: [
          ...lost.slice(0, 3).map((w) => `${w.title ?? w.kind} – neuere Version von ${personName(w.by ?? '')}`),
          ...(lost.length > 3 ? [`… und ${lost.length - 3} weitere`] : []),
        ],
      };
      clearTimeout(noticeTimer);
      noticeTimer = setTimeout(dismissNotice, 12000);
    }
    // nur als erledigt markieren, was zwischenzeitlich nicht erneut geändert wurde
    const dirtyBefore = dirty.size;
    for (const id of sent) if (map.get(id)?.updated === sentVersions.get(id)) dirty.delete(id);
    for (const id of adopted) dirty.delete(id);
    if (dirty.size !== dirtyBefore) changed = true;

    // Einträge und Revision gehören zusammen auf die Platte – und zwar sofort. Wird die App dazwischen beendet,
    // gingen sonst empfangene Änderungen verloren (Revision schon neu, Einträge noch alt). Scheitert das Speichern
    // der Einträge (Speicher voll), bleibt die alte Revision stehen und der Server liefert sie beim nächsten Mal erneut.
    if (fullState) {
      const ids = new Set(data.items.map((r) => (r as { id?: unknown } | null)?.id).filter((x): x is string => typeof x === 'string'));
      const keep = new Set([...dirty, ...sent]); // Ungesendetes und eben erst Gesendetes bleibt in jedem Fall
      const kept = dropMissing(items, ids, keep, data.purged as number);
      if (kept.length !== items.length) {
        items = kept;
        changed = true;
      }
    }
    const pruned = pruneTombstones(items, dirty, Date.now());
    if (pruned.length !== items.length) {
      items = pruned;
      changed = true;
    }
    let newRev = Math.max(rev, data.rev);
    if (serverReset) {
      // Der neue Server kennt unseren Bestand nicht: von vorn abgleichen und alles hochladen (er nimmt nur Neueres an)
      newRev = 0;
      if (settings.role !== 'read') dirty = new Set(items.map((i) => i.id));
      changed = true;
      again = true;
    }
    if (serverEpoch && serverEpoch !== epoch) {
      epoch = serverEpoch;
      write(LS.epoch, epoch);
    }
    if (changed) {
      const ok = write(LS.items, items);
      write(LS.dirty, [...dirty]);
      if (ok) write(LS.rev, newRev);
    } else if (newRev !== rev) write(LS.rev, newRev);
    rev = newRev;

    // Hinweise: nur was der Hintergrund-Abgleich (Android) noch nicht gemeldet hat
    if (fresh.length) {
      const seen = await within(nativeSeen(), 3000, 0);
      announce(fresh.filter((r) => (r._rev ?? 0) > seen));
    }
    void nativeMarkSeen(data.rev);

    syncState = { status: 'idle', last: Date.now() };
    void nativeConfigure(settings.server, settings.code, settings.me, rev, settings.notifyPartner);
    void refreshHolidays(base, headers); // entkoppelt: darf den Abgleich weder aufhalten noch scheitern lassen
  } catch (e) {
    if (my !== runId) return;
    const msg = e instanceof Error ? e.message : String(e);
    syncState = { status: 'error', last: syncState.last, msg: /abort|Zeitüberschreitung/i.test(msg) ? 'Server antwortet nicht' : msg };
  } finally {
    if (my === runId) {
      running = false;
      rolloverMeals();
      if (changed) persist();
      else emit(); // nur der Status hat sich geändert – nicht alles neu speichern und neu berechnen
      if (again && syncState.status !== 'error') syncSoon();
    }
  }
}

/** Feiertage/Ferien (serverseitig aktuell gehalten) – höchstens alle 12 Stunden, mit Zeitlimit und Strukturprüfung. */
let holidaysAt = 0;
async function refreshHolidays(base: string, headers: Record<string, string>): Promise<void> {
  if (Date.now() - holidaysAt < HOLIDAY_EVERY_MS) return;
  holidaysAt = Date.now();
  try {
    const h = await fetchJson(`${base}/api/holidays`, { headers }, 15_000);
    const next = h.ok ? sanitizeHolidayData(h.data) : null;
    if (!next) {
      holidaysAt = Date.now() - HOLIDAY_EVERY_MS + 30 * 60_000; // in einer halben Stunde erneut versuchen
      return;
    }
    if (JSON.stringify(next) === JSON.stringify(hd)) return;
    hd = next;
    write(LS.hd, hd);
    calendar = null;
    emit();
    scheduleSoon();
  } catch {
    holidaysAt = Date.now() - HOLIDAY_EVERY_MS + 30 * 60_000; /* Offline-Stand bleibt */
  }
}

/** Zurück im Vordergrund (oder Netz wieder da): abgleichen, Datum/„heute“ neu zeichnen, Erinnerungen und Widget auffrischen. */
let resumedAt = 0;
export function appResumed() {
  if (Date.now() - resumedAt < 1500) return; // mehrere Signale für dieselbe Rückkehr (WebView + Capacitor)
  resumedAt = Date.now();
  rolloverMeals();
  scheduleRollover(); // Timer können im Hintergrund stehen geblieben sein
  emit(); // Tageswechsel: Ansichten rechnen „heute“ neu
  scheduleSoon();
  void sync();
}

let started = false;
export function startBackgroundSync() {
  if (started) return; // nie doppelt registrieren (z. B. nach einem Neuaufbau der Oberfläche)
  started = true;
  rolloverMeals();
  void sync();
  setInterval(() => document.visibilityState === 'visible' && void sync(), 60_000);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && appResumed());
  window.addEventListener('online', () => void sync());
  window.addEventListener('pageshow', (e) => (e as PageTransitionEvent).persisted && appResumed());
  scheduleSoon();
}
