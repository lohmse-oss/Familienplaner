/**
 * Kleines Fehlerprotokoll auf dem Gerät (localStorage): die letzten Ausnahmen mit Zeitpunkt und Ort.
 * Sichtbar unter Einstellungen → Über diese App → Diagnose. Dient der Fehlersuche, wenn die App „hängt“ –
 * ohne Protokoll bleibt nach einem Neustart keine Spur davon.
 */
const KEY = 'fp.errlog';
const MAX = 15;

export interface ErrEntry {
  at: number; // ms
  where: string; // z. B. 'render', 'promise', 'sync'
  msg: string;
  stack?: string;
}

export function readErrors(): ErrEntry[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as ErrEntry[];
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export function logError(where: string, e: unknown): void {
  try {
    const err = e instanceof Error ? e : undefined;
    const msg = (err?.message ?? String(e)).slice(0, 300);
    const stack = err?.stack?.split('\n').slice(0, 6).join('\n').slice(0, 900);
    const list = readErrors();
    const last = list[list.length - 1];
    if (last && last.where === where && last.msg === msg && Date.now() - last.at < 60_000) return; // Wiederholungen nicht stapeln
    list.push({ at: Date.now(), where, msg, stack });
    localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX)));
  } catch {
    /* Protokoll ist nur Hilfe – nie selbst zum Fehler werden */
  }
}

export function clearErrors(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* egal */
  }
}

/** Unbehandelte Fehler außerhalb des Renderns (Ereignisse, Timer, Promises) mitschreiben. */
export function installGlobalErrorLog(): void {
  if (typeof window === 'undefined') return;
  window.addEventListener('error', (ev) => logError('script', ev.error ?? ev.message));
  window.addEventListener('unhandledrejection', (ev) => logError('promise', ev.reason));
}
