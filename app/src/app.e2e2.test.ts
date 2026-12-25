// @vitest-environment jsdom
/**
 * E2E (Robustheit & Zugriff, siehe TESTSTRATEGIE.md):
 * a11y-Smoke (jeder Button hat aria-label oder Text), Offline (Sync schlägt fehl, App bleibt bedienbar),
 * App-Kill (Entwurf übersteht Remount), korruptes localStorage (App startet mit Defaults),
 * Lesezugriff (private Infomappen-Karten + Bearbeiten ausgeblendet).
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { h, render } from 'preact';
import { today } from './core/dates';

const click = (el: Element) => void el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
const setInput = (el: HTMLInputElement, v: string) => {
  el.value = v;
  el.dispatchEvent(new Event('input', { bubbles: true }));
};
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

const mount = async () => {
  document.body.innerHTML = '';
  const { App } = await import('./App');
  const root = document.createElement('div');
  document.body.appendChild(root);
  render(h(App, {}), root);
  await tick(60);
  return root;
};
const tabBtn = (label: string) => [...document.querySelectorAll('.tabs button')].find((b) => b.textContent?.includes(label))!;

describe('E2E: Robustheit, a11y, Offline, Resume, Lesezugriff', () => {
  beforeAll(() => {
    (Element.prototype as unknown as { scrollIntoView?: () => void }).scrollIntoView ??= () => {};
    (globalThis as Record<string, unknown>).IntersectionObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  });

  it('a11y-Smoke: jeder Button hat aria-label oder sichtbaren Text (Home, Kalender, Mahlzeiten, Mehr)', async () => {
    localStorage.clear();
    await mount();
    const check = () =>
      [...document.querySelectorAll('button')].filter(
        (b) => !b.getAttribute('aria-label') && !(b.textContent ?? '').trim() && !b.getAttribute('title'),
      );
    expect(check(), 'Buttons ohne Label auf Start').toEqual([]);
    for (const label of ['Kalender', 'Mahlzeit', 'Mehr']) {
      click(tabBtn(label));
      await tick(50);
      expect(check(), `Buttons ohne Label in „${label}“`).toEqual([]);
    }
  });

  it('Offline: Sync schlägt fehl → Status „error/offline“, App bleibt voll bedienbar', async () => {
    localStorage.clear();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    try {
      await mount();
      const { updateSettings, sync } = await import('./store');
      updateSettings({ me: 'sebastian', server: 'https://x.test', code: 'geheim' });
      await sync(); // fetch schlägt fehl
      await tick(60);
      const syncBtn = document.querySelector('header .sync')!;
      expect(syncBtn.className).toContain('sync-error');
      // App weiterhin bedienbar: Tabwechsel + Ansichtwechsel funktionieren
      click(tabBtn('Mahlzeit'));
      await tick(50);
      expect(document.querySelector('.meal-add')).toBeTruthy();
      click(tabBtn('Kalender'));
      await tick(50);
      expect(document.querySelector('.seg-ctl')).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('App-Kill: offener Bearbeiten-Entwurf wird nach Remount wiederhergestellt', async () => {
    localStorage.clear();
    await mount();
    // Langdruck → Picker → Termin → Titel eintippen
    document.querySelector('.home-btn')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await tick(500);
    click([...document.querySelectorAll('.kinds .kind')].find((k) => (k.textContent ?? '').includes('Termin'))!);
    await tick(60);
    setInput(document.querySelector('.sheet input[type="text"]') as HTMLInputElement, 'Entwurf-Test');
    await tick(40);
    // App-Kill simulieren: DOM wegwerfen OHNE React-Cleanup (so verhält sich ein echtes Kill der WebView)
    document.body.innerHTML = '';
    const { App } = await import('./App');
    const root2 = document.createElement('div');
    document.body.appendChild(root2);
    render(h(App, {}), root2);
    await tick(80);
    const sheet = document.querySelector('.sheet');
    expect(sheet, 'Sheet nach Remount nicht wiederhergestellt').toBeTruthy();
    expect((sheet!.querySelector('input[type="text"]') as HTMLInputElement).value).toBe('Entwurf-Test');
  });

  it('korruptes localStorage: App startet mit Defaults, ohne Ausnahme', async () => {
    localStorage.clear();
    localStorage.setItem('fp.items', '{kaputt');
    localStorage.setItem('fp.settings', '???');
    localStorage.setItem('fp.ui.sheet', 'nullx');
    vi.resetModules(); // frischer Store liest das kaputte localStorage
    const errors: unknown[] = [];
    window.addEventListener('error', (e) => errors.push(e.error ?? e.message));
    await mount();
    expect(errors).toEqual([]);
    expect(document.querySelector('.app')).toBeTruthy();
    click(tabBtn('Kalender'));
    await tick(50);
    expect(document.querySelector('.seg-ctl')).toBeTruthy();
  });

  it('Lesezugriff: private Infomappen-Karten und Anlage/Bearbeiten sind ausgeblendet', async () => {
    localStorage.clear();
    document.body.innerHTML = '';
    const { App } = await import('./App');
    const { saveItem, updateSettings } = await import('./store');
    updateSettings({ me: 'sebastian', server: '', code: '' });
    const t = today();
    saveItem({ id: 'f1', kind: 'fact', title: 'Kinderarzt Dr. X', cat: 'gesundheit', start: t, end: t, persons: [], updated: 0 } as never);
    saveItem({ id: 'f2', kind: 'fact', title: 'Geheimkarte Versicherung', cat: 'dokumente', private: true, start: t, end: t, persons: [], updated: 0 } as never);
    updateSettings({ role: 'read' }); // erst danach Lesezugriff – saveItem verweigert Schreiben im Lesezugriff (by design)
    const root = document.createElement('div');
    document.body.appendChild(root);
    render(h(App, {}), root);
    await tick(60);
    expect(document.querySelector('.ro-badge'), '„nur Lesen“-Badge fehlt').toBeTruthy();
    click(tabBtn('Mehr'));
    await tick(50);
    click([...document.querySelectorAll('.more-row')].find((r) => r.textContent?.includes('Infomappe'))!);
    await tick(60);
    const txt = document.body.textContent ?? '';
    expect(txt).toContain('Kinderarzt Dr. X');
    expect(txt).not.toContain('Geheimkarte');
    expect([...document.querySelectorAll('button')].some((b) => b.textContent?.includes('Neue Karte'))).toBe(false);
  });

  it('Einkaufslisten: mehrere Listen über Registerkarten anlegen, befüllen, wechseln, umbenennen, löschen (Undo)', async () => {
    localStorage.clear();
    document.body.innerHTML = '';
    vi.resetModules(); // frischer Store (vorherige Tests setzen z. B. role=read)
    const { App } = await import('./App');
    const { updateSettings } = await import('./store');
    updateSettings({ me: 'sebastian', server: '', code: '', role: 'write' }); // kein Netzwerk im Test
    const root = document.createElement('div');
    document.body.appendChild(root);
    render(h(App, {}), root);
    await tick(60);

    const submitForm = (f: Element) => void f.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    const listTabs = () => [...document.querySelectorAll('.shop-tabs [role="tab"]')] as HTMLElement[];
    const ls = () => JSON.parse(localStorage.getItem('fp.items') ?? '[]') as { id: string; title?: string; kind: string; parent?: string; shopList?: boolean; deleted?: boolean }[];
    const add = async (v: string) => {
      const f = document.querySelector('.shop-add') as HTMLFormElement;
      setInput(f.querySelector('input') as HTMLInputElement, v);
      await tick();
      submitForm(f);
      await tick();
    };

    click(tabBtn('Einkauf'));
    await tick(50);
    expect(listTabs().map((t) => t.textContent?.trim())).toEqual(['Allgemeines']); // nur Standardliste

    // Artikel in „Allgemeines“ (ohne parent)
    await add('Milch');
    expect(document.querySelectorAll('.shop-row').length).toBe(1);
    expect(document.querySelector('.shop-row')?.textContent).toContain('Milch');

    // Neue Liste „Drogerie“ anlegen → wird direkt aktiv
    click(document.querySelector('.shop-tabs .chip[aria-label="Neue Einkaufsliste anlegen"]')!);
    await tick();
    const lf = document.querySelector('.list-form') as HTMLFormElement;
    expect(lf, 'Anlage-Formular fehlt').toBeTruthy();
    setInput(lf.querySelector('input') as HTMLInputElement, 'Drogerie');
    await tick();
    submitForm(lf);
    await tick();
    expect(listTabs().map((t) => t.textContent?.trim())).toEqual(['Allgemeines (1)', 'Drogerie']);
    expect(document.querySelector('.shop-tabs [role="tab"].on')?.textContent).toContain('Drogerie');

    // Artikel landet in der aktiven Liste
    await add('Shampoo');
    expect(document.querySelectorAll('.shop-row').length).toBe(1);
    expect(document.querySelector('.shop-row')?.textContent).toContain('Shampoo');
    const drogerie = ls().find((i) => i.shopList);
    expect(drogerie?.title).toBe('Drogerie');
    expect(ls().find((i) => i.title === 'Shampoo')?.parent).toBe(drogerie?.id);
    expect(ls().find((i) => i.title === 'Milch')?.parent).toBeUndefined();

    // Wechsel zu „Allgemeines“: Milch sichtbar, Shampoo nicht
    click(listTabs().find((t) => t.textContent?.includes('Allgemeines'))!);
    await tick();
    expect(document.querySelector('.shop-row')?.textContent).toContain('Milch');
    expect(document.body.textContent).not.toContain('Shampoo');

    // Zurück zur eigenen Liste und umbenennen
    click(listTabs().find((t) => t.textContent?.includes('Drogerie'))!);
    await tick();
    click(document.querySelector('.shop-tabs [aria-label="Liste bearbeiten"]')!);
    await tick();
    const lf2 = document.querySelector('.list-form') as HTMLFormElement;
    expect((lf2.querySelector('input') as HTMLInputElement).value).toBe('Drogerie');
    setInput(lf2.querySelector('input') as HTMLInputElement, 'Drogerie & Co');
    await tick();
    submitForm(lf2);
    await tick();
    expect(listTabs().some((t) => t.textContent?.includes('Drogerie & Co'))).toBe(true);

    // Löschen: Liste + Artikel als gelöscht markiert, aktive Tab fällt auf „Allgemeines“, Undo stellt her
    click(document.querySelector('.shop-tabs [aria-label="Liste bearbeiten"]')!);
    await tick();
    click([...document.querySelectorAll('.list-form button')].find((b) => b.textContent?.includes('Löschen'))!);
    await tick();
    expect(listTabs()).toHaveLength(1);
    expect(document.querySelector('.shop-tabs [role="tab"].on')?.textContent).toContain('Allgemeines');
    expect(ls().find((i) => i.shopList)?.deleted).toBe(true);
    expect(ls().find((i) => i.title === 'Shampoo')?.deleted).toBe(true);
    click([...document.querySelectorAll('.snack button')].find((b) => b.textContent?.includes('Rückgängig'))!);
    await tick();
    expect(ls().find((i) => i.shopList)?.deleted).toBeFalsy();
    expect(ls().find((i) => i.title === 'Shampoo')?.deleted).toBeFalsy();
  });

  it('Einkaufslisten: Artikel per Verschieben-Knopf in eine andere Liste verschieben (mit Rückgängig)', async () => {
    localStorage.clear();
    document.body.innerHTML = '';
    vi.resetModules();
    const { App } = await import('./App');
    const { updateSettings } = await import('./store');
    updateSettings({ me: 'sebastian', server: '', code: '', role: 'write' });
    const root = document.createElement('div');
    document.body.appendChild(root);
    render(h(App, {}), root);
    await tick(60);

    const submitForm = (f: Element) => void f.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    const listTabs = () => [...document.querySelectorAll('.shop-tabs [role="tab"]')] as HTMLElement[];
    const ls = () => JSON.parse(localStorage.getItem('fp.items') ?? '[]') as { id: string; title?: string; kind: string; parent?: string; shopList?: boolean; deleted?: boolean }[];
    const rowByTitle = (t: string) => [...document.querySelectorAll('.shop-row')].find((r) => r.textContent?.includes(t)) as HTMLElement;
    const add = async (v: string) => {
      const f = document.querySelector('.shop-add') as HTMLFormElement;
      setInput(f.querySelector('input') as HTMLInputElement, v);
      await tick();
      submitForm(f);
      await tick();
    };

    click(tabBtn('Einkauf'));
    await tick(50);
    await add('Milch');

    // Liste „Drogerie“ anlegen
    click(document.querySelector('.shop-tabs .chip[aria-label="Neue Einkaufsliste anlegen"]')!);
    await tick();
    const lf = document.querySelector('.list-form') as HTMLFormElement;
    setInput(lf.querySelector('input') as HTMLInputElement, 'Drogerie');
    await tick();
    submitForm(lf);
    await tick();
    const drogerie = ls().find((i) => i.shopList)!;
    expect(drogerie?.title).toBe('Drogerie');

    // Zurück zu „Allgemeines“, Verschieben-Modus am Milch-Eintrag starten
    click(listTabs().find((t) => t.textContent?.includes('Allgemeines'))!);
    await tick();
    click(rowByTitle('Milch').querySelector('.x-btn[aria-label="in andere Liste verschieben"]')!);
    await tick();
    expect(document.querySelector('.quick'), 'Hinweis „andere Liste antippen“ fehlt').toBeTruthy();
    expect(rowByTitle('Milch').className).toContain('on');

    // Zielliste antippen → Artikel landet dort, Ansicht wechselt mit, Modus endet
    click(listTabs().find((t) => t.textContent?.includes('Drogerie'))!);
    await tick();
    expect(ls().find((i) => i.title === 'Milch')?.parent).toBe(drogerie.id);
    expect(document.querySelector('.shop-tabs [role="tab"].on')?.textContent).toContain('Drogerie');
    expect(rowByTitle('Milch')).toBeTruthy();
    expect(document.querySelector('.quick')).toBeNull();

    // „Allgemeines“ ist jetzt leer
    click(listTabs().find((t) => t.textContent?.includes('Allgemeines'))!);
    await tick();
    expect(document.querySelector('.shop-row')).toBeNull();

    // Zurück nach „Allgemeines“ verschieben (parent wird entfernt)
    click(listTabs().find((t) => t.textContent?.includes('Drogerie'))!);
    await tick();
    click(rowByTitle('Milch').querySelector('.x-btn[aria-label="in andere Liste verschieben"]')!);
    await tick();
    click(listTabs().find((t) => t.textContent?.includes('Allgemeines'))!);
    await tick();
    expect(ls().find((i) => i.title === 'Milch')?.parent).toBeUndefined();
    expect(document.querySelector('.shop-tabs [role="tab"].on')?.textContent).toContain('Allgemeines');
    expect(rowByTitle('Milch')).toBeTruthy();

    // Rückgängig stellt die vorherige Liste wieder her
    click([...document.querySelectorAll('.snack button')].find((b) => b.textContent?.includes('Rückgängig'))!);
    await tick();
    expect(ls().find((i) => i.title === 'Milch')?.parent).toBe(drogerie.id);
  });

  it('Einkauf & Checkliste: Text eines Eintrags nachträglich ändern (Stift, Langdruck, Esc)', async () => {
    localStorage.clear();
    document.body.innerHTML = '';
    vi.resetModules();
    const { updateSettings, addShop, createList, addChecks } = await import('./store');
    updateSettings({ me: 'sebastian', server: '', code: '', role: 'write' });
    addShop('Milch');
    const listId = createList('Packliste', false);
    addChecks(listId, 'Zahnbürste');
    const { Shop } = await import('./ui/Shop');
    const root = document.createElement('div');
    document.body.appendChild(root);
    render(h(Shop, { focusSignal: 0 }), root);
    await tick(60);
    const ls = () => JSON.parse(localStorage.getItem('fp.items') ?? '[]') as { kind: string; title?: string; deleted?: boolean; done?: boolean }[];
    const submitForm = (f: Element) => void f.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    // Stift-Knopf → Eingabefeld mit altem Text → Enter speichert
    click(document.querySelector('.shop-row .x-btn[aria-label="Text ändern"]')!);
    await tick(60);
    const inp = document.querySelector('.shop-row .inline-edit input') as HTMLInputElement;
    expect(inp, 'Eingabefeld zum Ändern fehlt').toBeTruthy();
    expect(inp.value).toBe('Milch');
    setInput(inp, 'Hafermilch ');
    await tick();
    submitForm(inp.closest('form')!);
    await tick(40);
    expect(ls().filter((i) => i.kind === 'shop' && !i.deleted).map((i) => i.title)).toEqual(['Hafermilch']);
    expect(document.querySelector('.inline-edit')).toBeNull();
    expect(document.querySelector('.shop-row')!.textContent).toContain('Hafermilch');

    // Langdruck auf den Text → Bearbeiten (kein Abhaken); Esc bricht ab
    const txt = document.querySelector('.shop-row .grow') as HTMLElement;
    txt.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 10 }));
    await tick(560);
    txt.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    click(txt);
    await tick(40);
    const inp2 = document.querySelector('.shop-row .inline-edit input') as HTMLInputElement;
    expect(inp2, 'Langdruck öffnet kein Eingabefeld').toBeTruthy();
    expect(ls().find((i) => i.kind === 'shop')?.done).toBeFalsy(); // Langdruck hakt nicht ab
    setInput(inp2, 'Verworfen');
    inp2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await tick(40);
    expect(ls().find((i) => i.kind === 'shop')?.title).toBe('Hafermilch');

    // Checkliste: Punkt umbenennen
    render(null, root);
    const { Lists } = await import('./ui/Lists');
    localStorage.setItem('fp.ui', JSON.stringify({ 'lists.open': listId }));
    render(h(Lists, {}), root);
    await tick(60);
    if (!document.querySelector('.list-head')) click([...document.querySelectorAll('.more-row')].find((r) => r.textContent?.includes('Packliste'))!);
    await tick(40);
    click(document.querySelector('.shop-row .x-btn[aria-label="Text ändern"]')!);
    await tick(60);
    const inp3 = document.querySelector('.shop-row .inline-edit input') as HTMLInputElement;
    expect(inp3.value).toBe('Zahnbürste');
    setInput(inp3, 'Zahnbürste + Zahnpasta');
    inp3.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); // Fokusverlust speichert
    await tick(40);
    expect(ls().find((i) => i.kind === 'check' && !i.deleted)?.title).toBe('Zahnbürste + Zahnpasta');
  });

  it('Einkauf: Mengen erkennen, nach Gängen gruppieren, Gang umstellen (wird gemerkt)', async () => {
    localStorage.clear();
    document.body.innerHTML = '';
    vi.resetModules();
    const { updateSettings, addShop } = await import('./store');
    updateSettings({ me: 'sebastian', server: '', code: '', role: 'write' });
    const { Shop } = await import('./ui/Shop');
    const root = document.createElement('div');
    document.body.appendChild(root);
    render(h(Shop, { focusSignal: 0 }), root);
    await tick(60);
    const f = document.querySelector('.shop-add') as HTMLFormElement;
    setInput(f.querySelector('input') as HTMLInputElement, '2 Milch, Klopapier, 1 kg Bananen');
    await tick();
    f.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await tick(40);
    const ls = () => JSON.parse(localStorage.getItem('fp.items') ?? '[]') as { kind: string; title?: string; qty?: string; shopCat?: string; deleted?: boolean; done?: boolean }[];
    expect(ls().find((i) => i.title === 'Milch')?.qty).toBe('2×');
    expect([...document.querySelectorAll('.shop-cat')].map((c) => c.textContent)).toEqual(['Obst & Gemüse', 'Kühlregal', 'Drogerie']);
    expect(document.querySelector('.shop-group .qty')?.textContent).toBe('1 kg');
    // gleiche Ware mit neuer Menge → Menge aktualisiert statt Duplikat
    expect(addShop('Milch 3x')).toBe(true);
    expect(ls().filter((i) => i.kind === 'shop' && i.title === 'Milch').map((i) => i.qty)).toEqual(['3×']);
    await tick(30);
    // Sortierung umschalten
    click([...document.querySelectorAll('.shop-sort .chip')].find((c) => c.textContent === 'Neueste zuerst')!);
    await tick(30);
    expect(document.querySelectorAll('.shop-cat').length).toBe(0);
    click([...document.querySelectorAll('.shop-sort .chip')].find((c) => c.textContent === 'Nach Gängen')!);
    await tick(30);
    // Gang beim Bearbeiten ändern → bleibt für künftige Einträge gemerkt
    const row = [...document.querySelectorAll('.shop-row')].find((r) => r.textContent?.includes('Klopapier'))!;
    click(row.querySelector('.x-btn[aria-label="Text ändern"]')!);
    await tick(40);
    const sel = document.querySelector('.inline-edit select') as HTMLSelectElement;
    sel.value = 'haushalt';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    await tick(30);
    expect(ls().find((i) => i.title === 'Klopapier')?.shopCat).toBe('haushalt');
    expect(document.querySelector('.inline-edit'), 'Gang-Auswahl darf das Bearbeiten nicht schließen').toBeTruthy();
  });

  it('Termin: mehrere Zuständige, Kopie für den Partner mit Übernahme-Anfrage', async () => {
    localStorage.clear();
    document.body.innerHTML = '';
    vi.resetModules();
    const { updateSettings, saveItem } = await import('./store');
    updateSettings({ me: 'sebastian', server: '', code: '', role: 'write' });
    const ev = saveItem({ id: 'ev1', kind: 'event', sub: 'schule', title: 'Elternabend', start: today(), end: today(), persons: ['ida'], owner: null } as never);
    const { EditSheet } = await import('./ui/EditSheet');
    const root = document.createElement('div');
    document.body.appendChild(root);
    let copied: Record<string, unknown> | null = null;
    render(h(EditSheet, { initial: { ...ev, sub: 'arzt' }, onClose: () => {}, onCopy: (c) => { copied = c as never; } }), root);
    await tick(60);
    const sheet = root.querySelector('.sheet')!;
    const chip = (t: string) => [...sheet.querySelectorAll('.chip')].filter((c) => c.textContent?.trim() === t).pop()! as HTMLElement; // letzte Gruppe = „Wer kümmert sich?“
    click(chip('Sebastian'));
    await tick();
    click(chip('Betty'));
    await tick();
    expect(chip('Sebastian').className).toContain('on');
    expect(chip('Betty').className).toContain('on');
    expect(chip('noch offen').className).not.toContain('on');
    click([...sheet.querySelectorAll('button')].find((b) => b.textContent === 'Speichern')!);
    await tick(40);
    const saved = (JSON.parse(localStorage.getItem('fp.items') ?? '[]') as { id: string; owner?: string; owners?: string[] }[]).find((i) => i.id === 'ev1')!;
    expect(saved.owners).toEqual(['sebastian', 'betty']);
    expect(saved.owner).toBe('sebastian'); // ältere App-Versionen sehen den ersten

    // Kopie für Betty: neue Id, Anfrage offen, niemand zuständig
    render(null, root);
    render(h(EditSheet, { initial: { ...ev, ...saved } as never, onClose: () => {}, onCopy: (c) => { copied = c as never; } }), root);
    await tick(60);
    click([...root.querySelectorAll('button')].find((b) => b.textContent?.includes('Kopie für Betty'))!);
    await tick(30);
    expect(copied).toBeTruthy();
    const c = copied as unknown as { id?: string; title?: string; owner?: string | null; owners?: string[]; ask?: { from: string; to: string; state: string } };
    expect(c.id).toBeUndefined();
    expect(c.title).toBe('Elternabend');
    expect(c.owner).toBeNull();
    expect(c.owners).toBeUndefined();
    expect(c.ask).toMatchObject({ from: 'sebastian', to: 'betty', state: 'open' });
    // Kopie öffnet sich als neuer Eintrag: Anfrage wird erst mit „Speichern“ gesendet
    render(null, root);
    render(h(EditSheet, { initial: c as never, onClose: () => {} }), root);
    await tick(60);
    expect(root.textContent).toContain('wird mit „Speichern“ gesendet');
  });

  it('Mahlzeit: Zutaten hinterlegen und auf die Einkaufsliste setzen (gemerkt fürs nächste Mal)', async () => {
    localStorage.clear();
    document.body.innerHTML = '';
    vi.resetModules();
    const { updateSettings, addMeal, saveItem } = await import('./store');
    updateSettings({ me: 'sebastian', server: '', code: '', role: 'write' });
    saveItem({ id: 'm0', kind: 'meal', title: 'Spaghetti Bolognese', start: '2026-01-05', end: '2026-01-05', done: true, persons: [], ingredients: ['500 g Spaghetti', 'Hackfleisch', '2 Dosen Tomaten'] } as never);
    addMeal(today(), 'Spaghetti Bolognese');
    const { Meals } = await import('./ui/Meals');
    const root = document.createElement('div');
    document.body.appendChild(root);
    render(h(Meals, {}), root);
    await tick(60);
    // Übersicht: Einkaufswagen am Tag (Zutaten vom letzten Mal) und „Zutaten einkaufen“
    const btn = [...root.querySelectorAll('button')].find((b) => b.textContent?.includes('Zutaten einkaufen'))!;
    expect(btn.textContent).toContain('(3)');
    click(btn);
    await tick(40);
    const shop = (JSON.parse(localStorage.getItem('fp.items') ?? '[]') as { kind: string; title?: string; qty?: string; deleted?: boolean }[]).filter((i) => i.kind === 'shop' && !i.deleted);
    expect(shop.map((i) => `${i.qty ?? ''} ${i.title}`.trim()).sort()).toEqual(['2 Dosen Tomaten', '500 g Spaghetti', 'Hackfleisch']);
    expect(root.textContent).toContain('3 Zutaten auf „Allgemeines“');
    click(btn); // zweites Mal: alles schon drauf
    await tick(40);
    expect(root.textContent).toContain('3 standen schon drauf');
  });

  it('Termineinladung: E-Mail-Feld im Termin-Sheet → POST /api/invite beim Speichern (und ohne Adresse kein Versand)', async () => {
    localStorage.clear();
    document.body.innerHTML = '';
    vi.resetModules(); // frischer Store
    const { updateSettings } = await import('./store');
    updateSettings({ me: 'sebastian', server: 'https://x.test', code: 'geheim', role: 'write' });
    const calls: { url: string; body: string }[] = [];
    vi.stubGlobal('fetch', async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), body: String(init?.body ?? '') });
      return new Response(JSON.stringify({ ok: true, messageId: 'm1' }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    try {
      const { EditSheet } = await import('./ui/EditSheet');
      const root = document.createElement('div');
      document.body.appendChild(root);
      render(h(EditSheet, { initial: { kind: 'event' }, onClose: () => {} }), root);
      await tick(60);
      const sheet = root.querySelector('.sheet')!;
      setInput(sheet.querySelector('input[type="text"]') as HTMLInputElement, 'Kinderarzt U8');
      const email = sheet.querySelector('input[type="email"]') as HTMLInputElement;
      expect(email, 'E-Mail-Feld für die Einladung fehlt').toBeTruthy();
      setInput(email, 'oma@example.de');
      await tick(30);
      expect(sheet.textContent).toContain('an oma@example.de gesendet');
      // ungültige Adresse → roter Hinweis, kein Versand
      setInput(email, 'kaputt');
      await tick(30);
      expect(sheet.querySelector('.hint.neg')?.textContent).toContain('Keine gültige E-Mail-Adresse');
      setInput(email, 'oma@example.de');
      const day15 = [...sheet.querySelectorAll('.rpick-grid button')].find((b) => b.textContent?.trim().startsWith('15'))!;
      click(day15);
      await tick(30);
      const saveBtn = [...sheet.querySelectorAll('button')].find((b) => b.textContent === 'Speichern') as HTMLButtonElement;
      expect(saveBtn.disabled).toBe(false);
      click(saveBtn);
      await tick(80);
      const inv = calls.find((c) => c.url.endsWith('/api/invite'));
      expect(inv, 'kein Aufruf von /api/invite').toBeTruthy();
      expect(inv!.url).toBe('https://x.test/api/invite');
      const payload = JSON.parse(inv!.body);
      expect(payload.to).toBe('oma@example.de');
      expect(payload.sender).toBe('Sebastian');
      expect(payload.item.title).toBe('Kinderarzt U8');
      expect(payload.item.start).toMatch(/^\d{4}-\d{2}-15$/);
      // Eintrag wurde trotzdem gespeichert
      const items = JSON.parse(localStorage.getItem('fp.items') ?? '[]') as { title?: string }[];
      expect(items.some((i) => i.title === 'Kinderarzt U8')).toBe(true);

      // ohne E-Mail-Adresse wird keine Einladung gesendet
      render(null, root); // erstes Sheet unmounten -> Entwurf (fp.ui.edit*) wird geleert
      await tick(30);
      calls.length = 0;
      const root2 = document.createElement('div');
      document.body.appendChild(root2);
      render(h(EditSheet, { initial: { kind: 'event' }, onClose: () => {} }), root2);
      await tick(60);
      const sheet2 = root2.querySelector('.sheet')!;
      setInput(sheet2.querySelector('input[type="text"]') as HTMLInputElement, 'Elternabend');
      const day16 = [...sheet2.querySelectorAll('.rpick-grid button')].find((b) => b.textContent?.trim().startsWith('16'))!;
      click(day16);
      await tick(30);
      click([...sheet2.querySelectorAll('button')].find((b) => b.textContent === 'Speichern') as HTMLButtonElement);
      await tick(80);
      expect(calls.filter((c) => c.url.endsWith('/api/invite'))).toHaveLength(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('Notizen: Kategorie anlegen, Idee notieren, verschieben und abhaken', async () => {
    localStorage.clear();
    document.body.innerHTML = '';
    vi.resetModules();
    const { App } = await import('./App');
    const { updateSettings } = await import('./store');
    updateSettings({ me: 'sebastian', server: '', code: '', role: 'write' });
    const root = document.createElement('div');
    document.body.appendChild(root);
    render(h(App, {}), root);
    await tick(60);
    const submitForm = (f: Element) => void f.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    const tabs = () => [...document.querySelectorAll('.shop-tabs [role="tab"]')] as HTMLElement[];

    click(tabBtn('Mehr'));
    await tick(50);
    click([...document.querySelectorAll('.more-row')].find((b) => b.textContent?.includes('Notizen'))!);
    await tick(50);
    const add = document.querySelector('.shop-add') as HTMLFormElement;
    setInput(add.querySelector('input') as HTMLInputElement, 'Buch für Oma, gebunden');
    await tick();
    submitForm(add);
    await tick();
    expect(document.querySelectorAll('.shop-row').length).toBe(1); // Komma trennt nicht

    click(document.querySelector('[aria-label="Neue Kategorie anlegen"]')!);
    await tick();
    const lf = document.querySelector('.list-form') as HTMLFormElement;
    setInput(lf.querySelector('input') as HTMLInputElement, 'Geschenke');
    await tick();
    submitForm(lf);
    await tick();
    click(tabs()[0]);
    await tick();
    click(document.querySelector('[aria-label="in andere Kategorie verschieben"]')!);
    await tick();
    click(tabs()[1]);
    await tick();
    expect(tabs().map((t) => t.textContent?.trim())).toEqual(['Allgemeines', 'Geschenke (1)']);

    click(document.querySelector('.shop-row .check-btn')!);
    await tick();
    expect(document.querySelectorAll('.shop-row').length).toBe(0);
    expect(document.querySelector('.done-toggle')?.textContent).toContain('Erledigt (1)');
  });

  it('Notizen „nur für mich“: nur auf dem Handy der anlegenden Person sichtbar', async () => {
    localStorage.clear();
    document.body.innerHTML = '';
    vi.resetModules();
    const { App } = await import('./App');
    const { updateSettings } = await import('./store');
    updateSettings({ me: 'sebastian', server: '', code: '', role: 'write' });
    const root = document.createElement('div');
    document.body.appendChild(root);
    render(h(App, {}), root);
    await tick(60);
    const tabs = () => [...document.querySelectorAll('.shop-tabs [role="tab"]')].map((t) => t.textContent?.trim());

    click(tabBtn('Mehr'));
    await tick(50);
    click([...document.querySelectorAll('.more-row')].find((b) => b.textContent?.includes('Notizen'))!);
    await tick(50);
    click(document.querySelector('[aria-label="Neue Kategorie anlegen"]')!);
    await tick();
    const lf = document.querySelector('.list-form') as HTMLFormElement;
    setInput(lf.querySelector('input[type="text"]') as HTMLInputElement, 'Für Betty');
    click(lf.querySelector('input[type="checkbox"]')!);
    await tick();
    lf.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await tick();
    expect(tabs()).toEqual(['Allgemeines', 'Für Betty']);

    updateSettings({ me: 'betty' });
    await tick();
    expect(tabs()).toEqual(['Allgemeines']);
  });
});
