// @vitest-environment jsdom
/**
 * Robustheit im Betrieb (siehe TESTSTRATEGIE.md, Zuverlässigkeit): Die App darf nie in einen Zustand geraten,
 * aus dem nur „beenden und neu starten“ hilft – weder durch ein hängendes Netz noch durch einen Darstellungsfehler.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { h, render } from 'preact';

type Store = typeof import('./store');
const fresh = async (): Promise<Store> => {
  vi.resetModules();
  localStorage.clear();
  localStorage.setItem('fp.settings', JSON.stringify({ server: 'https://sync.test', code: 'geheim', me: 'sebastian' }));
  return import('./store');
};
const ok = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
const never = () => new Promise<Response>(() => {});
/** Antwortet auf /api/sync mit `reply`, auf alles andere (Feiertage) mit 404. */
const server = (reply: (body: { since: number; items: { id: string }[] }) => Promise<Response>) =>
  vi.fn((url: string | URL | Request, init?: RequestInit) => (String(url).endsWith('/api/sync') ? reply(JSON.parse(String(init?.body))) : Promise.resolve(new Response('{}', { status: 404 }))));

describe('Abgleich: hängt nie dauerhaft', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('Anfrage ohne Antwort endet nach dem Zeitlimit; der nächste Abgleich läuft wieder', async () => {
    const store = await fresh();
    vi.stubGlobal('fetch', vi.fn(never));
    const first = store.sync();
    expect(store.getSyncState().status).toBe('syncing');
    void store.sync(); // zweiter Aufruf während des Laufs: wartet nicht in einer Schleife
    await vi.advanceTimersByTimeAsync(26_000);
    await first;
    expect(store.getSyncState()).toMatchObject({ status: 'error', msg: 'Server antwortet nicht' });

    vi.stubGlobal('fetch', server(() => ok({ rev: 7, role: 'write', items: [] })));
    await store.sync();
    expect(store.getSyncState().status).toBe('idle');
    expect(localStorage.getItem('fp.rev')).toBe('7');
  });

  it('hängende Antwort beim Lesen (Kopf da, Rumpf nie) zählt ebenfalls als Zeitüberschreitung', async () => {
    const store = await fresh();
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ status: 200, ok: true, json: () => new Promise(() => {}) } as unknown as Response)));
    const run = store.sync();
    await vi.advanceTimersByTimeAsync(26_000);
    await run;
    expect(store.getSyncState().status).toBe('error');
  });

  it('Einträge und Revision werden zusammen gespeichert; defekte Einträge vom Server stoppen nichts', async () => {
    const store = await fresh();
    vi.stubGlobal(
      'fetch',
      server(() =>
        ok({
          rev: 42,
          role: 'write',
          items: [
            { id: 'a', kind: 'event', title: 'Zahnarzt', updated: 5, start: '2027-03-10', end: '2027-03-10', persons: ['irma'], by: 'betty', _rev: 41, _text: 'Zahnarzt', _verb: 'new' },
            { id: 'b', kind: 'event', updated: 6, start: '', end: '9999-99-99', persons: null, by: 'unbekannt', owner: 'oma', _rev: 42, _text: 'kaputt' },
            null,
            { kind: 'event' },
          ],
        }),
      ),
    );
    await store.sync();
    expect(store.getSyncState().status).toBe('idle');
    const saved = JSON.parse(localStorage.getItem('fp.items')!) as { id: string; persons: unknown }[];
    expect(saved.map((i) => i.id).sort()).toEqual(['a', 'b']);
    expect(saved.find((i) => i.id === 'b')!.persons).toEqual([]);
    expect(localStorage.getItem('fp.rev')).toBe('42');
    expect(() => store.getCalendar().day('2027-03-10')).not.toThrow();
    expect(store.getCalendar().day('2027-03-10').events.map((e) => e.id)).toEqual(['a']);
  });

  it('eigene Änderung bekommt immer einen neueren Zeitstempel als der bekannte Stand (Uhr des Partners geht vor)', async () => {
    const store = await fresh();
    const future = Date.now() + 3600_000;
    vi.stubGlobal('fetch', server(() => ok({ rev: 1, role: 'write', items: [{ id: 'x', kind: 'task', title: 'Müll', updated: future, start: '2027-03-10', end: '2027-03-10', persons: [], by: 'betty' }] })));
    await store.sync();
    const mine = store.saveItem({ id: 'x', kind: 'task', title: 'Müll rausbringen', start: '2027-03-10', end: '2027-03-10', persons: [] });
    expect(mine.updated).toBeGreaterThan(future);
  });

  it('viele Änderungen gehen in Blöcken hoch, ohne dass etwas liegen bleibt', async () => {
    const store = await fresh();
    vi.stubGlobal('fetch', vi.fn(never)); // währenddessen kein Netz
    store.batch(() => {
      for (let i = 0; i < 650; i++) store.saveItem({ id: `m${i}`, kind: 'shop', title: `Artikel ${i}`, start: '2027-03-10', end: '2027-03-10', persons: [] });
    });
    await vi.advanceTimersByTimeAsync(30_000); // der erste Versuch läuft ins Zeitlimit
    const sizes: number[] = [];
    let rev = 0;
    vi.stubGlobal('fetch', server((b) => (sizes.push(b.items.length), ok({ rev: ++rev, role: 'write', items: [] }))));
    await store.sync();
    await vi.advanceTimersByTimeAsync(5_000); // Folgeläufe für den Rest
    expect(sizes.slice(0, 3)).toEqual([300, 300, 50]);
    expect(JSON.parse(localStorage.getItem('fp.dirty')!)).toEqual([]);
  });

  it('Serverwechsel: Abgleich beginnt von vorn und überträgt den eigenen Bestand', async () => {
    const store = await fresh();
    vi.stubGlobal('fetch', server(() => ok({ rev: 99, role: 'write', items: [] })));
    store.saveItem({ id: 'eigen', kind: 'event', title: 'Bleibt', start: '2027-03-10', end: '2027-03-10', persons: [] });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(JSON.parse(localStorage.getItem('fp.dirty')!)).toEqual([]);
    const seen: { since: number; n: number }[] = [];
    vi.stubGlobal('fetch', server((b) => (seen.push({ since: b.since, n: b.items.length }), ok({ rev: 3, role: 'write', items: [] }))));
    store.updateSettings({ server: 'https://neu.test' });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(seen[0]).toEqual({ since: 0, n: 1 });
  });
});

describe('Darstellungsfehler: Oberfläche fängt sich selbst', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    localStorage.clear();
  });

  it('erster Fehler: gesicherter UI-Zustand weg, Oberfläche wird neu aufgebaut; Fehler steht in der Diagnose', async () => {
    vi.resetModules();
    const { ErrorBoundary } = await import('./ui/ErrorBoundary');
    const { readErrors } = await import('./errlog');
    localStorage.setItem('fp.ui.sheet', JSON.stringify({ at: Date.now(), v: { t: 'edit' } }));
    localStorage.setItem('fp.items', '[]');
    // wirft genau so lange, wie der „kaputte“ gesicherte Zustand vorhanden ist
    const Child = () => {
      if (localStorage.getItem('fp.ui.sheet')) throw new Error('Entwurf passt nicht');
      return h('p', { id: 'ok' }, 'läuft');
    };
    const root = document.createElement('div');
    document.body.appendChild(root);
    render(h(ErrorBoundary, null, h(Child, null)), root);
    await new Promise((r) => setTimeout(r, 30));
    expect(document.getElementById('ok')?.textContent).toBe('läuft');
    expect(localStorage.getItem('fp.ui.sheet')).toBeNull();
    expect(localStorage.getItem('fp.items')).toBe('[]'); // Daten bleiben unberührt
    expect(readErrors().map((e) => [e.where, e.msg])).toEqual([['render', 'Entwurf passt nicht']]);
  });

  it('wiederholter Fehler: Hinweisseite mit „Neu laden“ statt leerem Bildschirm', async () => {
    vi.resetModules();
    const { ErrorBoundary } = await import('./ui/ErrorBoundary');
    const Child = () => {
      throw new Error('immer kaputt');
    };
    const root = document.createElement('div');
    document.body.appendChild(root);
    render(h(ErrorBoundary, null, h(Child, null)), root);
    await new Promise((r) => setTimeout(r, 30));
    expect(root.querySelector('.crash')?.textContent).toContain('Deine Einträge sind gespeichert');
    expect([...root.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Neu laden', 'Nochmal versuchen']);
    expect(root.textContent).toContain('immer kaputt');
  });

  it('Aufgaben-Formular: Vorlauf „2 Wochen“ vor der Datumswahl friert nichts mehr ein', async () => {
    vi.resetModules();
    (Element.prototype as unknown as { scrollIntoView?: () => void }).scrollIntoView ??= () => {};
    (globalThis as Record<string, unknown>).IntersectionObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    // genau der Zustand, der früher nach einem Neustart einen weißen Bildschirm hinterließ
    localStorage.setItem('fp.ui.sheet', JSON.stringify({ at: Date.now(), v: { t: 'edit', item: { kind: 'task' } } }));
    localStorage.setItem('fp.ui.edit', JSON.stringify({ at: Date.now(), v: { id: 'neu', kind: 'task', updated: 0, start: '', end: '', persons: [], lead: '2w', title: 'Ausweis' } }));
    const { App } = await import('./App');
    const { readErrors } = await import('./errlog');
    const root = document.createElement('div');
    document.body.appendChild(root);
    render(h(App, {}), root);
    await new Promise((r) => setTimeout(r, 60));
    expect(document.querySelector('.sheet')).not.toBeNull();
    expect((document.querySelector('.sheet input[type="text"]') as HTMLInputElement | null)?.value).toBe('Ausweis');
    expect(readErrors()).toEqual([]);
  });
});
