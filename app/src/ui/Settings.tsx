import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { BUILD } from '../build';
import { fmt, today } from '../core/dates';
import { parseIcs } from '../core/ics';
import { LEAD_CHOICES, LEAD_LABEL, buildNotices, type DayFreq, type LeadChoice, type NoticeCat } from '../core/notify';
import { PERSONS, type PersonId } from '../core/types';
import { batch, newId, saveItem, sync, updateSettings, useStore, listFeeds, addFeed, toggleFeed, removeFeed, type Feed } from '../store';
import { Chips } from './common';
import { Ic, type IconName } from './icons';

/** Aufklappbare Gruppe – hält die Einstellungen übersichtlich. */
function Group({ id, icon, title, summary, open, children }: { id?: string; icon: IconName; title: string; summary?: string; open?: boolean; children: ComponentChildren }) {
  return (
    <details class="acc" open={open} id={id ? `set-${id}` : undefined}>
      <summary>
        <Ic n={icon} size={18} class="muted" />
        <span class="grow"><b>{title}</b>{summary && <small>{summary}</small>}</span>
        <Ic n="down" size={16} class="muted chev" />
      </summary>
      <div class="acc-body form">{children}</div>
    </details>
  );
}

const WHO: PersonId[] = ['sebastian', 'betty', 'ida'];

const DAY_FREQ_LABEL: Record<DayFreq, string> = { daily: 'T\u00e4glich', workdays: 'Nur Werktage', weekend: 'Nur Wochenende' };

/** Einstellungen (Zahnrad in der Kopfzeile). focus = Abschnitt, der aufgeklappt und angesprungen wird (z. B. „sync“). */
export function Settings({ focus }: { focus?: string }) {
  const { settings, sync: st, hd, cal, readOnly } = useStore();
  const isOpen = (id: string, dflt = false) => (focus ? focus === id : dflt);
  useEffect(() => {
    if (focus) setTimeout(() => document.getElementById(`set-${focus}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 80);
  }, []);
  const [server, setServer] = useState(settings.server);
  const [code, setCode] = useState(settings.code);
  const [icsText, setIcsText] = useState('');
  const [icsMsg, setIcsMsg] = useState('');
  const icsFile = useRef<HTMLInputElement>(null);
  const [feeds, setFeeds] = useState<Feed[]>([]);
  const [feedUrl, setFeedUrl] = useState('');
  const [feedName, setFeedName] = useState('');
  const [feedMsg, setFeedMsg] = useState('');
  useEffect(() => { if (!readOnly) listFeeds().then(setFeeds).catch(() => {}); }, [readOnly]);
  const doFeed = async (fn: () => Promise<Feed[]>, okMsg: string) => {
    try {
      setFeeds(await fn());
      setFeedMsg(okMsg);
      setFeedUrl('');
      setFeedName('');
      void sync();
    } catch (e) {
      setFeedMsg(e instanceof Error ? e.message : String(e));
    }
  };
  const upcoming = buildNotices(cal, new Date(), today(), settings.notifyCats, settings.noticePrefs);

  const importIcs = (text: string) => {
    const evs = parseIcs(text);
    if (!evs.length) {
      setIcsMsg('Keine Termine (VEVENT) gefunden.');
      return;
    }
    batch(() => {
      for (const ev of evs) saveItem({ id: newId(), kind: 'event', sub: 'sonstiges', persons: [], owner: null, ...ev });
    });
    setIcsText('');
    setIcsMsg(`${evs.length} Termin${evs.length === 1 ? '' : 'e'} importiert.`);
  };
  const partnerName = settings.me === 'betty' ? 'Sebastian' : settings.me === 'sebastian' ? 'Betty' : 'Sebastian und Betty';
  const cat = (c: NoticeCat, checked: boolean) => updateSettings({ notifyCats: { ...settings.notifyCats, [c]: checked } });
  const setLead = (c: NoticeCat, v: LeadChoice) => updateSettings({ noticePrefs: { ...settings.noticePrefs, lead: { ...settings.noticePrefs.lead, [c]: v } } });
  const leadSel = (c: NoticeCat) => (
    <div class="sub">
      <label>Melden:</label>
      <select value={settings.noticePrefs.lead[c]} onChange={(e) => setLead(c, (e.target as HTMLSelectElement).value as LeadChoice)}>
        {LEAD_CHOICES.map((l) => <option key={l} value={l}>{LEAD_LABEL[l]}</option>)}
      </select>
    </div>
  );

  const status = {
    off: 'nicht verbunden – Daten liegen nur auf diesem Handy',
    idle: st.last ? `verbunden · zuletzt ${new Date(st.last).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}` : 'verbunden',
    syncing: 'synchronisiere …',
    error: `Fehler: ${st.msg ?? 'unbekannt'} (Daten bleiben lokal gespeichert)`,
  }[st.status];

  return (
    <div class="page narrow">
      <Group icon="user" id="me" title="Ich & Zugriff" summary={`${PERSONS[settings.me].name} · ${readOnly ? 'nur Lesen' : 'Lesen & Bearbeiten'}`} open={isOpen('me', true)}>
        <label>Dieses Handy gehört</label>
        <Chips<PersonId>
          options={WHO.map((p) => ({ value: p, label: PERSONS[p].name, color: PERSONS[p].color }))}
          value={[settings.me]}
          onChange={(v) => updateSettings({ me: v[0], ...(PERSONS[v[0]].adult ? {} : { notifyPartner: false }) })}
        />
        <p class="hint">Damit sehen alle, wer etwas eingetragen hat. Die Kopfzeile trägt deine Farbe.</p>
        <p class="hint">Zugriff: <b>{readOnly ? 'nur Lesen' : 'Lesen und Bearbeiten'}</b> – bestimmt der Code unter „Synchronisierung“.</p>
      </Group>

      <Group id="sync" icon={st.status === 'error' ? 'warn' : 'refresh'} title="Synchronisierung" summary={status} open={isOpen('sync')}>
        <label>Server-Adresse</label>
        <input type="url" placeholder="https://familienplaner-sync.<konto>.workers.dev" value={server} onInput={(e) => setServer((e.target as HTMLInputElement).value)} autocapitalize="off" />
        <label>Code (Familiencode oder Lese-Code)</label>
        <input type="password" value={code} onInput={(e) => setCode((e.target as HTMLInputElement).value)} autocomplete="off" />
        <div class="actions">
          <button class="btn primary" onClick={() => { updateSettings({ server: server.trim(), code: code.trim() }); }}>Speichern &amp; verbinden</button>
          <button class="btn" disabled={!settings.server || !settings.code} onClick={() => void sync()}>Jetzt abgleichen</button>
        </div>
        <p class={`hint ${st.status === 'error' ? 'neg' : ''}`}>{status}</p>
      </Group>

      <Group icon="bell" id="notify" title="Hinweise" summary={settings.notify || settings.notifyPartner ? 'an' : 'aus'}>
        <label class="check"><input type="checkbox" checked={settings.notifyPartner} onChange={(e) => updateSettings({ notifyPartner: (e.target as HTMLInputElement).checked })} /> Hinweis, wenn {partnerName} etwas einträgt oder ändert</label>
        <p class="hint">Bei geöffneter App sofort, sonst über den Hintergrund-Abgleich nach etwa 15 Minuten. Einkaufsliste und Einstellungen lösen keinen Hinweis aus.</p>
        <label class="check"><input type="checkbox" checked={settings.notify} onChange={(e) => updateSettings({ notify: (e.target as HTMLInputElement).checked })} /> <b>Erinnerungen, Vorschauen &amp; Warnungen</b> (lokal auf dem Handy, auch offline)</label>
        {settings.notify && (
          <>
            <label class="check small"><input type="checkbox" checked={settings.notifyCats.day} onChange={(e) => cat('day', (e.target as HTMLInputElement).checked)} /> Tagesvorschau um 07:00</label>
            <div class="sub">
              <Chips<DayFreq>
                options={(Object.keys(DAY_FREQ_LABEL) as DayFreq[]).map((f) => ({ value: f, label: DAY_FREQ_LABEL[f] }))}
                value={[settings.noticePrefs.dayFreq]}
                onChange={(v) => updateSettings({ noticePrefs: { ...settings.noticePrefs, dayFreq: v[0] } })}
              />
            </div>
            <label class="check small"><input type="checkbox" checked={settings.notifyCats.week} onChange={(e) => cat('week', (e.target as HTMLInputElement).checked)} /> Wochenvorschau (18:00)</label>
            {leadSel('week')}
            <label class="check small"><input type="checkbox" checked={settings.notifyCats.events} onChange={(e) => cat('events', (e.target as HTMLInputElement).checked)} /> Termine</label>
            {leadSel('events')}
            <label class="check small"><input type="checkbox" checked={settings.notifyCats.tasks} onChange={(e) => cat('tasks', (e.target as HTMLInputElement).checked)} /> Aufgaben &amp; Fristen am Fälligkeitstag (08:00)</label>
            {leadSel('tasks')}
            <div class="sub">
              <label class="check small"><input type="checkbox" checked={settings.noticePrefs.taskRepeat} onChange={(e) => updateSettings({ noticePrefs: { ...settings.noticePrefs, taskRepeat: (e.target as HTMLInputElement).checked } })} /> Überfällige täglich erneut melden, bis erledigt</label>
            </div>
            <label class="check small"><input type="checkbox" checked={settings.notifyCats.birthdays} onChange={(e) => cat('birthdays', (e.target as HTMLInputElement).checked)} /> Geburtstage</label>
            {leadSel('birthdays')}
            <label class="check small"><input type="checkbox" checked={settings.notifyCats.deadlines} onChange={(e) => cat('deadlines', (e.target as HTMLInputElement).checked)} /> Fristen wie Personalausweis (zusätzlich zum Vorlauf)</label>
            {leadSel('deadlines')}
            <label class="check small"><input type="checkbox" checked={settings.notifyCats.care} onChange={(e) => cat('care', (e.target as HTMLInputElement).checked)} /> Betreuungs-Warnungen bei ungeklärten Tagen</label>
            {leadSel('care')}
            <div class="sub"><p class="hint">Bei Vorlauf über 3 Tage zusätzlich erneut 3 Tage vorher.</p></div>
            <label class="check small"><input type="checkbox" checked={settings.notifyCats.vacation} onChange={(e) => cat('vacation', (e.target as HTMLInputElement).checked)} /> Urlaubskonto überzogen</label>
            {leadSel('vacation')}
          </>
        )}
        <p class="hint">{upcoming.length} Benachrichtigungen geplant (nächste 60 Tage). Tagesvorschau {DAY_FREQ_LABEL[settings.noticePrefs.dayFreq].toLowerCase()} 07:00 · Wochenvorschau {LEAD_LABEL[settings.noticePrefs.lead.week].toLowerCase()} 18:00 · Termine {LEAD_LABEL[settings.noticePrefs.lead.events].toLowerCase()} · Betreuung {LEAD_LABEL[settings.noticePrefs.lead.care].toLowerCase()}.</p>
      </Group>

      <Group icon="sun" title="Darstellung & Widget" summary={`${settings.theme === 'system' ? 'Wie das Handy' : settings.theme === 'dark' ? 'Dunkel' : 'Hell'} · Widget ${{ transparent: 'transparent', glass: 'Glas', dark: 'dunkel', light: 'hell' }[settings.widgetStyle]}`}>
        <label>Farbschema</label>
        <Chips<'system' | 'light' | 'dark'>
          options={[{ value: 'system', label: 'Wie das Handy' }, { value: 'light', label: <><Ic n="sun" size={15} /> Hell</> }, { value: 'dark', label: <><Ic n="moon" size={15} /> Dunkel</> }]}
          value={[settings.theme]}
          onChange={(v) => updateSettings({ theme: v[0] })}
        />
        <label>Widget „Heute“: Hintergrund</label>
        <Chips<'transparent' | 'glass' | 'dark' | 'light'>
          options={[{ value: 'transparent', label: 'Transparent' }, { value: 'glass', label: 'Glas' }, { value: 'dark', label: 'Dunkel' }, { value: 'light', label: 'Hell' }]}
          value={[settings.widgetStyle]}
          onChange={(v) => updateSettings({ widgetStyle: v[0] })}
        />
        <label>Schriftgröße: „Heute“ (Kreise, Nothing-Stil)</label>
        <Chips<string>
          options={['1', '1.25', '1.5', '1.75', '2'].map((s) => ({ value: s, label: `${Math.round(Number(s) * 100)} %` }))}
          value={[String(settings.widgetScale.nothing)]}
          onChange={(v) => updateSettings({ widgetScale: { ...settings.widgetScale, nothing: Number(v[0]) } })}
        />
        <label>Schriftgröße: „Heute (Standard)“ (Text-Kachel)</label>
        <Chips<string>
          options={['0.75', '1', '1.25', '1.5', '1.75', '2'].map((s) => ({ value: s, label: `${Math.round(Number(s) * 100)} %` }))}
          value={[String(settings.widgetScale.standard)]}
          onChange={(v) => updateSettings({ widgetScale: { ...settings.widgetScale, standard: Number(v[0]) } })}
        />
        <label>Zahlen in den Kreisen: „Heute“ (Nothing-Stil)</label>
        <Chips<string>
          options={['1', '1.25', '1.5', '1.75', '2', '2.5'].map((s) => ({ value: s, label: `${Math.round(Number(s) * 100)} %` }))}
          value={[String(settings.widgetScale.circle)]}
          onChange={(v) => updateSettings({ widgetScale: { ...settings.widgetScale, circle: Number(v[0]) } })}
        />
        <p class="hint">Zwei Widget-Designs: „Familienplaner Heute“ (Nothing-Stil: Kreise mit Zahlen) und „Familienplaner Heute (Standard)“ (Text-Kachel). Hinzufügen: Homescreen lange drücken → Widgets. Hintergrund und Schriftgröße gelten je Design separat.</p>
      </Group>

      <Group icon="year" title="Feiertage & Ferien" summary={`Sachsen · Stand ${fmt(hd.fetchedAt)}`}>
        <p class="hint">Sachsen / Chemnitz · Quelle: {hd.source} · Stand {fmt(hd.fetchedAt)}. Wird automatisch aktualisiert; abweichende Schließtage trägst du als „Betreuungsbedarf“ ein.</p>
      </Group>

      {!readOnly && (
        <Group icon="addcal" title="Kalender importieren (ICS)" summary="Schul-/Kita-Kalender als .ics">
          <textarea rows={4} placeholder="ICS-Inhalt hier einfügen …" value={icsText} onInput={(e) => setIcsText((e.target as HTMLTextAreaElement).value)} />
          <div class="actions">
            <button class="btn" onClick={() => icsFile.current?.click()}>Datei wählen …</button>
            <span class="grow" />
            <button class="btn primary" disabled={!icsText.trim()} onClick={() => importIcs(icsText)}>Importieren</button>
          </div>
          <input ref={icsFile} type="file" accept=".ics,text/calendar" style={{ display: 'none' }} onChange={async (e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) importIcs(await f.text()); }} />
          {icsMsg && <p class="hint">{icsMsg}</p>}
          <p class="hint">Termine aus der Datei landen als „Termin (Sonstiges)“ – Datum, Uhrzeit, Ort/Notiz werden übernommen.</p>

          <hr style={{ margin: '12px 0', border: 'none', borderTop: '1px solid var(--line)' }} />
          <label>ICS-Feed abonnieren (URL)</label>
          <input type="url" inputMode="url" placeholder="https://schule.de/kalender.ics" value={feedUrl} onInput={(e) => setFeedUrl((e.target as HTMLInputElement).value)} />
          <input type="text" placeholder="Name (z. B. „Schule Ida“)" value={feedName} onInput={(e) => setFeedName((e.target as HTMLInputElement).value)} />
          <div class="actions">
            <button class="btn primary" disabled={!feedUrl.trim()} onClick={() => void doFeed(() => addFeed(feedUrl.trim(), feedName.trim() || feedUrl.trim()), 'Feed hinzugefügt – wird beim nächsten Sync aktualisiert.')}>Feed hinzufügen</button>
          </div>
          {feedMsg && <p class="hint">{feedMsg}</p>}
          {feeds.length > 0 && (
            <div style={{ marginTop: 8 }}>
              {feeds.map((f) => (
                <div key={f.url} class="kv" style={{ alignItems: 'center' }}>
                  <span class="grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={f.url}>
                    <b>{f.name}</b> <small class="muted">{f.enabled ? 'aktiv' : 'pausiert'}</small>
                  </span>
                  <button class="btn" onClick={() => void doFeed(() => toggleFeed(f.url, f.name, f.enabled), f.enabled ? 'Feed pausiert.' : 'Feed aktiviert.')}>{f.enabled ? 'Pausieren' : 'Aktivieren'}</button>
                  <button class="btn danger" onClick={() => void doFeed(() => removeFeed(f.url), 'Feed entfernt.')}>Entfernen</button>
                </div>
              ))}
            </div>
          )}
          <p class="hint">Feeds werden serverseitig alle 6 Stunden abgerufen und erscheinen als „Event“ im Kalender. Änderungen im externen Kalender landen automatisch per Sync.</p>
        </Group>
      )}

      <Group id="about" icon="info" title="Über diese App" summary={`Version ${BUILD.version} · ${BUILD.number === 'lokal' ? 'lokal' : `Build #${BUILD.number}`}`} open={isOpen('about')}>
        <div class="kv"><span>Version</span><b>{BUILD.version}</b></div>
        <div class="kv"><span>Build</span><b>{BUILD.number === 'lokal' ? 'lokal' : `#${BUILD.number}`}</b></div>
        <div class="kv"><span>Stand (Commit)</span><b class="mono">{BUILD.commit}</b></div>
        <div class="kv"><span>Gebaut am</span><b>{new Date(BUILD.builtAt).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })}</b></div>
        <div class="kv"><span>Ferien & Feiertage</span><b>Stand {fmt(hd.fetchedAt)}</b></div>
        <p class="hint">Die Build-Nummer steht auch auf der Release-Seite bei GitHub („Aktuelle APK (Build …)“). So erkennst du, ob beide Handys dieselbe Version haben.</p>
      </Group>
    </div>
  );
}
