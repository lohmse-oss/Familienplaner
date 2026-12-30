import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Coverage, ParentStatus } from '../core/calendar';
import { fmt, maskDateDigits, parseUserDate } from '../core/dates';
import { ALL, ownersOf, PERSONS, type Item, type PersonId } from '../core/types';
import { haptic } from '../haptics';
import { toggleTask, updateSettings, useStore } from '../store';
import { Ic } from './icons';

export const STATUS_LABEL: Record<ParentStatus, string> = {
  free: 'frei',
  office: 'Büro',
  homeoffice: 'Homeoffice',
  vacation: 'Urlaub',
  trip: 'Dienstreise',
};
export const COVERAGE_LABEL: Record<Coverage, string> = {
  none: '',
  ok: 'Betreuung gesichert',
  maybe: 'Betreuung nur per Homeoffice',
  gap: 'Betreuung ungeklärt',
};

export const Dot = ({ p }: { p: PersonId }) => <span class="dot" style={{ background: PERSONS[p].color }} title={PERSONS[p].name} />;

/** Runder Haken für Aufgaben – überall wo Aufgaben angezeigt werden (Abhaken ohne Öffnen des Eintrags). */
export function TaskCheck({ t }: { t: Item }) {
  const { readOnly } = useStore();
  if (readOnly || t.kind !== 'task') return null;
  return (
    <button
      class="check-btn"
      onClick={(e) => {
        e.stopPropagation();
        haptic(t.done ? 'light' : 'success');
        toggleTask(t);
      }}
      aria-label={t.done ? 'wieder offen' : 'als erledigt markieren'}
    >
      {t.done && <Ic n="check" size={16} sw={3} />}
    </button>
  );
}

export const PersonTag = ({ p }: { p: PersonId }) => (
  <span class="ptag" style={{ background: PERSONS[p].soft, color: PERSONS[p].color }}>
    {PERSONS[p].name}
  </span>
);
/** Alle Zuständigen als Namens-Etiketten (ein oder mehrere). */
export const OwnerTags = ({ it }: { it: Pick<Item, 'owner' | 'owners'> }) => <>{ownersOf(it).map((p) => <PersonTag key={p} p={p} />)}</>;

export function Pill({ coverage }: { coverage: Coverage }) {
  if (coverage === 'none') return null;
  return <span class={`pill pill-${coverage}`}>{COVERAGE_LABEL[coverage]}</span>;
}

export function Chips<T extends string>(props: {
  options: { value: T; label: ComponentChildren; color?: string; title?: string }[];
  value: T[];
  onChange: (v: T[]) => void;
  multi?: boolean;
}) {
  return (
    <div class="chips">
      {props.options.map((o) => {
        const on = props.value.includes(o.value);
        return (
          <button
            type="button"
            class={`chip ${on ? 'on' : ''}`}
            title={o.title}
            style={on && o.color ? { background: o.color, borderColor: o.color, color: '#fff' } : undefined}
            onClick={() =>
              props.onChange(props.multi ? (on ? props.value.filter((v) => v !== o.value) : [...props.value, o.value]) : [o.value])
            }
          >
            {o.label}
            {o.title && on ? ` ${o.title}` : ''}
          </button>
        );
      })}
    </div>
  );
}

/** Personenfilter für Woche, Jahr und Aufgaben (gilt app-weit, bleibt gespeichert). */
/** Personenfilter mit Mehrfachauswahl: mehrere Familienmitglieder gleichzeitig wählbar, „Alle“ setzt zurück. */
export function PersonFilterBar() {
  const { settings } = useStore();
  const f = settings.filter;
  const sel = f === 'all' ? ALL : f;
  const toggle = (p: PersonId) => {
    const next = sel.includes(p) ? sel.filter((x) => x !== p) : [...sel, p];
    updateSettings({ filter: next.length === 0 || next.length === ALL.length ? 'all' : next });
  };
  return (
    <div class="pfilter" role="group" aria-label="Personenfilter">
      <button class={`pf ${f === 'all' ? 'on' : ''}`} style={f === 'all' ? { background: 'var(--accent)', borderColor: 'var(--accent)', color: '#fff' } : undefined} onClick={() => updateSettings({ filter: 'all' })}>
        Alle
      </button>
      {ALL.map((p) => {
        const on = sel.includes(p);
        return (
          <button key={p} class={`pf ${on ? 'on' : ''}`} style={on ? { background: PERSONS[p].color, borderColor: PERSONS[p].color, color: '#fff' } : undefined} onClick={() => toggle(p)}>
            {!on && <span class="dot" style={{ background: PERSONS[p].color }} />}
            {PERSONS[p].name}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Datumsauswahl: optional Kalender-Picker (picker, Default an) PLUS Texteingabe. Laufende Ziffern
 * werden automatisch als TT.MM.JJJJ segmentiert ("23112026" → "23.11.2026"); ISO (JJJJ-MM-TT) bleibt möglich.
 * Erst ab 8 Ziffern (oder Buchstaben) wird eine ungültige Eingabe rot markiert.
 */
export function DateInput({ value, onChange, min, ariaLabel, picker = true }: { value: string; onChange: (v: string) => void; min?: string; ariaLabel?: string; picker?: boolean }) {
  const [text, setText] = useState(value ? fmt(value) : '');
  const [err, setErr] = useState(false);
  const lastValue = useRef(value);
  useEffect(() => {
    if (value === lastValue.current) return;
    lastValue.current = value;
    setText(value ? fmt(value) : '');
    setErr(false);
  }, [value]);
  return (
    <span class="date-input">
      {picker && <input type="date" value={value} min={min} aria-label={ariaLabel} onInput={(e) => { const v = (e.target as HTMLInputElement).value; if (v) onChange(v); }} />}
      <input
        type="text"
        inputMode="numeric"
        placeholder="TT.MM.JJJJ"
        aria-label={ariaLabel ? `${ariaLabel} (als Text)` : 'Datum als Text'}
        value={text}
        onInput={(e) => {
          const raw = (e.target as HTMLInputElement).value;
          const masked = raw.includes('-') ? raw : maskDateDigits(raw); // Ziffern/Punkte → TT.MM.JJJJ; ISO mit '-' unverändert
          setText(masked);
          const v = parseUserDate(masked);
          if (v) {
            onChange(v);
            setErr(false);
          } else setErr(!!masked.trim() && (masked.replace(/\D/g, '').length >= 8 || /[a-zA-Z]/.test(masked)));
        }}
      />
      {err && <small class="neg">Format: TT.MM.JJJJ oder JJJJ-MM-TT</small>}
    </span>
  );
}

/** Offene Fenster, damit die Android-Zurück-Taste das oberste schließt. */
export const sheetStack: (() => void)[] = [];

/**
 * Bottom-Sheet: Griff, Wischen nach unten schließt, weiches Ein-/Ausblenden.
 * Gezogen wird am Kopfbereich (Griff + Titel), damit der Inhalt normal scrollbar bleibt.
 */
export function Sheet(props: { title: string; onClose: () => void; children: ComponentChildren; tall?: boolean; footer?: ComponentChildren }) {
  const [dy, setDy] = useState(0);
  const [drag, setDrag] = useState(false);
  const [closing, setClosing] = useState(false);
  const start = useRef<{ y: number; t: number } | null>(null);
  const onClose = useRef(props.onClose);
  onClose.current = props.onClose;
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const close = useRef(() => {
    if (closeTimer.current !== undefined) return; // schließt schon – ein zweiter Tipp darf kein späteres Fenster mitschließen
    setClosing(true);
    closeTimer.current = setTimeout(() => {
      onClose.current();
      // Bleibt das Fenster danach doch stehen (Aufrufer hängt es nicht aus), muss es sichtbar und bedienbar
      // bleiben – sonst läge ein unsichtbarer Schleier über der ganzen App.
      closeTimer.current = setTimeout(() => {
        closeTimer.current = undefined;
        setClosing(false);
        setDy(0);
      }, 250);
    }, 170);
  }).current;

  useEffect(() => {
    sheetStack.push(close);
    return () => {
      clearTimeout(closeTimer.current);
      const i = sheetStack.indexOf(close);
      if (i >= 0) sheetStack.splice(i, 1);
    };
  }, []);

  const down = (e: PointerEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    start.current = { y: e.clientY, t: Date.now() };
    setDrag(true);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    if (start.current) setDy(Math.max(0, e.clientY - start.current.y));
  };
  const up = (e: PointerEvent) => {
    if (!start.current) return;
    const d = Math.max(0, e.clientY - start.current.y);
    const v = d / (Date.now() - start.current.t + 1);
    start.current = null;
    setDrag(false);
    if (d > 110 || (d > 40 && v > 0.5)) close();
    else setDy(0);
  };

  return (
    <div class="backdrop" style={{ opacity: closing ? 0 : 1 - Math.min(dy / 500, 0.5), transition: drag ? 'none' : 'opacity .17s' }} onClick={close}>
      <div
        class={`sheet ${props.tall ? 'tall' : ''}`}
        style={{ transform: closing ? 'translateY(105%)' : `translateY(${dy}px)`, transition: drag ? 'none' : 'transform .17s ease-out' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div class="sheet-grab" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          <i class="grip" />
          <div class="sheet-head">
            <h2>{props.title}</h2>
            <button class="icon-btn" onClick={close} aria-label="Schließen"><Ic n="x" /></button>
          </div>
        </div>
        <div class="sheet-body">{props.children}</div>
        {props.footer && <div class="sheet-foot">{props.footer}</div>}
      </div>
    </div>
  );
}

/**
 * Text eines Listeneintrags (Einkauf, Checkliste) – antippen = onTap (z. B. abhaken), lange drücken oder der
 * Stift-Knopf (edit = true von außen) = Text direkt in der Zeile ändern. Enter/Fokusverlust speichert, Esc bricht ab.
 */
export function EditableText({ text, display, extra, onTap, onSave, disabled, editing, setEditing }: {
  text: string;
  display?: ComponentChildren; // Darstellung außerhalb des Bearbeitens (Standard: text)
  extra?: ComponentChildren; // zusätzliche Felder beim Bearbeiten (z. B. Gang-Auswahl) – Fokuswechsel dorthin schließt nicht
  onTap?: () => void;
  onSave: (t: string) => void;
  disabled?: boolean;
  editing: boolean;
  setEditing: (on: boolean) => void;
}) {
  const [val, setVal] = useState(text);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const long = useRef(false);
  const at = useRef({ x: 0, y: 0 });
  const input = useRef<HTMLInputElement>(null);
  const closed = useRef(false); // Enter + Fokusverlust nicht doppelt speichern
  useEffect(() => {
    if (!editing) return;
    closed.current = false;
    setVal(text);
    setTimeout(() => {
      input.current?.focus();
      input.current?.select();
    }, 30);
  }, [editing]);
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  const commit = () => {
    if (closed.current) return;
    closed.current = true;
    const t = (input.current?.value ?? val).trim(); // direkt aus dem Feld: auch wenn der letzte Tastendruck noch nicht gerendert ist
    if (t && t !== text) onSave(t);
    setEditing(false);
  };
  if (editing)
    return (
      <form
        class="grow inline-edit"
        onSubmit={(e) => { e.preventDefault(); commit(); }}
        onFocusOut={(e) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) commit(); }}
      >
        <input
          type="text"
          value={val}
          ref={input}
          onInput={(e) => setVal((e.target as HTMLInputElement).value)}
          onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); closed.current = true; setEditing(false); } }}
          enterkeyhint="done"
          autocomplete="off"
          aria-label="Text ändern"
        />
        {extra}
      </form>
    );
  return (
    <span
      class="grow"
      onPointerDown={(e) => {
        if (disabled) return;
        long.current = false;
        at.current = { x: e.clientX, y: e.clientY };
        stop();
        timer.current = setTimeout(() => {
          long.current = true;
          haptic();
          setEditing(true);
        }, 480);
      }}
      onPointerMove={(e) => { if (Math.abs(e.clientX - at.current.x) + Math.abs(e.clientY - at.current.y) > 12) stop(); }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onPointerLeave={stop}
      onContextMenu={(e) => e.preventDefault()}
      onClick={() => {
        if (long.current) { long.current = false; return; } // langes Drücken ist kein Antippen
        onTap?.();
      }}
    >
      {display ?? text}
    </span>
  );
}
