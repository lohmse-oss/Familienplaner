import { EMAIL_RE, invitePayload } from './core/invite';
import type { Item } from './core/types';
import { getAccess, showNotice } from './store';

/** Termineinladung (E-Mail mit ICS-Anhang) über den Sync-Server an `to` senden. Wirft bei Fehler. */
export async function sendInvite(it: Item, to: string): Promise<void> {
  const { server, code, me } = getAccess();
  if (!server || !code) throw new Error('nicht mit dem Server verbunden');
  const res = await fetch(`${server.replace(/\/+$/, '')}/api/invite`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-family-code': code },
    body: JSON.stringify(invitePayload(it, to, me)),
  });
  const data = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) throw new Error(data?.error ? `${data.error} (HTTP ${res.status})` : `HTTP ${res.status} – keine Fehlermeldung vom Server`);
}

/** Einladung nach dem Speichern versuchen und das Ergebnis als Hinweis-Banner melden. */
export function sendInviteNotice(it: Item, to: string): void {
  const addr = to.trim();
  if (!EMAIL_RE.test(addr)) {
    showNotice('Einladung nicht gesendet', [`„${addr || 'leer'}“ ist keine gültige E-Mail-Adresse.`]);
    return;
  }
  void sendInvite(it, addr).then(
    () => showNotice('Einladung gesendet', [`Die Termineinladung wurde an ${addr} gesendet.`]),
    (e) => showNotice('Einladung nicht gesendet', [e instanceof Error ? e.message : String(e)]),
  );
}
