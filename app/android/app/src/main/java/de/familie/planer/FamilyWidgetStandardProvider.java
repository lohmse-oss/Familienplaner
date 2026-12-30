package de.familie.planer;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
import android.text.style.TypefaceSpan;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;
import androidx.core.widget.RemoteViewsCompat;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Homescreen-Widget „Familienplaner Heute (Standard)“: der Tagesplan als Kachel.
 *
 * <ul>
 *   <li>Kopf: große Tageszahl, Wochentag, Monat und Kalenderwoche; rechts Zähler für Einkauf, Aufgaben
 *       (rot bei Überfälligem) und Notizen sowie „+“ für einen neuen Eintrag.</li>
 *   <li>Wochenstreifen (ab mittlerer Höhe): sieben Tage ab heute, die Tageszahl im Ring. Ringfarbe = Betreuungs-Ampel
 *       (grün gesichert, gelb nur Homeoffice, rot ungeklärt), heute gefüllt, Punkte = Zahl der Einträge.</li>
 *   <li>Liste (scrollbar): heute, morgen und die folgenden Tage. Je Zeile ein Balken in der Farbe der Person,
 *       die Uhrzeit oder ein Symbol, der Titel und gedimmt der Zusatz (Personen, Ort, „bis Fr …“).</li>
 * </ul>
 *
 * Das Widget rechnet nicht selbst: Die App legt die Daten in den SharedPreferences ab (core/widget.ts), das Widget
 * ordnet sie nur dem echten Datum zu – auch morgens, bevor jemand die App geöffnet hat (der Plan liegt „ab heute“
 * und „ab morgen“ vor). Antippen springt per Direktlink an die passende Stelle der App.
 * Nur RemoteViews-erlaubte Views – sonst „Widget kann nicht geladen werden“.
 */
public class FamilyWidgetStandardProvider extends AppWidgetProvider {

    private static final int STRIP_MIN_HEIGHT_DP = 200; // darunter (4×2) bleibt der Platz der Liste
    private static final int NOTES_MIN_WIDTH_DP = 290;
    private static final int ADD_MIN_WIDTH_DP = 250;
    private static final int COMPACT_WIDTH_DP = 330;
    private static final int STRIP_FULL_WIDTH_DP = 280;
    private static final int LIST_DAYS = 7;

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] appWidgetIds) {
        for (int id : appWidgetIds) manager.updateAppWidget(id, build(context, manager, id));
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int appWidgetId, Bundle newOptions) {
        manager.updateAppWidget(appWidgetId, build(context, manager, appWidgetId));
    }

    public static void refreshAll(Context ctx) {
        AppWidgetManager manager = AppWidgetManager.getInstance(ctx);
        int[] ids = manager.getAppWidgetIds(new ComponentName(ctx, FamilyWidgetStandardProvider.class));
        if (ids == null) return;
        for (int id : ids) manager.updateAppWidget(id, build(ctx, manager, id));
    }

    static RemoteViews build(Context ctx, AppWidgetManager manager, int id) {
        try {
            Bundle o = manager.getAppWidgetOptions(id);
            int w = o != null ? o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0) : 0;
            // Hochformat: Breite = MIN_WIDTH, Höhe = MAX_HEIGHT
            int h = o != null ? o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0) : 0;
            if (h <= 0 && o != null) h = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0);
            String json = ctx.getSharedPreferences(FamilyWidgetProvider.PREFS, Context.MODE_PRIVATE).getString(FamilyWidgetProvider.KEY_DATA, null);
            return render(ctx, id, json, w, h, new Date());
        } catch (Exception e) {
            return fallback(ctx); // nie „Widget kann nicht geladen werden“ riskieren
        }
    }

    /** Schlichte Kachel, falls beim Aufbau etwas schiefgeht. */
    private static RemoteViews fallback(Context ctx) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_standard);
        v.setInt(R.id.widget_root_std, "setBackgroundResource", R.drawable.widget_bg_dark);
        v.setViewVisibility(R.id.w_top, View.GONE);
        v.setViewVisibility(R.id.w_strip, View.GONE);
        v.setViewVisibility(R.id.w_list, View.GONE);
        v.setTextViewText(R.id.w_empty, "Familienplaner\nAntippen zum Öffnen");
        v.setTextColor(R.id.w_empty, Color.WHITE);
        v.setOnClickPendingIntent(R.id.widget_root_std, PendingIntent.getActivity(ctx, 0, new Intent(ctx, MainActivity.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        return v;
    }

    /** Farben je Stil (dunkel/Glas/transparent bzw. hell). */
    static final class Palette {
        final boolean light;
        final int ink;
        final int dim;
        final int faint;
        final int accent;
        final int ok;
        final int maybe;
        final int onInk;

        Palette(boolean light) {
            this.light = light;
            ink = light ? 0xFF0A0A0A : 0xFFFFFFFF;
            dim = light ? 0xFF5E5E66 : 0xFFB9B9C2;
            faint = light ? 0xFFC6C6CC : 0xFF55555C; // deckend: Farbfilter mischen Transparenz sonst mit dem Weiß der Form
            accent = light ? 0xFFB3121B : 0xFFFF5A61;
            ok = light ? 0xFF15803D : 0xFF4ADE80;
            maybe = light ? 0xFFB45309 : 0xFFFBBF24;
            onInk = light ? 0xFFFFFFFF : 0xFF000000;
        }

        int cov(String cov, int none) {
            if ("gap".equals(cov)) return accent;
            if ("maybe".equals(cov)) return maybe;
            if ("ok".equals(cov)) return ok;
            return none;
        }

        /** Personenfarbe; auf dunklem Grund aufgehellt, damit auch Dunkelblau lesbar bleibt. */
        int person(String hex) {
            int c;
            try {
                c = Color.parseColor(hex);
            } catch (Exception e) {
                return faint;
            }
            if (light) return c;
            float t = 0.38f;
            return Color.rgb(mix(Color.red(c), t), mix(Color.green(c), t), mix(Color.blue(c), t));
        }

        private static int mix(int ch, float t) {
            return Math.round(ch + (255 - ch) * t);
        }
    }

    /**
     * Baut die Kachel. Eigene Methode mit allen Eingaben als Parameter, damit sie sich ohne Launcher prüfen lässt.
     *
     * @param json Widget-Daten der App (null = App wurde noch nie geöffnet)
     * @param widthDp/heightDp Größe laut Launcher (0 = unbekannt)
     */
    static RemoteViews render(Context ctx, int appWidgetId, String json, int widthDp, int heightDp, Date now) {
        JSONObject root = null;
        try {
            if (json != null) root = new JSONObject(json);
        } catch (Exception ignored) {
            root = null;
        }
        String style = root != null ? root.optString("style", "dark") : "dark";
        Palette p = new Palette("light".equals(style));
        float scale = (float) Math.max(0.7, Math.min(2.0, root != null ? root.optDouble("scaleStandard", 1.0) : 1.0));
        String pkg = ctx.getPackageName();
        String today = iso(now);

        RemoteViews v = new RemoteViews(pkg, R.layout.widget_standard);
        if (p.light) v.setInt(R.id.widget_root_std, "setBackgroundResource", R.drawable.widget_bg_light);
        else if ("glass".equals(style)) v.setInt(R.id.widget_root_std, "setBackgroundResource", R.drawable.widget_bg_glass);
        else if ("transparent".equals(style)) v.setInt(R.id.widget_root_std, "setBackgroundColor", Color.TRANSPARENT);
        else v.setInt(R.id.widget_root_std, "setBackgroundResource", R.drawable.widget_bg_dark);

        // ---- Kopf ------------------------------------------------------------------------------
        v.setTextViewText(R.id.w_daynum, new SimpleDateFormat("d", Locale.GERMANY).format(now));
        v.setTextColor(R.id.w_daynum, p.ink);
        v.setTextViewTextSize(R.id.w_daynum, TypedValue.COMPLEX_UNIT_SP, 38f * scale);
        int shopN = root != null ? root.optInt("shopN", 0) : 0;
        int taskN = root != null ? root.optInt("taskN", 0) : 0;
        int overdue = root != null ? root.optInt("taskOverdue", 0) : 0;
        int noteN = root != null ? root.optInt("noteN", 0) : 0;
        boolean notes = noteN > 0 && (widthDp <= 0 || widthDp >= NOTES_MIN_WIDTH_DP);
        // Wird es eng (schmal, drei Zähler oder große Schrift), reicht „MO“ statt „MONTAG“ – nichts wird abgeschnitten
        boolean compact = (widthDp > 0 && widthDp < COMPACT_WIDTH_DP) || (notes && widthDp > 0 && widthDp < COMPACT_WIDTH_DP + 60) || scale > 1.15f;
        v.setTextViewText(R.id.w_weekday, compact ? FamilyWidgetProvider.weekday(today) : new SimpleDateFormat("EEEE", Locale.GERMANY).format(now).toUpperCase(Locale.GERMANY));
        v.setTextColor(R.id.w_weekday, p.ink);
        v.setTextViewTextSize(R.id.w_weekday, TypedValue.COMPLEX_UNIT_SP, 13f * scale);
        Calendar cal = Calendar.getInstance(Locale.GERMANY); // ISO-Wochen: Montag zuerst, erste Woche mit 4 Tagen
        cal.setTime(now);
        v.setTextViewText(R.id.w_month, (compact ? "" : new SimpleDateFormat("MMMM", Locale.GERMANY).format(now) + " · ") + "KW " + cal.get(Calendar.WEEK_OF_YEAR));
        v.setTextColor(R.id.w_month, p.dim);
        v.setTextViewTextSize(R.id.w_month, TypedValue.COMPLEX_UNIT_SP, 12f * scale);

        chip(v, p, scale, R.id.w_chip_shop, R.id.w_chip_shop_ic, R.id.w_chip_shop_n, String.valueOf(shopN), false, root != null);
        chip(v, p, scale, R.id.w_chip_tasks, R.id.w_chip_tasks_ic, R.id.w_chip_tasks_n, overdue > 0 ? taskN + " !" : String.valueOf(taskN), overdue > 0, root != null);
        chip(v, p, scale, R.id.w_chip_notes, R.id.w_chip_notes_ic, R.id.w_chip_notes_n, String.valueOf(noteN), false, notes);
        v.setInt(R.id.w_add, "setBackgroundResource", p.light ? R.drawable.w_chip_light : R.drawable.w_chip_dark);
        v.setInt(R.id.w_add, "setColorFilter", p.ink);
        v.setViewVisibility(R.id.w_add, widthDp <= 0 || widthDp >= ADD_MIN_WIDTH_DP ? View.VISIBLE : View.GONE);

        v.setOnClickPendingIntent(R.id.widget_root_std, PendingIntent.getActivity(ctx, 0, new Intent(ctx, MainActivity.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        v.setOnClickPendingIntent(R.id.w_daynum, open(ctx, "today"));
        v.setOnClickPendingIntent(R.id.w_datebox, open(ctx, "today"));
        v.setOnClickPendingIntent(R.id.w_chip_shop, open(ctx, "shop"));
        v.setOnClickPendingIntent(R.id.w_chip_tasks, open(ctx, "tasks"));
        v.setOnClickPendingIntent(R.id.w_chip_notes, open(ctx, "notes"));
        v.setOnClickPendingIntent(R.id.w_add, open(ctx, "new"));

        // ---- Wochenstreifen ----------------------------------------------------------------------
        JSONArray days = root != null ? root.optJSONArray("days") : null;
        int idx = indexOf(days, today);
        boolean strip = idx >= 0 && (heightDp <= 0 || heightDp >= STRIP_MIN_HEIGHT_DP);
        v.removeAllViews(R.id.w_strip); // beim Neuzeichnen nichts doppelt anhängen
        v.setViewVisibility(R.id.w_strip, strip ? View.VISIBLE : View.GONE);
        if (strip) {
            int cells = widthDp > 0 && widthDp < STRIP_FULL_WIDTH_DP ? 5 : 7; // schmal: fünf Tage, damit die Ringe Luft haben
            for (int i = 0; i < cells && idx + i < days.length(); i++) {
                JSONObject d = days.optJSONObject(idx + i);
                if (d == null) continue;
                v.addView(R.id.w_strip, cell(ctx, p, scale, d, i == 0));
            }
        }

        // ---- Liste -------------------------------------------------------------------------------
        RemoteViewsCompat.RemoteCollectionItems.Builder items = new RemoteViewsCompat.RemoteCollectionItems.Builder().setHasStableIds(false).setViewTypeCount(3);
        long nextId = 0;
        JSONArray plan = pickPlan(root, today);
        int shown = 0;
        for (int i = 0; plan != null && i < plan.length() && shown < LIST_DAYS; i++) {
            JSONObject day = plan.optJSONObject(i);
            if (day == null) continue;
            String date = day.optString("date", "");
            int rel = daysBetween(today, date);
            if (rel < 0) continue; // vergangene Tage nie zeigen – auch nicht mit altem Datenstand
            JSONArray rows = usable(day.optJSONArray("rows"));
            int n = rows.length();
            if (n == 0 && rel > 1) continue; // leere Tage nur für heute und morgen nennen
            shown++;
            String link = "day/" + date;
            items.addItem(nextId++, head(ctx, p, scale, rel, date, day.optString("cov", "none"), link));
            if (n == 0) items.addItem(nextId++, quiet(ctx, p, scale, R.drawable.ic_w_check, "Nichts geplant", link));
            for (int j = 0; j < n; j++) {
                JSONObject r = rows.optJSONObject(j);
                if (r != null) items.addItem(nextId++, row(ctx, p, scale, r, link));
            }
            int more = day.optInt("more", 0);
            if (more > 0) items.addItem(nextId++, quiet(ctx, p, scale, R.drawable.ic_w_plus, more + (more == 1 ? " weiterer Eintrag" : " weitere Einträge"), link));
        }
        if (shown > 0) items.addItem(nextId, foot(ctx, p, scale, standText(root, now)));

        v.setTextColor(R.id.w_empty, p.dim);
        v.setTextViewTextSize(R.id.w_empty, TypedValue.COMPLEX_UNIT_SP, 13f * scale);
        v.setTextViewText(R.id.w_empty, root == null ? "App einmal öffnen –\ndann steht hier der Plan" : "Plan nicht mehr aktuell –\nantippen zum Auffrischen");
        v.setOnClickPendingIntent(R.id.w_empty, open(ctx, "today"));
        v.setEmptyView(R.id.w_list, R.id.w_empty);
        // Vorlage für Listenzeilen: jede Zeile ergänzt nur ihr Sprungziel (setOnClickFillInIntent)
        Intent template = new Intent(Intent.ACTION_VIEW, null, ctx, MainActivity.class);
        int mutable = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0;
        v.setPendingIntentTemplate(R.id.w_list, PendingIntent.getActivity(ctx, 7, template, PendingIntent.FLAG_UPDATE_CURRENT | mutable));
        RemoteViewsCompat.setRemoteAdapter(ctx, v, appWidgetId, R.id.w_list, items.build());
        return v;
    }

    // ---- Bausteine -----------------------------------------------------------------------------

    private static void chip(RemoteViews v, Palette p, float scale, int box, int icon, int text, String label, boolean alert, boolean visible) {
        v.setViewVisibility(box, visible ? View.VISIBLE : View.GONE);
        v.setInt(box, "setBackgroundResource", alert ? R.drawable.w_chip_alert : p.light ? R.drawable.w_chip_light : R.drawable.w_chip_dark);
        v.setInt(icon, "setColorFilter", alert ? p.accent : p.dim);
        v.setTextViewText(text, label);
        v.setTextColor(text, alert ? p.accent : p.ink);
        v.setTextViewTextSize(text, TypedValue.COMPLEX_UNIT_SP, 13f * Math.min(scale, 1.3f));
    }

    /** Ein Tag im Wochenstreifen. */
    private static RemoteViews cell(Context ctx, Palette p, float scale, JSONObject d, boolean isToday) {
        RemoteViews c = new RemoteViews(ctx.getPackageName(), R.layout.widget_std_cell);
        String date = d.optString("date", "");
        String cov = d.optString("cov", "none");
        boolean off = d.optBoolean("off", false);
        c.setTextViewText(R.id.w_cell_wd, FamilyWidgetProvider.weekday(date));
        c.setTextColor(R.id.w_cell_wd, isToday ? p.ink : p.dim);
        c.setTextViewText(R.id.w_cell_num, date.length() >= 10 ? String.valueOf(Integer.parseInt(date.substring(8, 10))) : "");
        c.setTextViewTextSize(R.id.w_cell_num, TypedValue.COMPLEX_UNIT_SP, 13f * Math.min(scale, 1.25f));
        if (isToday) {
            c.setInt(R.id.w_cell_fill, "setColorFilter", p.cov(cov, p.ink));
            c.setViewVisibility(R.id.w_cell_ring, View.INVISIBLE);
            c.setTextColor(R.id.w_cell_num, p.onInk);
        } else {
            c.setViewVisibility(R.id.w_cell_fill, View.INVISIBLE);
            c.setInt(R.id.w_cell_ring, "setColorFilter", p.cov(cov, p.faint));
            c.setTextColor(R.id.w_cell_num, off ? p.dim : p.ink);
        }
        int n = Math.max(0, d.optInt("n", 0));
        c.setTextViewText(R.id.w_cell_dots, n == 0 ? "" : n == 1 ? "•" : n == 2 ? "••" : "•••");
        c.setTextColor(R.id.w_cell_dots, "gap".equals(cov) ? p.accent : p.dim);
        c.setOnClickPendingIntent(R.id.w_cell, open(ctx, "day/" + date));
        return c;
    }

    /** Tageskopf: „HEUTE“, „MORGEN · DO 31.12.“, „FR 01.01.“ – rechts der Betreuungs-Status. */
    private static RemoteViews head(Context ctx, Palette p, float scale, int rel, String date, String cov, String link) {
        RemoteViews h = new RemoteViews(ctx.getPackageName(), R.layout.widget_std_head);
        String label = FamilyWidgetProvider.weekday(date) + " " + FamilyWidgetProvider.shortDate(date);
        h.setTextViewText(R.id.w_head_t, rel == 0 ? "HEUTE" : rel == 1 ? "MORGEN · " + label : label);
        h.setTextColor(R.id.w_head_t, rel == 0 ? p.ink : p.dim);
        h.setTextViewTextSize(R.id.w_head_t, TypedValue.COMPLEX_UNIT_SP, 11f * scale);
        String note = "gap".equals(cov) ? "● Betreuung offen" : "maybe".equals(cov) ? "● nur Homeoffice" : "ok".equals(cov) ? "● betreut" : "";
        h.setTextViewText(R.id.w_head_n, note);
        h.setTextColor(R.id.w_head_n, p.cov(cov, p.dim));
        h.setTextViewTextSize(R.id.w_head_n, TypedValue.COMPLEX_UNIT_SP, 11f * scale);
        h.setOnClickFillInIntent(R.id.w_head, fill(link));
        return h;
    }

    /** Eintrag: Balken in Personenfarbe, Uhrzeit oder Symbol, Titel + gedimmter Zusatz. */
    private static RemoteViews row(Context ctx, Palette p, float scale, JSONObject r, String dayLink) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_std_row);
        boolean alert = r.optBoolean("alert", false);
        String c = r.optString("c", "");
        v.setInt(R.id.w_bar, "setColorFilter", alert ? p.accent : c.isEmpty() ? p.faint : p.person(c));
        String t = r.optString("t", "");
        v.setTextViewTextSize(R.id.w_time, TypedValue.COMPLEX_UNIT_SP, 12f * scale);
        if (t.isEmpty()) {
            v.setViewVisibility(R.id.w_time, View.INVISIBLE); // hält die Spaltenbreite
            v.setTextViewText(R.id.w_time, "");
            v.setViewVisibility(R.id.w_ic, View.VISIBLE);
            v.setImageViewResource(R.id.w_ic, icon(r.optString("ic", "")));
            v.setInt(R.id.w_ic, "setColorFilter", alert ? p.accent : p.dim);
        } else {
            v.setViewVisibility(R.id.w_ic, View.GONE);
            v.setViewVisibility(R.id.w_time, View.VISIBLE);
            v.setTextViewText(R.id.w_time, t);
            v.setTextColor(R.id.w_time, alert ? p.accent : p.ink);
        }
        v.setTextViewText(R.id.w_text, text(r.optString("main", ""), r.optString("sub", ""), alert ? p.accent : p.ink, p.dim));
        v.setTextViewTextSize(R.id.w_text, TypedValue.COMPLEX_UNIT_SP, 13f * scale);
        v.setOnClickFillInIntent(R.id.w_row, fill(r.optString("link", dayLink)));
        return v;
    }

    /** Zurückhaltende Zeile („Nichts geplant“, „3 weitere Einträge“). */
    private static RemoteViews quiet(Context ctx, Palette p, float scale, int icon, String label, String link) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_std_row);
        v.setViewVisibility(R.id.w_bar, View.INVISIBLE);
        v.setViewVisibility(R.id.w_time, View.INVISIBLE);
        v.setTextViewText(R.id.w_time, "");
        v.setTextViewTextSize(R.id.w_time, TypedValue.COMPLEX_UNIT_SP, 12f * scale);
        v.setViewVisibility(R.id.w_ic, View.VISIBLE);
        v.setImageViewResource(R.id.w_ic, icon);
        v.setInt(R.id.w_ic, "setColorFilter", p.dim);
        v.setTextViewText(R.id.w_text, label);
        v.setTextColor(R.id.w_text, p.dim);
        v.setTextViewTextSize(R.id.w_text, TypedValue.COMPLEX_UNIT_SP, 13f * scale);
        v.setOnClickFillInIntent(R.id.w_row, fill(link));
        return v;
    }

    private static RemoteViews foot(Context ctx, Palette p, float scale, String label) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_std_foot);
        v.setTextViewText(R.id.w_foot, label);
        v.setTextColor(R.id.w_foot, p.dim);
        v.setTextViewTextSize(R.id.w_foot, TypedValue.COMPLEX_UNIT_SP, 10f * scale);
        v.setOnClickFillInIntent(R.id.w_foot, fill("today"));
        return v;
    }

    private static CharSequence text(String main, String sub, int mainColor, int subColor) {
        SpannableStringBuilder sb = new SpannableStringBuilder(main);
        sb.setSpan(new ForegroundColorSpan(mainColor), 0, sb.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        sb.setSpan(new TypefaceSpan("sans-serif-medium"), 0, sb.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        if (!sub.isEmpty()) {
            int from = sb.length();
            sb.append("  ").append(sub);
            sb.setSpan(new ForegroundColorSpan(subColor), from, sb.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        }
        return sb;
    }

    private static int icon(String key) {
        switch (key) {
            case "meal": return R.drawable.ic_w_meal;
            case "flag": return R.drawable.ic_w_flag;
            case "school": return R.drawable.ic_w_school;
            case "palm": return R.drawable.ic_w_palm;
            case "plane": return R.drawable.ic_w_plane;
            case "home": return R.drawable.ic_w_home;
            case "baby": return R.drawable.ic_w_baby;
            case "hand": return R.drawable.ic_w_hand;
            case "ticket": return R.drawable.ic_w_ticket;
            case "task": return R.drawable.ic_w_task;
            case "cake": return R.drawable.ic_w_cake;
            case "warn": return R.drawable.ic_w_warn;
            default: return R.drawable.ic_w_event;
        }
    }

    // ---- Daten zuordnen ------------------------------------------------------------------------

    /**
     * Den Plan wählen, der zum echten Datum passt: „ab heute“ – oder, wenn die App seit gestern nicht offen war,
     * „ab morgen“ (dann stimmt auch „noch bis …“ bei laufenden Zeiträumen). Sonst der, der heute noch enthält.
     */
    static JSONArray pickPlan(JSONObject root, String today) {
        JSONArray plans = root != null ? root.optJSONArray("plans") : null;
        if (plans == null) return null;
        JSONArray fallback = null;
        for (int i = 0; i < plans.length(); i++) {
            JSONObject pl = plans.optJSONObject(i);
            JSONArray days = pl != null ? pl.optJSONArray("days") : null;
            if (days == null) continue;
            if (today.equals(pl.optString("from", ""))) return days;
            if (indexOf(days, today) >= 0) fallback = days;
        }
        return fallback;
    }

    /** Nur Zeilen mit Titel – defekte Einträge ergeben keine leeren Zeilen. */
    private static JSONArray usable(JSONArray rows) {
        JSONArray out = new JSONArray();
        for (int i = 0; rows != null && i < rows.length(); i++) {
            JSONObject r = rows.optJSONObject(i);
            if (r != null && !r.optString("main", "").trim().isEmpty()) out.put(r);
        }
        return out;
    }

    private static int indexOf(JSONArray days, String date) {
        if (days == null) return -1;
        for (int i = 0; i < days.length(); i++) {
            JSONObject d = days.optJSONObject(i);
            if (d != null && date.equals(d.optString("date"))) return i;
        }
        return -1;
    }

    /** „Stand 14:05“ – mit Tag, wenn die Daten nicht von heute sind. */
    private static String standText(JSONObject root, Date now) {
        long at = root != null ? root.optLong("at", 0) : 0;
        if (at <= 0) return root != null ? root.optString("updated", "") : "";
        Date d = new Date(at);
        String time = new SimpleDateFormat("HH:mm", Locale.GERMANY).format(d);
        int age = daysBetween(iso(d), iso(now));
        if (age <= 0) return "Stand " + time;
        if (age == 1) return "Stand gestern " + time + " · App öffnen zum Auffrischen";
        return "Stand " + new SimpleDateFormat("dd.MM.", Locale.GERMANY).format(d) + " · App öffnen zum Auffrischen";
    }

    private static String iso(Date d) {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.GERMANY).format(d);
    }

    /** Ganze Tage von a bis b (negativ = b liegt davor); Integer.MIN_VALUE bei unlesbarem Datum. */
    static int daysBetween(String a, String b) {
        try {
            SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd", Locale.GERMANY);
            f.setTimeZone(TimeZone.getTimeZone("UTC"));
            f.setLenient(false);
            return (int) ((f.parse(b).getTime() - f.parse(a).getTime()) / 86400000L);
        } catch (Exception e) {
            return Integer.MIN_VALUE;
        }
    }

    // ---- Sprungziele ---------------------------------------------------------------------------

    /** Direktlink de.familie.planer://…; die Daten-URI unterscheidet die PendingIntents voneinander. */
    private static PendingIntent open(Context ctx, String link) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse("de.familie.planer://" + link), ctx, MainActivity.class);
        return PendingIntent.getActivity(ctx, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Sprungziel einer Listenzeile – ergänzt die Vorlage aus setPendingIntentTemplate. */
    private static Intent fill(String link) {
        return new Intent().setData(Uri.parse("de.familie.planer://" + link));
    }
}
