/**
 * Termineinladung per E-Mail: Payload, Validierung und Mailtext.
 * Wird von der App gebaut/gesendet (POST /api/invite) und vom Worker geprüft + in ICS/Mail umgesetzt.
 */
import { dow, fmt, WD_LONG } from './dates';
import { PERSONS, type Item, type PersonId, type Recur } from './types';

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export interface InviteItem {
  id: string;
  title?: string;
  start: string; // YYYY-MM-DD
  end: string; // YYYY-MM-DD, inklusive
  time?: string; // HH:MM
  endTime?: string; // HH:MM
  place?: string;
  contact?: string;
  link?: string;
  note?: string;
  recur?: Recur;
  nth?: number;
  persons: string[]; // aufgelöste Namen
}

export interface InvitePayload {
  to: string;
  sender?: string; // Name der Person, die den Termin eingetragen hat
  item: InviteItem;
}

/** Item → InvitePayload (Personen werden zu Namen aufgelöst). */
export function invitePayload(it: Item, to: string, me: PersonId): InvitePayload {
  return {
    to: to.trim(),
    sender: PERSONS[me].name,
    item: {
      id: it.id,
      title: it.title,
      start: it.start,
      end: it.end,
      time: it.time,
      endTime: it.endTime,
      place: it.place,
      contact: it.contact,
      link: it.link,
      note: it.note,
      recur: it.recur,
      nth: it.nth,
      persons: it.persons.map((p) => PERSONS[p]?.name ?? p),
    },
  };
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Serverseitige Prüfung des Invite-Payloads (Felder deckeln, damit die Mail klein bleibt). */
export function validInvite(b: unknown): { ok: true; value: InvitePayload } | { ok: false; error: string } {
  const x = b as InvitePayload | null;
  if (!x || typeof x !== 'object') return { ok: false, error: 'ungültiger Body' };
  const to = typeof x.to === 'string' ? x.to.trim() : '';
  if (!to || to.length > 254 || !EMAIL_RE.test(to)) return { ok: false, error: 'ungültige E-Mail-Adresse' };
  if (x.sender !== undefined && (typeof x.sender !== 'string' || !x.sender || x.sender.length > 60)) return { ok: false, error: 'ungültiger Absendername' };
  const it = x.item;
  if (!it || typeof it !== 'object' || typeof it.id !== 'string' || !it.id || it.id.length > 100) return { ok: false, error: 'ungültiger Termin' };
  if (typeof it.start !== 'string' || !ISO.test(it.start) || typeof it.end !== 'string' || !ISO.test(it.end)) return { ok: false, error: 'ungültiges Datum' };
  if (it.end < it.start) return { ok: false, error: 'Ende liegt vor dem Start' };
  if (it.time !== undefined && (typeof it.time !== 'string' || !HM.test(it.time))) return { ok: false, error: 'ungültige Start-Uhrzeit' };
  if (it.endTime !== undefined && (typeof it.endTime !== 'string' || !HM.test(it.endTime))) return { ok: false, error: 'ungültige End-Uhrzeit' };
  if (it.recur !== undefined && !['weekly', '2weeks', 'monthly', 'monthly-last', 'monthly-nth', 'quarterly', 'yearly'].includes(it.recur)) return { ok: false, error: 'ungültige Wiederholung' };
  if (it.nth !== undefined && (typeof it.nth !== 'number' || it.nth < 1 || it.nth > 5 || !Number.isInteger(it.nth))) return { ok: false, error: 'ungültiger nth-Wert' };
  if (!Array.isArray(it.persons) || it.persons.length > 8 || it.persons.some((p) => typeof p !== 'string' || !p || p.length > 60)) return { ok: false, error: 'ungültige Personen' };
  const limits: [keyof InviteItem, number][] = [['title', 300], ['place', 1000], ['contact', 1000], ['link', 1000], ['note', 4000]];
  for (const [f, max] of limits) {
    const v = it[f];
    if (v !== undefined && (typeof v !== 'string' || v.length > max)) return { ok: false, error: `Feld „${f}“ ungültig oder zu lang` };
  }
  return { ok: true, value: { to, sender: x.sender, item: { ...it } } };
}

/** Lesbarer Zeitraum für Betreff/Mailtext, z. B. „Freitag, 14.08.2026, 15:00–16:00 Uhr“. */
export function whenText(it: InviteItem): string {
  const day = (s: string) => `${WD_LONG[dow(s)]}, ${fmt(s)}`;
  if (!it.time) return it.start === it.end ? `${day(it.start)} (ganztägig)` : `${day(it.start)} – ${day(it.end)}`;
  if (it.start === it.end) return it.endTime ? `${day(it.start)}, ${it.time}–${it.endTime} Uhr` : `${day(it.start)}, ${it.time} Uhr`;
  // mehrtägig mit Uhrzeit: Beginn am ersten, Ende am letzten Tag
  return it.endTime ? `${day(it.start)}, ${it.time} Uhr – ${day(it.end)}, ${it.endTime} Uhr` : `${day(it.start)} – ${day(it.end)}, ab ${it.time} Uhr`;
}

/** Betreff + Text der Einladungs-Mail. */
export function inviteMail(p: InvitePayload): { subject: string; text: string } {
  const it = p.item;
  const title = it.title?.trim() || 'Termin';
  const when = whenText(it);
  const subject = `Einladung: ${title} – ${when}`;
  const lines = ['Hallo,', '', `du bist eingeladen zu „${title}“:`, '', when];
  const details = [
    it.persons.length ? `Betroffen: ${it.persons.join(', ')}` : '',
    it.place ? `Ort: ${it.place}` : '',
    it.contact ? `Kontakt: ${it.contact}` : '',
    it.link ? `Link: ${it.link}` : '',
    it.note ? `Notiz: ${it.note}` : '',
  ].filter(Boolean);
  if (details.length) lines.push('', ...details);
  lines.push(
    '',
    'Die angehängte Kalenderdatei (termin.ics) kannst du in deinen Kalender übernehmen – dort kannst du auch zusagen oder ablehnen.',
    '',
    p.sender ? `Liebe Grüße, ${p.sender} (Familienplaner)` : 'Liebe Grüße, Familienplaner',
  );
  return { subject, text: lines.join('\n') };
}
