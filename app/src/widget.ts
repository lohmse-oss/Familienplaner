import type { Calendar } from './core/calendar';
import { today } from './core/dates';
import { buildWidgetData, type WidgetScales, type WidgetStyle } from './core/widget';
import type { PersonId } from './core/types';
import { nativeUpdateWidget } from './native';

/** Aktuelle Daten ans Android-Homescreen-Widget schicken (nur in der installierten App). */
export async function pushWidget(cal: Calendar, style: WidgetStyle, scales: WidgetScales, me: PersonId): Promise<void> {
  const data = buildWidgetData(cal, today(), new Date(), style, scales, me);
  await nativeUpdateWidget(JSON.stringify(data));
}
