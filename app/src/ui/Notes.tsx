import { useState } from 'preact/hooks';
import { useUiState } from '../resume';
import { noteLists } from '../core/notes';
import { PERSONS, type Item } from '../core/types';
import { haptic } from '../haptics';
import { addNote, batch, createNoteList, deleteItem, deleteList, moveNote, saveItem, useStore } from '../store';
import { EditableText } from './common';
import { Ic } from './icons';

const rel = (a: Item, b: Item) => (b.ts ?? 0) - (a.ts ?? 0);

/** Notizen: lose Ideen ohne Termin, sortiert in Kategorien über Registerkarten (wie die Einkaufslisten). */
export function Notes() {
  const { items, settings, readOnly } = useStore();
  const [text, setText] = useUiState('notes.text', ''); // übersteht App-Wechsel
  const [listId, setListId] = useUiState('notes.list', ''); // '' = „Allgemeines“
  const [showDone, setShowDone] = useState(false);
  const [moveId, setMoveId] = useState<string | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null); // null = zu, '' = neu anlegen, sonst Id der Kategorie
  const [name, setName] = useState('');
  const [onlyMe, setOnlyMe] = useState(false);

  // Geschenkideen u. Ä. sind nichts für den Lese-Zugang (z. B. Kinder)
  if (readOnly) return <div class="page narrow"><section class="card"><div class="empty muted">Notizen sind nur für Eltern sichtbar.</div></section></div>;

  const lists = noteLists(items, settings.me);
  const activeId = lists.some((l) => l.id === listId) ? listId : '';
  const activeList = lists.find((l) => l.id === activeId);
  const pid = activeId || undefined;
  const notes = items.filter((i) => i.kind === 'check' && !i.deleted);
  const inActive = notes.filter((i) => i.parent === pid);
  const open = inActive.filter((i) => !i.done).sort(rel);
  const done = inActive.filter((i) => i.done).sort((a, b) => b.updated - a.updated);
  const openCountOf = (p: string | undefined) => notes.filter((i) => !i.done && i.parent === p).length;
  const label = (title: string, p: string | undefined) => `${title}${openCountOf(p) > 0 ? ` (${openCountOf(p)})` : ''}`;

  const pick = (target: string) => {
    if (!moveId) return setListId(target);
    haptic();
    moveNote(moveId, target || undefined);
    setMoveId(null);
    setListId(target);
  };
  const submit = (e: Event) => {
    e.preventDefault();
    if (!text.trim()) return;
    addNote(text, pid);
    haptic();
    setText('');
  };
  const saveList = (e: Event) => {
    e.preventDefault();
    const t = name.trim();
    if (!t) return;
    if (editing && activeList) saveItem({ ...activeList, title: t, onlyFor: onlyMe ? settings.me : undefined });
    else setListId(createNoteList(t, onlyMe));
    setName('');
    setEditing(null);
  };
  const toggle = (n: Item) => {
    haptic(n.done ? 'light' : 'success');
    saveItem({ ...n, done: !n.done });
  };

  // als Funktion statt Komponente, damit der Sync das Eingabefeld beim Ändern nicht neu aufbaut
  const row = (n: Item) => (
    <div key={n.id} class={`shop-row ${n.done ? 'done' : ''} ${moveId === n.id ? 'on' : ''}`}>
      <button class="check-btn" onClick={() => toggle(n)} aria-label={n.done ? 'wieder offen' : 'abhaken'}>{n.done && <Ic n="check" size={16} sw={3} />}</button>
      <EditableText
        text={n.title ?? ''}
        editing={editId === n.id}
        setEditing={(on) => setEditId(on ? n.id : null)}
        onTap={() => setEditId(n.id)}
        onSave={(t) => saveItem({ ...n, title: t })}
      />
      {editId !== n.id && (
        <>
          {n.by && n.by !== settings.me && <i class="dot" style={{ background: PERSONS[n.by].color }} title={`von ${PERSONS[n.by].name}`} />}
          {lists.length > 0 && <button class={`x-btn ${moveId === n.id ? 'on' : ''}`} onClick={() => { haptic(); setMoveId(moveId === n.id ? null : n.id); }} aria-label="in andere Kategorie verschieben" title="In andere Kategorie verschieben"><Ic n="move" size={16} /></button>}
          <button class="x-btn" onClick={() => deleteItem(n.id)} aria-label="entfernen"><Ic n="x" size={16} /></button>
        </>
      )}
    </div>
  );

  return (
    <div class="page">
      <div class="shop-tabs">
        <div class="chips scroll" role="tablist" aria-label="Notiz-Kategorien">
          <button class={`chip ${activeId === '' ? 'on' : ''}`} role="tab" aria-selected={activeId === ''} onClick={() => pick('')}>{label('Allgemeines', undefined)}</button>
          {lists.map((l) => (
            <button key={l.id} class={`chip ${activeId === l.id ? 'on' : ''}`} role="tab" aria-selected={activeId === l.id} onClick={() => pick(l.id)}>{l.onlyFor && <Ic n="lock" size={12} />} {label(l.title ?? '', l.id)}</button>
          ))}
          <button class="chip" onClick={() => { setEditing(''); setName(''); setOnlyMe(false); }} aria-label="Neue Kategorie anlegen" title="Neue Kategorie anlegen"><Ic n="plus" size={14} /></button>
        </div>
        {activeList && (
          <button class="icon-btn" onClick={() => { setEditing(activeId); setName(activeList.title ?? ''); setOnlyMe(!!activeList.onlyFor); }} aria-label="Kategorie bearbeiten" title="Kategorie umbenennen oder löschen"><Ic n="edit" size={16} /></button>
        )}
      </div>

      {moveId && (
        <div class="quick">
          <Ic n="move" size={16} /> Verschieben: Kategorie oben antippen. <button class="link" onClick={() => setMoveId(null)}>Abbrechen</button>
        </div>
      )}

      {editing !== null && (
        <form class="card list-form" onSubmit={saveList}>
          <label>{editing ? 'Kategorie umbenennen' : 'Neue Kategorie'}</label>
          <input type="text" autoFocus placeholder="z. B. Geschenke" value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} enterkeyhint="done" autocomplete="off" />
          <label class="check"><input type="checkbox" checked={onlyMe} onChange={(e) => setOnlyMe((e.target as HTMLInputElement).checked)} /> Nur für mich</label>
          {onlyMe && <div class="muted small">Auf anderen Handys ausgeblendet. Kein Passwortschutz: Die Daten werden trotzdem abgeglichen.</div>}
          <div class="actions">
            <button type="button" class="btn" onClick={() => setEditing(null)}>Abbrechen</button>
            {editing && (
              <button type="button" class="btn danger" onClick={() => { deleteList(editing); setListId(''); setEditing(null); }}>
                <Ic n="trash" size={15} /> Löschen
              </button>
            )}
            <span class="grow" />
            <button class="btn primary" type="submit" disabled={!name.trim()}>{editing ? 'Speichern' : 'Anlegen'}</button>
          </div>
        </form>
      )}

      <form class="shop-add" onSubmit={submit}>
        <input type="text" placeholder="Idee oder Notiz hinzufügen …" value={text} onInput={(e) => setText((e.target as HTMLInputElement).value)} enterkeyhint="done" autocomplete="off" />
        <button class="btn primary" type="submit" disabled={!text.trim()} aria-label="hinzufügen"><Ic n="plus" size={22} /></button>
      </form>

      <section class="card shop-list">
        {open.length === 0 && <div class="empty"><Ic n="note" size={26} /><br />Noch keine Notizen.<br /><span class="muted">Ideen ohne Termin sammeln, z. B. Geschenke.</span></div>}
        {open.map(row)}
      </section>

      {done.length > 0 && (
        <>
          <button class="link done-toggle" onClick={() => setShowDone(!showDone)}><Ic n={showDone ? 'down' : 'right'} size={15} /> Erledigt ({done.length})</button>
          {showDone && (
            <section class="card shop-list">
              {done.map(row)}
              <div class="actions"><button class="btn danger" onClick={() => batch(() => done.forEach((n) => deleteItem(n.id)))}>Erledigte entfernen</button></div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
