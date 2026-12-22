import type { Calendar } from './core/calendar';
import { today } from './core/dates';
import type { PersonId } from './core/types';
import { buildWidgetData, type WidgetScales, type WidgetStyle } from './core/widget';
import { nativeUpdateWidget } from './native';

/** Aktuelle Daten ans Android-Homescreen-Widget schicken (nur in der installierten App). */
export async function pushWidget(cal: Calendar, style: WidgetStyle, scales: WidgetScales, me: PersonId, readOnly = false): Promise<void> {
  const data = buildWidgetData(cal, today(), new Date(), style, scales, me);
  if (readOnly) data.noteN = 0; // Notizen sind nur für Eltern
  await nativeUpdateWidget(JSON.stringify(data));
}
