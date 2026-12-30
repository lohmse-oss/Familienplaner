import { Component, Fragment, type ComponentChildren } from 'preact';
import { logError } from '../errlog';
import { clearUi } from '../resume';

interface State {
  n: number; // Neuaufbau-Zähler (als key für die Kinder)
  err: Error | null;
  auto: boolean; // automatischer Neuaufbau steht an – solange nichts zeichnen
  lastAt: number;
}

/**
 * Fängt Ausnahmen beim Zeichnen der Oberfläche ab. Ohne das bleibt nach einem Darstellungsfehler eine leere oder
 * eingefrorene Seite stehen, bis man die App beendet.
 *
 * Erster Fehler: gesicherten UI-Zustand (Tab, offenes Fenster, Entwürfe) verwerfen und die Oberfläche einmal neu
 * aufbauen – das heilt den häufigsten Fall (ein wiederhergestelltes Fenster passt nicht mehr zu den Daten).
 * Kommt der Fehler kurz danach erneut, erscheint eine Hinweisseite mit „Neu laden“ statt einer toten App.
 * Die Daten (Einträge) werden dabei nie angefasst.
 */
export class ErrorBoundary extends Component<{ children: ComponentChildren }, State> {
  state: State = { n: 0, err: null, auto: false, lastAt: 0 };
  private timer: ReturnType<typeof setTimeout> | undefined;

  componentDidCatch(error: unknown) {
    const err = error instanceof Error ? error : new Error(String(error));
    logError('render', err);
    clearUi();
    const now = Date.now();
    const auto = now - this.state.lastAt > 10_000; // erster Fehler seit Längerem: selbst noch einmal versuchen
    this.setState({ err, auto, lastAt: now });
    // Der Neuaufbau muss ein eigener Durchlauf sein: Fehler, die noch während der Fehlerbehandlung beim Zeichnen
    // der Kinder entstehen, kann dieselbe Auffangstelle nicht noch einmal fangen.
    clearTimeout(this.timer);
    if (auto) this.timer = setTimeout(() => this.setState((s) => ({ err: null, auto: false, n: s.n + 1 })), 0);
  }

  componentWillUnmount() {
    clearTimeout(this.timer);
  }

  render() {
    const { err, n, auto } = this.state;
    if (!err) return <Fragment key={n}>{this.props.children}</Fragment>;
    if (auto) return null;
    return (
      <div class="crash" role="alert">
        <h1>Da ist etwas schiefgelaufen</h1>
        <p>Die Ansicht konnte nicht gezeichnet werden. Deine Einträge sind gespeichert und nicht betroffen.</p>
        <div class="actions">
          <button class="btn primary" onClick={() => location.reload()}>Neu laden</button>
          <button class="btn" onClick={() => this.setState({ err: null, auto: false, n: n + 1 })}>Nochmal versuchen</button>
        </div>
        <p class="hint">Fehler: {err.message}</p>
        <p class="hint">Tritt das wiederholt auf: Einstellungen → Über diese App → Diagnose zeigt die letzten Fehler.</p>
      </div>
    );
  }
}
