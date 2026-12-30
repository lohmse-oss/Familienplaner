import { annotateChanges } from '../../app/src/core/describe';
import { toIcs } from '../../app/src/core/ics';
import { inviteMail, validInvite, type InvitePayload } from '../../app/src/core/invite';
import type { Item } from '../../app/src/core/types';

/** Minimaler Ausschnitt des Cloudflare-Email-Sending-Bindings ([[send_email]] in wrangler.toml). */
interface SendEmailBinding {
  send(message: {
    from: string | { email: string; name?: string };
    to: string | { email: string; name?: string } | (string | { email: string; name?: string })[];
    subject: string;
    text?: string;
    html?: string;
    attachments?: { content: string; filename: string; type: string; disposition: 'attachment' | 'inline' }[];
  }): Promise<{ messageId: string }>;
}

export interface Env {
  DB: D1Database;
  FAMILY_CODE: string; // Vollzugriff (Sebastian, Betty)
  READ_CODE?: string; // nur Lesezugriff (z. B. Ida)
  SEND_EMAIL?: SendEmailBinding; // Termineinladungen per E-Mail (Cloudflare Email Sending)
  INVITE_FROM?: string; // verifizierte Absender-Adresse, z. B. familienplaner@deine-domain.de (wrangler secret put INVITE_FROM)
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'content-type, x-family-code',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...CORS } });

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

type Role = 'write' | 'read';
function roleOf(code: string, env: Env): Role | null {
  if (env.FAMILY_CODE && safeEqual(code, env.FAMILY_CODE)) return 'write';
  if (env.READ_CODE && safeEqual(code, env.READ_CODE)) return 'read';
  return null;
}

/* ---------- Rate-Limit für Fehlversuche am Code (best effort, pro Worker-Isolate) ---------- */
const RL_WINDOW_MS = 60_000;
const RL_MAX = 20;
const rlFails = new Map<string, { n: number; reset: number }>();
function tooManyFails(ip: string): boolean {
  const now = Date.now();
  if (rlFails.size > 1000) rlFails.clear();
  const e = rlFails.get(ip);
  if (!e || e.reset < now) {
    rlFails.set(ip, { n: 1, reset: now + RL_WINDOW_MS });
    return false;
  }
  e.n++;
  return e.n > RL_MAX;
}
/** Ist die IP gerade gesperrt? Wird VOR der Code-Prüfung gefragt – sonst könnte man trotz Sperre weiterraten. */
function isBlocked(ip: string): boolean {
  const e = rlFails.get(ip);
  return !!e && e.reset >= Date.now() && e.n > RL_MAX;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
/** Echtes Kalenderdatum? („2026-13-41“ hat zwar die Form, würde aber die Apps aus dem Tritt bringen.) */
const isDate = (s: unknown): boolean => {
  if (typeof s !== 'string' || !ISO.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
const MAX_ITEM_BYTES = 100_000; // ein einzelner Eintrag (großzügig; schützt vor versehentlichen Riesen-Payloads)
interface Incoming {
  id: string;
  kind: string;
  updated: number;
  start: string;
  end: string;
  [k: string]: unknown;
}
function valid(i: unknown): i is Incoming {
  const x = i as Incoming;
  return (
    !!x &&
    typeof x.id === 'string' && x.id.length > 0 && x.id.length <= 100 &&
    typeof x.kind === 'string' &&
    typeof x.updated === 'number' && Number.isFinite(x.updated) &&
    isDate(x.start) &&
    isDate(x.end) &&
    JSON.stringify(x).length <= MAX_ITEM_BYTES
  );
}

/* ---------- Server-Kennung und Aufräumen alter Löschungen ---------- */
const TOMBSTONE_KEEP_MS = 180 * 86_400_000; // so lange bleibt eine Löschung liegen, damit jedes Gerät sie mitbekommt
const PURGE_EVERY_MS = 86_400_000;

/**
 * Liefert die Kennung dieser Datenbank und die Aufräum-Grenze.
 * - `epoch`: zufällige Kennung, beim ersten Abgleich angelegt. Wird der Server unter derselben Adresse neu
 *   aufgesetzt (leere Datenbank), ändert sie sich – die Apps laden dann von sich aus wieder alles hoch.
 * - `horizon`: höchste Revision einer endgültig entfernten Löschung. Gelöschte Einträge bleiben als Hülle liegen,
 *   bis alle Geräte sie gesehen haben; nach 180 Tagen werden sie entfernt (höchstens einmal täglich geprüft).
 *   Ein Gerät, das noch älter ist als diese Grenze, bekommt einen vollständigen Stand (s. sync).
 */
async function housekeeping(env: Env, now: number): Promise<{ epoch: string; horizon: number }> {
  const rows = (await env.DB.prepare("SELECT k, v, ts FROM kv WHERE k IN ('epoch', 'purged')").all<{ k: string; v: string; ts: number }>()).results ?? [];
  let epoch = rows.find((r) => r.k === 'epoch')?.v ?? '';
  if (!epoch) {
    await env.DB.prepare("INSERT OR IGNORE INTO kv (k, v, ts) VALUES ('epoch', ?1, ?2)").bind(crypto.randomUUID(), now).run();
    epoch = (await env.DB.prepare("SELECT v FROM kv WHERE k = 'epoch'").first<{ v: string }>())?.v ?? ''; // bei parallelem Start gewinnt eine
  }
  const purged = rows.find((r) => r.k === 'purged');
  let horizon = Number(purged?.v) || 0;
  if (!purged || now - purged.ts > PURGE_EVERY_MS) {
    const cutoff = now - TOMBSTONE_KEEP_MS; // Revisionen sind Zeitstempel des Servers (ms)
    // Listen bleiben als Hülle liegen (es sind wenige): an ihnen hängt, ob ein Listeneintrag eine private Notiz ist.
    // Unlesbare Zeilen (json_valid) werden übergangen – json_extract bräche sonst die ganze Abfrage ab.
    const OLD = "CASE WHEN json_valid(data) THEN json_extract(data, '$.deleted') AND json_extract(data, '$.kind') <> 'list' END";
    try {
      const max = (await env.DB.prepare(`SELECT COALESCE(MAX(rev), 0) AS m FROM items WHERE rev < ?1 AND ${OLD}`).bind(cutoff).first<{ m: number }>())?.m ?? 0;
      if (max > 0) {
        await env.DB.prepare(`DELETE FROM items WHERE rev <= ?1 AND ${OLD}`).bind(max).run();
        horizon = Math.max(horizon, max);
      }
    } catch {
      /* Aufräumen ist Kür: scheitert es, läuft der Abgleich trotzdem – nächster Versuch morgen */
    }
    await env.DB.prepare('INSERT INTO kv (k, v, ts) VALUES (?1, ?2, ?3) ON CONFLICT(k) DO UPDATE SET v = excluded.v, ts = excluded.ts').bind('purged', String(horizon), now).run();
  }
  return { epoch, horizon };
}

/** Abgleich: Client schickt geänderte Einträge + letzte bekannte Revision, bekommt alles Neuere zurück. */
async function sync(req: Request, env: Env, role: Role): Promise<Response> {
  let body: { since?: number; items?: unknown[] };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'ungültiges JSON' }, 400);
  }
  if (!body || typeof body !== 'object') return json({ error: 'ungültiges JSON' }, 400);
  const asked = Number(body.since) || 0;
  const incoming = Array.isArray(body.items) ? body.items : [];
  if (incoming.length > 1000) return json({ error: 'zu viele Einträge' }, 413);
  if (role === 'read' && incoming.length) return json({ error: 'Nur Lesezugriff', role }, 403);

  if (incoming.length) {
    // Last-Write-Wins: nur schreiben, wenn der Eintrag neuer ist als der gespeicherte
    const upsert = (raw: Incoming, rev: number) =>
      env.DB.prepare(
        `INSERT INTO items (id, data, updated, rev) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated = excluded.updated, rev = excluded.rev
         WHERE excluded.updated > items.updated`,
      ).bind(raw.id, JSON.stringify(raw), raw.updated, rev);
    const build = async (): Promise<D1PreparedStatement[]> => {
      const max = (await env.DB.prepare('SELECT COALESCE(MAX(rev),0) AS m FROM items').first<{ m: number }>())?.m ?? 0;
      let rev = Math.max(Date.now(), max + 1);
      return incoming.filter(valid).map((raw) => upsert(raw, rev++));
    };
    const stmts = await build();
    if (stmts.length) {
      try {
        await env.DB.batch(stmts);
      } catch {
        // UNIQUE(rev) verletzt durch parallelen Sync -> einmal mit frischen Revisionen wiederholen
        await env.DB.batch(await build());
      }
    }
  }

  const { epoch, horizon } = await housekeeping(env, Date.now());
  // Gerät war länger weg, als Löschungen aufbewahrt werden: Es kann Einträge haben, deren Löschung es nie mehr
  // erfährt. Deshalb bekommt es alles (`full`) und räumt selbst auf, was es hier nicht mehr gibt.
  const stale = asked > 0 && asked < horizon;
  const since = stale ? 0 : asked;
  const rows = (await env.DB.prepare('SELECT data, rev FROM items WHERE rev > ?1 ORDER BY rev').bind(since).all<{ data: string; rev: number }>()).results ?? [];
  // Die gemeldete Revision stammt aus genau den gelieferten Zeilen (nicht aus einer zweiten Abfrage): schreibt der
  // Partner dazwischen, bekäme der Client sonst eine Revision, deren Eintrag er nie gesehen hat – und sähe ihn nie.
  // Nach einem vollständigen Stand gilt mindestens die Aufräum-Grenze als bekannt – sonst käme er jedes Mal erneut.
  const rev = rows.reduce((m, r) => Math.max(m, r.rev), stale ? horizon : asked);
  const parsed: (Item & { _rev: number })[] = [];
  for (const r of rows) {
    try {
      parsed.push({ ...(JSON.parse(r.data) as Item), _rev: r.rev });
    } catch {
      /* unlesbare Zeile überspringen statt den Abgleich für alle Geräte scheitern zu lassen */
    }
  }
  // „Vollständig“ nur zusagen, wenn wirklich jede Zeile lesbar war: Die App entfernt daraufhin, was hier fehlt.
  const full = stale && parsed.length === rows.length;
  const visible = role === 'read' ? await withoutPrivate(env, parsed) : parsed;
  // _rev: Server-Revision, _text/_verb: lesbare Beschreibung der Änderung (für Hinweise „Betty hat … eingetragen“)
  return json({ rev, role, epoch, ...(full ? { full: true, purged: horizon } : {}), items: annotateChanges(visible) });
}

/**
 * Lesezugang (z. B. Kind): „nur für Eltern“ wird schon auf dem Server weggelassen – nicht erst in der App ausgeblendet.
 * Betrifft Infomappen-Karten mit `private` sowie alle Notizen (Kategorien und ihre Einträge).
 */
async function withoutPrivate<T extends Item>(env: Env, items: T[]): Promise<T[]> {
  if (!items.some((i) => i.kind === 'check' && i.parent)) return items.filter((i) => !isParentsOnly(i, new Set()));
  const lists = (await env.DB.prepare("SELECT id FROM items WHERE CASE WHEN json_valid(data) THEN json_extract(data, '$.kind') = 'list' AND json_extract(data, '$.noteList') END").all<{ id: string }>()).results ?? [];
  const noteLists = new Set(lists.map((l) => l.id));
  return items.filter((i) => !isParentsOnly(i, noteLists));
}
function isParentsOnly(i: Item, noteLists: Set<string>): boolean {
  if (i.deleted) return false; // Löschungen dürfen ankommen (enthalten nur noch die Hülle)
  if (i.kind === 'fact') return !!i.private;
  if (i.kind === 'list') return !!i.noteList;
  if (i.kind === 'check') return !i.parent || noteLists.has(i.parent);
  return false;
}

/* ---------- Rate-Limit für Termineinladungen (best effort, pro Worker-Isolate) ---------- */
const INVITE_WINDOW_MS = 3600_000;
const INVITE_MAX = 30; // Einladungen pro IP und Stunde
const inviteRl = new Map<string, { n: number; reset: number }>();
function tooManyInvites(ip: string): boolean {
  const now = Date.now();
  if (inviteRl.size > 1000) inviteRl.clear();
  const e = inviteRl.get(ip);
  if (!e || e.reset < now) {
    inviteRl.set(ip, { n: 1, reset: now + INVITE_WINDOW_MS });
    return false;
  }
  e.n++;
  return e.n > INVITE_MAX;
}

/** Termineinladung: E-Mail mit ICS-Anhang (METHOD:REQUEST) an eine externe Adresse. Nur mit Vollzugriff. */
async function invite(req: Request, env: Env, role: Role): Promise<Response> {
  if (role !== 'write') return json({ error: 'Nur Lesezugriff', role }, 403);
  const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
  if (tooManyInvites(ip)) return json({ error: 'zu viele Einladungen – kurz warten' }, 429);
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'ungültiges JSON' }, 400);
  }
  const v = validInvite(body);
  if (!v.ok) return json({ error: v.error }, 400);
  if (!env.SEND_EMAIL || !env.INVITE_FROM) {
    const missing = [!env.SEND_EMAIL ? 'send_email-Binding (wrangler.toml)' : '', !env.INVITE_FROM ? 'Secret INVITE_FROM (wrangler secret put INVITE_FROM)' : ''].filter(Boolean).join(' + ');
    return json({ error: `Einladungen nicht konfiguriert – fehlt: ${missing}` }, 503);
  }
  const p: InvitePayload = v.value;
  const mail = inviteMail(p);
  const ics = toIcs({
    uid: p.item.id,
    title: p.item.title?.trim() || 'Termin',
    start: p.item.start,
    end: p.item.end,
    time: p.item.time,
    endTime: p.item.endTime,
    place: p.item.place,
    contact: p.item.contact,
    link: p.item.link,
    note: p.item.note,
    persons: p.item.persons,
    recur: p.item.recur,
  });
  try {
    const res = await env.SEND_EMAIL.send({
      from: { email: env.INVITE_FROM, name: 'Familienplaner' },
      to: p.to,
      subject: mail.subject,
      text: mail.text,
      attachments: [{ content: ics, filename: 'termin.ics', type: 'text/calendar; method=REQUEST; charset=UTF-8', disposition: 'attachment' }],
    });
    return json({ ok: true, messageId: res.messageId });
  } catch (e) {
    const code = (e as { code?: string }).code;
    return json({ error: `E-Mail konnte nicht gesendet werden${code ? ` (${code})` : ''}` }, 502);
  }
}

/* ---------- Feiertage & Schulferien Sachsen (OpenHolidays API) ---------- */
const OH = 'https://openholidaysapi.org';
const HOLIDAY_TTL_MS = 3 * 24 * 3600 * 1000;

interface OhEntry {
  name: { text: string }[];
  startDate: string;
  endDate: string;
  nationwide?: boolean;
}
const norm = (h: OhEntry) => ({ name: h.name[0]?.text ?? '?', start: h.startDate, end: h.endDate, nationwide: !!h.nationwide });

export async function refreshHolidays(env: Env, f: typeof fetch = fetch): Promise<unknown> {
  const y = new Date().getUTCFullYear();
  const q = `countryIsoCode=DE&subdivisionCode=DE-SN&validFrom=${y - 1}-01-01&validTo=${y + 1}-12-31&languageIsoCode=DE`;
  const get = async (p: string) => {
    const r = await f(`${OH}/${p}?${q}`, { signal: AbortSignal.timeout(8000) }); // nie endlos auf die Quelle warten
    if (!r.ok) throw new Error(`${p}: HTTP ${r.status}`);
    return (await r.json()) as OhEntry[];
  };
  const [pub, school] = await Promise.all([get('PublicHolidays'), get('SchoolHolidays')]);
  const data = {
    source: 'openholidaysapi.org (DE-SN)',
    fetchedAt: new Date().toISOString().slice(0, 10),
    holidays: pub.map(norm),
    school: school.map(norm),
  };
  await env.DB.prepare('INSERT INTO kv (k, v, ts) VALUES (?1, ?2, ?3) ON CONFLICT(k) DO UPDATE SET v = excluded.v, ts = excluded.ts')
    .bind('holidays', JSON.stringify(data), Date.now())
    .run();
  return data;
}

async function holidays(env: Env, f: typeof fetch): Promise<Response> {
  const cached = await env.DB.prepare("SELECT v, ts FROM kv WHERE k = 'holidays'").first<{ v: string; ts: number }>();
  if (cached && Date.now() - cached.ts < HOLIDAY_TTL_MS) return json(JSON.parse(cached.v));
  try {
    return json(await refreshHolidays(env, f));
  } catch (e) {
    if (cached) return json(JSON.parse(cached.v)); // veralteter Stand ist besser als nichts
    return json({ error: String(e) }, 502);
  }
}

export async function handle(req: Request, env: Env, f: typeof fetch = fetch): Promise<Response> {
  try {
    return await route(req, env, f);
  } catch (e) {
    // Nie ohne Antwort/CORS enden: die App zeigt sonst nur „offline“ und niemand erfährt die Ursache
    return json({ error: 'Serverfehler', detail: String(e instanceof Error ? e.message : e).slice(0, 200) }, 500);
  }
}

async function route(req: Request, env: Env, f: typeof fetch): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const url = new URL(req.url);
  if (url.pathname === '/' || url.pathname === '/health') return json({ ok: true, app: 'familienplaner' });

  const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
  if (isBlocked(ip)) return json({ error: 'zu viele Fehlversuche – kurz warten' }, 429);
  const role = roleOf(req.headers.get('x-family-code') ?? '', env);
  if (!role) {
    if (tooManyFails(ip)) return json({ error: 'zu viele Fehlversuche – kurz warten' }, 429);
    return json({ error: 'Familiencode falsch' }, 401);
  }

  if (url.pathname === '/api/sync' && req.method === 'POST') return sync(req, env, role);
  if (url.pathname === '/api/invite' && req.method === 'POST') return invite(req, env, role);
  if (url.pathname === '/api/holidays' && req.method === 'GET') return holidays(env, f);
  return json({ error: 'nicht gefunden' }, 404);
}

export default {
  fetch: (req: Request, env: Env) => handle(req, env),
  scheduled: async (_e: ScheduledController, env: Env, ctx: ExecutionContext) => {
    ctx.waitUntil(refreshHolidays(env).catch(() => undefined));
  },
} satisfies ExportedHandler<Env>;
