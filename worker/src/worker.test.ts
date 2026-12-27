import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { beforeEach, describe, expect, it } from 'vitest';
import { handle, type Env } from './index';

/** Minimaler D1-Ersatz auf Basis von node:sqlite, damit die echten SQL-Statements getestet werden. */
// node:sqlite per require laden (Vite kennt das Modul noch nicht als Builtin)
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: new (p: string) => any };

function fakeD1(): D1Database {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  const stmt = (sql: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => stmt(sql, a),
    first: async () => (db.prepare(sql).get(...(args as never[])) as unknown) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...(args as never[])) }),
    run: async () => (db.prepare(sql).run(...(args as never[])), { success: true }),
    __run: () => db.prepare(sql).run(...(args as never[])),
  });
  return {
    prepare: (sql: string) => stmt(sql),
    batch: async (list: { __run: () => unknown }[]) => list.map((s) => s.__run()),
  } as unknown as D1Database;
}

const env = (): Env => ({ DB: fakeD1(), FAMILY_CODE: 'geheim', READ_CODE: 'nurlesen' });
const call = (e: Env, path: string, init: RequestInit & { code?: string; ip?: string } = {}, f?: typeof fetch) =>
  handle(
    new Request(`https://x.test${path}`, {
      ...init,
      headers: { 'x-family-code': init.code ?? 'geheim', 'content-type': 'application/json', ...(init.ip ? { 'cf-connecting-ip': init.ip } : {}) },
    }),
    e,
    f,
  );
const item = (id: string, updated: number, extra = {}) => ({ id, kind: 'event', start: '2027-03-10', end: '2027-03-10', persons: [], updated, ...extra });

describe('Worker', () => {
  let e: Env;
  beforeEach(() => (e = env()));

  it('lehnt falschen Familiencode ab', async () => {
    expect((await call(e, '/api/sync', { method: 'POST', body: '{}', code: 'falsch' })).status).toBe(401);
    expect((await call(e, '/api/holidays', { code: '' })).status).toBe(401);
  });

  it('limitiert Fehlversuche am Code: nach 20/Minute 429', async () => {
    const ip = '203.0.113.99';
    let last = 0;
    for (let i = 0; i < 20; i++) last = (await call(e, '/api/sync', { method: 'POST', body: '{}', code: 'falsch', ip })).status;
    expect(last).toBe(401);
    expect((await call(e, '/api/sync', { method: 'POST', body: '{}', code: 'falsch', ip })).status).toBe(429);
    // andere IP ist nicht betroffen
    expect((await call(e, '/api/sync', { method: 'POST', body: '{}', code: 'falsch', ip: '203.0.113.100' })).status).toBe(401);
  });

  it('rev ist eindeutig (UNIQUE-Index)', async () => {
    await e.DB.prepare(`INSERT INTO items (id, data, updated, rev) VALUES ('a', '{}', 1, 7)`).run();
    await expect(e.DB.prepare(`INSERT INTO items (id, data, updated, rev) VALUES ('b', '{}', 1, 7)`).run()).rejects.toThrow();
  });

  it('synchronisiert zwischen zwei Geräten', async () => {
    const a = await (await call(e, '/api/sync', { method: 'POST', body: JSON.stringify({ since: 0, items: [item('1', 100, { title: 'Arzt' })] }) })).json() as { rev: number; items: { id: string }[] };
    expect(a.items.map((i) => i.id)).toEqual(['1']);
    // zweites Gerät holt alles
    const b = await (await call(e, '/api/sync', { method: 'POST', body: JSON.stringify({ since: 0, items: [] }) })).json() as typeof a;
    expect(b.items).toHaveLength(1);
    // zweites Gerät ändert, erstes holt nur das Neue
    await call(e, '/api/sync', { method: 'POST', body: JSON.stringify({ since: b.rev, items: [item('2', 200, { title: 'Kita' })] }) });
    const c = await (await call(e, '/api/sync', { method: 'POST', body: JSON.stringify({ since: a.rev, items: [] }) })).json() as typeof a;
    expect(c.items.map((i) => i.id)).toEqual(['2']);
    expect(c.rev).toBeGreaterThan(a.rev);
  });

  it('Last-Write-Wins: ältere Änderung überschreibt nicht', async () => {
    await call(e, '/api/sync', { method: 'POST', body: JSON.stringify({ items: [item('1', 500, { title: 'neu' })] }) });
    await call(e, '/api/sync', { method: 'POST', body: JSON.stringify({ items: [item('1', 400, { title: 'alt' })] }) });
    const r = await (await call(e, '/api/sync', { method: 'POST', body: '{"since":0}' })).json() as { items: { title: string }[] };
    expect(r.items[0].title).toBe('neu');
  });

  it('Löschen wird als Markierung synchronisiert und ungültige Einträge ignoriert', async () => {
    await call(e, '/api/sync', { method: 'POST', body: JSON.stringify({ items: [item('1', 1), { id: 'x' }, item('3', 5, { start: 'kaputt' })] }) });
    await call(e, '/api/sync', { method: 'POST', body: JSON.stringify({ items: [item('1', 2, { deleted: true })] }) });
    const r = await (await call(e, '/api/sync', { method: 'POST', body: '{"since":0}' })).json() as { items: { id: string; deleted?: boolean }[] };
    expect(r.items).toEqual([expect.objectContaining({ id: '1', deleted: true })]);
  });

  it('lädt Ferien von OpenHolidays, cached sie und fällt bei Ausfall auf den Cache zurück', async () => {
    let calls = 0;
    const f = (async (url: string) => {
      calls++;
      const school = String(url).includes('SchoolHolidays');
      return new Response(JSON.stringify([{ name: [{ text: school ? 'Sommerferien' : 'Neujahr' }], startDate: '2027-07-10', endDate: '2027-08-20', nationwide: !school }]));
    }) as unknown as typeof fetch;
    const r1 = await (await call(e, '/api/holidays', {}, f)).json() as { school: { name: string }[]; holidays: unknown[] };
    expect(r1.school[0].name).toBe('Sommerferien');
    expect(calls).toBe(2);
    await call(e, '/api/holidays', {}, f);
    expect(calls).toBe(2); // aus dem Cache
    const down = (async () => new Response('x', { status: 500 })) as unknown as typeof fetch;
    await e.DB.prepare("UPDATE kv SET ts = 0 WHERE k = 'holidays'").run(); // Cache abgelaufen
    const r3 = await call(e, '/api/holidays', {}, down);
    expect(r3.status).toBe(200); // veralteter Stand statt Fehler
  });

  it('liefert Revision und lesbare Beschreibung der Änderungen mit (für Hinweise)', async () => {
    const trip = item('t1', 2000, { kind: 'presence', mode: 'trip', persons: ['sebastian'], start: '2027-07-13', end: '2027-07-14', title: 'Messe Köln', by: 'sebastian', created: 1500 });
    const shop = item('s1', 2100, { kind: 'shop', title: 'Milch', by: 'sebastian' });
    await call(e, '/api/sync', { method: 'POST', body: JSON.stringify({ since: 0, items: [trip, shop] }) });
    const r = await (await call(e, '/api/sync', { method: 'POST', body: JSON.stringify({ since: 0, items: [] }) })).json() as { items: { id: string; _rev: number; _text?: string; _verb?: string }[] };
    const t = r.items.find((x) => x.id === 't1')!;
    expect(t._verb).toBe('new');
    expect(t._text).toBe('Dienstreise Sebastian, Di 13.07.–Mi 14.07.2027 – Messe Köln');
    expect(typeof t._rev).toBe('number');
    expect(r.items.find((x) => x.id === 's1')!._text).toBeUndefined(); // Einkauf wird nicht gemeldet
  });

  it('Lesecode: darf abgleichen und Ferien laden, aber nichts schreiben', async () => {
    await call(e, '/api/sync', { method: 'POST', body: JSON.stringify({ items: [item('1', 100, { title: 'Arzt' })] }) });
    const read = await call(e, '/api/sync', { method: 'POST', body: JSON.stringify({ since: 0, items: [] }), code: 'nurlesen' });
    expect(read.status).toBe(200);
    const data = await read.json() as { role: string; items: { id: string }[] };
    expect(data.role).toBe('read');
    expect(data.items).toHaveLength(1);
    const write = await call(e, '/api/sync', { method: 'POST', body: JSON.stringify({ items: [item('2', 200)] }), code: 'nurlesen' });
    expect(write.status).toBe(403);
    const all = await (await call(e, '/api/sync', { method: 'POST', body: '{"since":0}' })).json() as { role: string; items: unknown[] };
    expect(all.role).toBe('write');
    expect(all.items).toHaveLength(1); // der abgelehnte Eintrag wurde nicht gespeichert
  });
  it('behält unbekannte Zusatzfelder (Kompatibilität mit neueren/älteren Clients)', async () => {
    const res = await call(e, '/api/sync', { method: 'POST', body: JSON.stringify({ since: 0, items: [item('nf1', 1, { futureField: { nested: [1, 2] }, time: '10:00' })] }) });
    expect(res.status).toBe(200);
    const back = await call(e, '/api/sync', { method: 'POST', body: JSON.stringify({ since: 0, items: [] }) });
    const data = (await back.json()) as { items: Record<string, unknown>[] };
    const got = data.items.find((i) => i.id === 'nf1');
    expect(got).toMatchObject({ kind: 'event', time: '10:00', futureField: { nested: [1, 2] } }); // bleibt verlustfrei erhalten
  });
  it('ohne gesetzten Lesecode bleibt nur der Familiencode gültig', async () => {
    const e2: Env = { DB: fakeD1(), FAMILY_CODE: 'geheim' };
    expect((await call(e2, '/api/sync', { method: 'POST', body: '{}', code: 'nurlesen' })).status).toBe(401);
    expect((await call(e2, '/api/sync', { method: 'POST', body: '{}', code: '' })).status).toBe(401);
  });
});

describe('Termineinladung (/api/invite)', () => {
  const body = () =>
    JSON.stringify({
      to: 'oma@example.de',
      sender: 'Sebastian',
      item: { id: 'ev1', title: 'Kinderarzt U8', start: '2027-03-10', end: '2027-03-10', time: '15:00', endTime: '15:30', persons: ['Ida'], place: 'Praxis Dr. M.', note: 'Impfpass mitbringen' },
    });
  const mailEnv = (captured: unknown[], fail = false): Env => ({
    DB: fakeD1(),
    FAMILY_CODE: 'geheim',
    READ_CODE: 'nurlesen',
    INVITE_FROM: 'planer@example.de',
    SEND_EMAIL: {
      send: async (m: unknown) => {
        captured.push(m);
        if (fail) {
          const e = new Error('SMTP abgelehnt') as Error & { code: string };
          e.code = 'E_DELIVERY_FAILED';
          throw e;
        }
        return { messageId: 'm1' };
      },
    },
  });

  it('sendet Einladung mit ICS-Anhang (METHOD:REQUEST)', async () => {
    const sent: unknown[] = [];
    const r = await call(mailEnv(sent), '/api/invite', { method: 'POST', body: body() });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, messageId: 'm1' });
    expect(sent).toHaveLength(1);
    const m = sent[0] as { from: { email: string; name: string }; to: string; subject: string; text: string; attachments: { content: string; filename: string; type: string; disposition: string }[] };
    expect(m.from).toEqual({ email: 'planer@example.de', name: 'Familienplaner' });
    expect(m.to).toBe('oma@example.de');
    expect(m.subject).toContain('Einladung: Kinderarzt U8');
    expect(m.text).toContain('Ort: Praxis Dr. M.');
    expect(m.text).toContain('Betroffen: Ida');
    expect(m.text).toContain('Notiz: Impfpass mitbringen');
    expect(m.attachments).toHaveLength(1);
    expect(m.attachments[0].filename).toBe('termin.ics');
    expect(m.attachments[0].disposition).toBe('attachment');
    expect(m.attachments[0].type).toContain('text/calendar');
    expect(m.attachments[0].type).toContain('method=REQUEST');
    expect(m.attachments[0].content).toContain('BEGIN:VCALENDAR');
    expect(m.attachments[0].content).toContain('METHOD:REQUEST');
    expect(m.attachments[0].content).toContain('UID:ev1@familienplaner');
    expect(m.attachments[0].content).toContain('DTSTART;TZID=Europe/Berlin:20270310T150000');
    expect(m.attachments[0].content).toContain('DTEND;TZID=Europe/Berlin:20270310T153000');
    expect(m.attachments[0].content).toContain('SUMMARY:Kinderarzt U8');
    expect(m.attachments[0].content).toContain('LOCATION:Praxis Dr. M.');
  });

  it('Auth: falscher Code 401, Lesecode 403 (darf keine Einladungen senden)', async () => {
    const e = mailEnv([]);
    expect((await call(e, '/api/invite', { method: 'POST', body: body(), code: 'falsch' })).status).toBe(401);
    expect((await call(e, '/api/invite', { method: 'POST', body: body(), code: 'nurlesen' })).status).toBe(403);
  });

  it('Validierung: ungültige E-Mail / kaputter Termin / kaputtes JSON -> 400, nichts gesendet', async () => {
    const sent: unknown[] = [];
    const e = mailEnv(sent);
    const item = JSON.parse(body()).item;
    expect((await call(e, '/api/invite', { method: 'POST', body: JSON.stringify({ to: 'kaputt', item }) })).status).toBe(400);
    expect((await call(e, '/api/invite', { method: 'POST', body: JSON.stringify({ to: 'a@b.de', item: { id: 'x', start: 'kaputt', end: '2027-03-10', persons: [] } }) })).status).toBe(400);
    expect((await call(e, '/api/invite', { method: 'POST', body: 'kein json' })).status).toBe(400);
    expect(sent).toHaveLength(0);
  });

  it('ohne SEND_EMAIL/INVITE_FROM -> 503 mit klarem Fehler', async () => {
    const r = await call({ DB: fakeD1(), FAMILY_CODE: 'geheim' } as Env, '/api/invite', { method: 'POST', body: body() });
    expect(r.status).toBe(503);
    expect((await r.json() as { error: string }).error).toContain('nicht konfiguriert');
  });

  it('Sendefehler der Mail-API wird als 502 mit Fehlercode gemeldet', async () => {
    const r = await call(mailEnv([], true), '/api/invite', { method: 'POST', body: body() });
    expect(r.status).toBe(502);
    expect((await r.json() as { error: string }).error).toContain('E_DELIVERY_FAILED');
  });

  it('Rate-Limit: nach 30 Einladungen pro Stunde und IP -> 429', async () => {
    const e = mailEnv([]);
    const ip = '203.0.113.7';
    let last = 0;
    for (let i = 0; i < 30; i++) last = (await call(e, '/api/invite', { method: 'POST', body: body(), ip })).status;
    expect(last).toBe(200);
    expect((await call(e, '/api/invite', { method: 'POST', body: body(), ip })).status).toBe(429);
    expect((await call(e, '/api/invite', { method: 'POST', body: body(), ip: '203.0.113.8' })).status).toBe(200); // andere IP nicht betroffen
  });
});

describe('ICS-Feed-Abos', () => {
  let e: Env;
  beforeEach(() => (e = env()));

  const ICS = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:event1@schule.de
SUMMARY:Elternabend
DTSTART;VALUE=DATE:20270915
END:VEVENT
BEGIN:VEVENT
UID:event2@schule.de
SUMMARY:Elternsprechtag
DTSTART;TZID=Europe/Berlin:20270920T160000
DTEND;TZID=Europe/Berlin:20270920T180000
END:VEVENT
END:VCALENDAR`;

  it('GET /api/feeds liefert leere Liste', async () => {
    const r = await call(e, '/api/feeds');
    expect(r.status).toBe(200);
    expect((await r.json() as { feeds: unknown[] }).feeds).toEqual([]);
  });

  it('POST add: Feed hinzufügen, Duplikat abgelehnt', async () => {
    const r1 = await call(e, '/api/feeds', { method: 'POST', body: JSON.stringify({ action: 'add', feed: { url: 'https://schule.de/kal.ics', name: 'Schule', enabled: true } }) });
    expect(r1.status).toBe(200);
    expect(((await r1.json() as { feeds: unknown[] }).feeds).length).toBe(1);
    const r2 = await call(e, '/api/feeds', { method: 'POST', body: JSON.stringify({ action: 'add', feed: { url: 'https://schule.de/kal.ics', name: 'Dup', enabled: true } }) });
    expect(r2.status).toBe(409);
  });

  it('POST add: ungültige URL abgelehnt', async () => {
    const r = await call(e, '/api/feeds', { method: 'POST', body: JSON.stringify({ action: 'add', feed: { url: 'keine-url', name: 'x', enabled: true } }) });
    expect(r.status).toBe(400);
  });

  it('Lesezugriff darf keine Feeds ändern', async () => {
    const r = await call(e, '/api/feeds', { method: 'POST', code: 'nurlesen', body: JSON.stringify({ action: 'add', feed: { url: 'https://x.de/a.ics', name: 'x', enabled: true } }) });
    expect(r.status).toBe(403);
  });

  it('toggle + remove', async () => {
    await call(e, '/api/feeds', { method: 'POST', body: JSON.stringify({ action: 'add', feed: { url: 'https://a.de/x.ics', name: 'A', enabled: true } }) });
    const t = await call(e, '/api/feeds', { method: 'POST', body: JSON.stringify({ action: 'toggle', feed: { url: 'https://a.de/x.ics', name: 'A', enabled: true } }) });
    const feeds = (await t.json() as { feeds: { enabled: boolean }[] }).feeds;
    expect(feeds[0].enabled).toBe(false);
    const rm = await call(e, '/api/feeds', { method: 'POST', body: JSON.stringify({ action: 'remove', feed: { url: 'https://a.de/x.ics', name: 'A', enabled: false } }) });
    expect(((await rm.json() as { feeds: unknown[] }).feeds).length).toBe(0);
  });

  it('refreshFeeds parst ICS und speichert Items mit source', async () => {
    await call(e, '/api/feeds', { method: 'POST', body: JSON.stringify({ action: 'add', feed: { url: 'https://schule.de/kal.ics', name: 'Schule', enabled: true } }) });
    const fakeFetch = (async (url: string) => new Response(ICS, { status: 200 })) as typeof fetch;
    const { refreshFeeds } = await import('./index');
    const results = await refreshFeeds(e, fakeFetch);
    expect(results.length).toBe(1);
    expect(results[0].added).toBe(2);
    // Items wurden gespeichert und tauchen beim Sync auf
    const sync = await call(e, '/api/sync', { method: 'POST', body: JSON.stringify({ since: 0, items: [] }) });
    const data = await sync.json() as { items: { id: string; source?: string; kind: string; title?: string }[] };
    const feedItems = data.items.filter((i) => i.source === 'ics:https://schule.de/kal.ics');
    expect(feedItems.length).toBe(2);
    expect(feedItems.every((i) => i.kind === 'info')).toBe(true);
    expect(feedItems.map((i) => i.title).sort()).toEqual(['Elternabend', 'Elternsprechtag']);
  });

  it('refreshFeeds löscht nicht mehr vorhandene Feed-Einträge', async () => {
    await call(e, '/api/feeds', { method: 'POST', body: JSON.stringify({ action: 'add', feed: { url: 'https://schule.de/kal.ics', name: 'Schule', enabled: true } }) });
    const { refreshFeeds } = await import('./index');
    const full = (async () => new Response(ICS, { status: 200 })) as typeof fetch;
    await refreshFeeds(e, full);
    // Feed ändert sich: nur noch 1 Event
    const reduced = (async () => new Response(ICS.split('BEGIN:VEVENT')[0] + 'BEGIN:VEVENT\nUID:event1@schule.de\nSUMMARY:Elternabend\nDTSTART;VALUE=DATE:20270915\nEND:VEVENT\nEND:VCALENDAR', { status: 200 })) as typeof fetch;
    const r = await refreshFeeds(e, reduced);
    expect(r[0].removed).toBe(1);
    const sync = await call(e, '/api/sync', { method: 'POST', body: JSON.stringify({ since: 0, items: [] }) });
    const data = await sync.json() as { items: { source?: string }[] };
    expect(data.items.filter((i) => i.source === 'ics:https://schule.de/kal.ics').length).toBe(1);
  });

  it('refreshFeeds ignoriert deaktivierte Feeds', async () => {
    await call(e, '/api/feeds', { method: 'POST', body: JSON.stringify({ action: 'add', feed: { url: 'https://schule.de/kal.ics', name: 'Schule', enabled: true } }) });
    await call(e, '/api/feeds', { method: 'POST', body: JSON.stringify({ action: 'toggle', feed: { url: 'https://schule.de/kal.ics', name: 'Schule', enabled: true } }) });
    const { refreshFeeds } = await import('./index');
    const fakeFetch = (async () => new Response(ICS, { status: 200 })) as typeof fetch;
    const results = await refreshFeeds(e, fakeFetch);
    expect(results.length).toBe(0);
  });
});
