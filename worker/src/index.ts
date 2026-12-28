import { annotateChanges } from '../../app/src/core/describe';
import { toIcs, parseIcs } from '../../app/src/core/ics';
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

const ISO = /^\d{4}-\d{2}-\d{2}$/;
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
    typeof x.start === 'string' && ISO.test(x.start) &&
    typeof x.end === 'string' && ISO.test(x.end)
  );
}

/* ---------- SSE: Echtzeit-Push bei Änderungen (ersetzt 15-Min-Polling) ---------- */
const sseClients = new Set<ReadableStreamDefaultController<Uint8Array>>();
const sseEnc = new TextEncoder();
function broadcastChange(): void {
  if (!sseClients.size) return;
  const msg = `event: change\ndata: ${Date.now()}\n\n`;
  for (const c of sseClients) {
    try {
      c.enqueue(sseEnc.encode(msg));
    } catch {
      sseClients.delete(c);
    }
  }
}
function eventsStream(): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      sseClients.add(c);
      c.enqueue(sseEnc.encode(`event: hello\ndata: ${Date.now()}\n\n`));
    },
    cancel(c) {
      sseClients.delete(c);
    },
  });
  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
      ...CORS,
    },
  });
}

/** Abgleich: Client schickt geänderte Einträge + letzte bekannte Revision, bekommt alles Neuere zurück. */
async function sync(req: Request, env: Env, role: Role): Promise<Response> {
  let body: { since?: number; items?: unknown[] };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'ungültiges JSON' }, 400);
  }
  const since = Number(body.since) || 0;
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
        broadcastChange();
      } catch {
        // UNIQUE(rev) verletzt durch parallelen Sync -> einmal mit frischen Revisionen wiederholen
        await env.DB.batch(await build());
        broadcastChange();
      }
    }
  }

  const rows = await env.DB.prepare('SELECT data, rev FROM items WHERE rev > ?1 ORDER BY rev').bind(since).all<{ data: string; rev: number }>();
  const top = (await env.DB.prepare('SELECT COALESCE(MAX(rev),0) AS m FROM items').first<{ m: number }>())?.m ?? 0;
  // _rev: Server-Revision, _text/_verb: lesbare Beschreibung der Änderung (für Hinweise „Betty hat … eingetragen“)
  const items = annotateChanges((rows.results ?? []).map((r) => ({ ...(JSON.parse(r.data) as Item), _rev: r.rev })));
  return json({ rev: Math.max(top, since), role, items });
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
    const r = await f(`${OH}/${p}?${q}`);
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

/* ---------- ICS-Feed-Abos (externe Kalender, read-only) ---------- */
export interface Feed {
  url: string;
  name: string;
  enabled: boolean;
}

const FEEDS_KEY = 'ics_feeds';
const FEED_ITEM_PREFIX = 'ics:';

async function getFeeds(env: Env): Promise<Feed[]> {
  const row = await env.DB.prepare('SELECT v FROM kv WHERE k = ?1').bind(FEEDS_KEY).first<{ v: string }>();
  if (!row) return [];
  try {
    const parsed = JSON.parse(row.v);
    return Array.isArray(parsed) ? (parsed as Feed[]).filter((x) => x && typeof x.url === 'string') : [];
  } catch {
    return [];
  }
}

async function saveFeeds(env: Env, feeds: Feed[]): Promise<void> {
  await env.DB.prepare('INSERT INTO kv (k, v, ts) VALUES (?1, ?2, ?3) ON CONFLICT(k) DO UPDATE SET v = excluded.v, ts = excluded.ts')
    .bind(FEEDS_KEY, JSON.stringify(feeds), Date.now())
    .run();
}

async function feedsApi(req: Request, env: Env, role: Role, url: URL): Promise<Response> {
  if (role !== 'write') return json({ error: 'Nur Vollzugriff', role }, 403);
  if (req.method === 'GET') return json({ feeds: await getFeeds(env) });
  if (req.method === 'POST') {
    let body: { action?: string; feed?: Feed };
    try {
      body = await req.json();
    } catch {
      return json({ error: 'ungültiges JSON' }, 400);
    }
    const feeds = await getFeeds(env);
    if (body.action === 'add' && body.feed) {
      const f = body.feed;
      if (typeof f.url !== 'string' || !/^https?:\/\//.test(f.url) || f.url.length > 500) return json({ error: 'ungültige URL' }, 400);
      if (feeds.some((x) => x.url === f.url)) return json({ error: 'Feed existiert bereits' }, 409);
      feeds.push({ url: f.url, name: typeof f.name === 'string' && f.name.trim() ? f.name.trim().slice(0, 100) : f.url, enabled: f.enabled !== false });
    } else if (body.action === 'toggle' && body.feed) {
      const i = feeds.findIndex((x) => x.url === body.feed!.url);
      if (i < 0) return json({ error: 'Feed nicht gefunden' }, 404);
      feeds[i].enabled = !feeds[i].enabled;
    } else if (body.action === 'remove' && body.feed) {
      const i = feeds.findIndex((x) => x.url === body.feed!.url);
      if (i < 0) return json({ error: 'Feed nicht gefunden' }, 404);
      feeds.splice(i, 1);
      // zugehörige Einträge löschen
      const stale = await env.DB.prepare("SELECT id FROM items WHERE id LIKE ?1").bind(`${FEED_ITEM_PREFIX}%`).all<{ id: string }>();
      for (const row of stale.results ?? []) {
        await env.DB.prepare('DELETE FROM items WHERE id = ?1').bind(row.id).run();
      }
    } else {
      return json({ error: 'unbekannte Aktion' }, 400);
    }
    await saveFeeds(env, feeds);
    return json({ feeds });
  }
  return json({ error: 'nicht gefunden' }, 404);
}

/** Alle aktivierten ICS-Feeds abrufen, parsen und als Items mit source="ics:<url>" speichern. */
export async function refreshFeeds(env: Env, f: typeof fetch = fetch): Promise<{ feed: string; added: number; removed: number; error?: string }[]> {
  const feeds = (await getFeeds(env)).filter((x) => x.enabled);
  const results: { feed: string; added: number; removed: number; error?: string }[] = [];
  const now = Date.now();
  for (const feed of feeds) {
    const source = `${FEED_ITEM_PREFIX}${feed.url}`;
    try {
      const res = await f(feed.url, { headers: { accept: 'text/calendar, text/plain, */*' } });
      if (!res.ok) {
        results.push({ feed: feed.url, added: 0, removed: 0, error: `HTTP ${res.status}` });
        continue;
      }
      const text = await res.text();
      const events = parseIcs(text);
      const seenIds = new Set<string>();
      let rev = Math.max(now, ((await env.DB.prepare('SELECT COALESCE(MAX(rev),0) AS m FROM items').first<{ m: number }>())?.m ?? 0) + 1);
      const stmts: D1PreparedStatement[] = [];
      for (const ev of events) {
        const id = `${source}:${ev.title}:${ev.start}`;
        seenIds.add(id);
        const item: Item = {
          id, kind: 'info', updated: now, start: ev.start, end: ev.end, title: ev.title,
          time: ev.time, endTime: ev.endTime, note: ev.note, persons: [], source,
        };
        stmts.push(
          env.DB.prepare(
            `INSERT INTO items (id, data, updated, rev) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated = excluded.updated, rev = excluded.rev
             WHERE excluded.updated > items.updated`,
          ).bind(id, JSON.stringify(item), now, rev++),
        );
      }
      const existing = await env.DB.prepare("SELECT id FROM items WHERE json_extract(data, '$.source') = ?1").bind(source).all<{ id: string }>();
      let removed = 0;
      for (const row of existing.results ?? []) {
        if (!seenIds.has(row.id)) {
          stmts.push(env.DB.prepare('DELETE FROM items WHERE id = ?1').bind(row.id));
          removed++;
        }
      }
      if (stmts.length) {
        try {
          await env.DB.batch(stmts);
        } catch {
          await env.DB.batch(stmts); // Retry bei rev-Kollision
        }
      }
      results.push({ feed: feed.url, added: seenIds.size, removed });
    } catch (e) {
      results.push({ feed: feed.url, added: 0, removed: 0, error: String(e) });
    }
  }
  if (results.some((r) => r.added > 0 || r.removed > 0)) broadcastChange();
  return results;
}

export async function handle(req: Request, env: Env, f: typeof fetch = fetch): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const url = new URL(req.url);
  if (url.pathname === '/' || url.pathname === '/health') return json({ ok: true, app: 'familienplaner' });

  const role = roleOf(req.headers.get('x-family-code') ?? url.searchParams.get('code') ?? '', env);
  if (!role) {
    const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
    if (tooManyFails(ip)) return json({ error: 'zu viele Fehlversuche – kurz warten' }, 429);
    return json({ error: 'Familiencode falsch' }, 401);
  }

  if (url.pathname === '/api/sync' && req.method === 'POST') return sync(req, env, role);
  if (url.pathname === '/api/events' && req.method === 'GET') return eventsStream();
  if (url.pathname === '/api/feeds') return feedsApi(req, env, role, url);
  if (url.pathname === '/api/invite' && req.method === 'POST') return invite(req, env, role);
  if (url.pathname === '/api/holidays' && req.method === 'GET') return holidays(env, f);
  return json({ error: 'nicht gefunden' }, 404);
}

export default {
  fetch: (req: Request, env: Env) => handle(req, env),
  scheduled: async (_e: ScheduledController, env: Env, ctx: ExecutionContext) => {
    ctx.waitUntil(refreshHolidays(env).catch(() => undefined));
    ctx.waitUntil(refreshFeeds(env).catch(() => undefined));
  },
} satisfies ExportedHandler<Env>;
