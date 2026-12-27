package de.familie.planer;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.graphics.Color;
import android.os.Bundle;
import android.graphics.Typeface;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.style.StyleSpan;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.List;

/**
 * Homescreen-Widget im Standard-Android-Stil (textbasiert): moderne Kachel mit Icons – Titel mit App-Icon,
 * heutiger Tag (Einträge + Ampel), darunter gegliedert: Heute/Morgen (fetter Kopf, Wer-Zeile, Einträge als
 * Aufzählung) und „Rest der Woche“ (je Tag ein Kopf mit Unterpunkten), ganz unten Einkauf und Aufgaben.
 * Die Zahl der Textzeilen richtet sich nach der Widget-Höhe (onAppWidgetOptionsChanged).
 * Nutzt dieselben Daten wie das Nothing-Widget (SharedPreferences). Antippen springt per Direktlink an die passende
 * Stelle der App: Zeile → Tag/Aufgaben/Mahlzeiten/Geburtstage, untere Reihe → Einkauf, Notizen, Aufgaben.
 * Nur RemoteViews-erlaubte Views (LinearLayout/TextView/ImageView) – sonst "Widget kann nicht geladen werden".
 */
public class FamilyWidgetStandardProvider extends AppWidgetProvider {

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] appWidgetIds) {
        for (int id : appWidgetIds) {
            Bundle opts = manager.getAppWidgetOptions(id);
            manager.updateAppWidget(id, build(context, opts != null ? opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0) : 0, opts != null ? opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0) : 0));
        }
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int appWidgetId, Bundle newOptions) {
        manager.updateAppWidget(appWidgetId, build(context, newOptions != null ? newOptions.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0) : 0, newOptions != null ? newOptions.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0) : 0));
    }

    public static void refreshAll(Context ctx) {
        AppWidgetManager manager = AppWidgetManager.getInstance(ctx);
        int[] ids = manager.getAppWidgetIds(new ComponentName(ctx, FamilyWidgetStandardProvider.class));
        if (ids == null) return;
        for (int id : ids) {
            // echte Höhe und Breite mitgeben – sonst fällt das Widget nach jedem Datenupdate auf wenige Zeilen zurück
            Bundle opts = manager.getAppWidgetOptions(id);
            manager.updateAppWidget(id, build(ctx, opts != null ? opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0) : 0, opts != null ? opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0) : 0));
        }
    }

    static RemoteViews build(Context ctx, int heightDp, int widthDp) {
        try {
            return buildInner(ctx, heightDp, widthDp);
        } catch (Exception e) {
            // nie "Widget kann nicht geladen werden" riskieren – Fallback-Kachel
            RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_standard);
            v.setTextViewText(R.id.widget_title, "Familienplaner");
            v.setTextViewText(R.id.widget_today, "App öffnen");
            v.setTextViewText(R.id.widget_updated, "");
            v.setTextViewText(R.id.widget_shop, "");
            v.setTextViewText(R.id.widget_tasks, "");
            v.setTextViewText(R.id.widget_notes, "");
            v.setViewVisibility(R.id.widget_ic_notes, View.GONE);
            v.setViewVisibility(R.id.widget_home, View.GONE);
            PendingIntent pi = PendingIntent.getActivity(ctx, 0, new Intent(ctx, MainActivity.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            v.setOnClickPendingIntent(R.id.widget_root_std, pi);
            return v;
        }
    }

    private static RemoteViews buildInner(Context ctx, int heightDp, int widthDp) {
        String style = "dark";
        JSONObject root = null;
        try {
            String json = ctx.getSharedPreferences(FamilyWidgetProvider.PREFS, Context.MODE_PRIVATE).getString(FamilyWidgetProvider.KEY_DATA, null);
            if (json != null) {
                root = new JSONObject(json);
                style = root.optString("style", "dark");
            }
        } catch (Exception ignored) {
            root = null;
        }

        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_standard);
        boolean light = "light".equals(style);
        int ink = light ? Color.parseColor("#0A0A0A") : Color.WHITE;
        int dim = light ? Color.parseColor("#6B6B70") : Color.parseColor("#C8C8CD");
        int accent = light ? Color.parseColor("#B3121B") : Color.parseColor("#FF4D55");
        if (light) v.setInt(R.id.widget_root_std, "setBackgroundResource", R.drawable.widget_bg_light);
        else if ("glass".equals(style)) v.setInt(R.id.widget_root_std, "setBackgroundResource", R.drawable.widget_bg_glass);
        else if ("transparent".equals(style)) v.setInt(R.id.widget_root_std, "setBackgroundColor", Color.TRANSPARENT);
        else v.setInt(R.id.widget_root_std, "setBackgroundResource", R.drawable.widget_bg_dark);

        float scale = (float) (root != null ? root.optDouble("scaleStandard", 1.0) : 1.0);
        v.setTextViewTextSize(R.id.widget_title, TypedValue.COMPLEX_UNIT_SP, 16f * scale);
        v.setTextViewTextSize(R.id.widget_updated, TypedValue.COMPLEX_UNIT_SP, 12f * scale);
        v.setTextViewTextSize(R.id.widget_today, TypedValue.COMPLEX_UNIT_SP, 14f * scale);
        v.setTextViewTextSize(R.id.widget_notes, TypedValue.COMPLEX_UNIT_SP, 13f * scale);
        v.setTextViewTextSize(R.id.widget_shop, TypedValue.COMPLEX_UNIT_SP, 13f * scale);
        v.setTextViewTextSize(R.id.widget_tasks, TypedValue.COMPLEX_UNIT_SP, 13f * scale);
        v.setInt(R.id.widget_icon, "setColorFilter", ink);
        v.setInt(R.id.widget_ic_shop, "setColorFilter", dim);
        v.setInt(R.id.widget_ic_tasks, "setColorFilter", dim);
        v.setInt(R.id.widget_ic_notes, "setColorFilter", dim);

        v.setTextViewText(R.id.widget_title, "Familienplaner");
        v.setTextColor(R.id.widget_title, ink);
        v.setTextViewText(R.id.widget_updated, root != null ? root.optString("updated", "") : "");
        v.setTextColor(R.id.widget_updated, dim);

        JSONArray days = root != null ? root.optJSONArray("days") : null;
        int idx = days != null ? FamilyWidgetProvider.todayIndex(days) : -1;
        JSONObject d = idx >= 0 ? days.optJSONObject(idx) : null;
        boolean alert = false;
        String todayLine;
        String shopLine;
        String tasksLine;
        if (d == null) {
            todayLine = "App öffnen für Details";
            shopLine = "";
            tasksLine = "";
        } else {
            String cov = d.optString("cov", "none");
            String covText = "ok".equals(cov) ? "Betreuung gesichert" : "maybe".equals(cov) ? "nur Homeoffice" : "gap".equals(cov) ? "Betreuung ungeklärt!" : "keine Betreuung nötig";
            alert = "gap".equals(cov);
            int n = d.optInt("n", 0);
            todayLine = "Heute (" + FamilyWidgetProvider.shortDate(d.optString("date")) + "): " + n + (n == 1 ? " Eintrag" : " Einträge") + " · " + covText;
            int shopN = root.optInt("shopN", 0);
            int taskN = root.optInt("taskN", 0);
            int overdue = root.optInt("taskOverdue", 0);
            shopLine = shopN == 0 ? "alles besorgt" : shopN + " offen";
            tasksLine = taskN + (taskN == 1 ? " aktiv" : " aktiv");
            if (overdue > 0) {
                tasksLine += " · " + overdue + " überfällig!";
                alert = true;
            }
        }
        v.setTextViewText(R.id.widget_today, todayLine);
        v.setTextColor(R.id.widget_today, alert ? accent : ink);
        v.setTextViewText(R.id.widget_shop, shopLine);
        v.setTextColor(R.id.widget_shop, dim);
        v.setTextViewText(R.id.widget_tasks, tasksLine);
        v.setTextColor(R.id.widget_tasks, alert ? accent : dim);
        if (alert) {
            v.setInt(R.id.widget_ic_tasks, "setColorFilter", accent);
        }

        int noteN = root != null ? root.optInt("noteN", 0) : 0;
        v.setViewVisibility(R.id.widget_ic_notes, noteN > 0 ? View.VISIBLE : View.GONE);
        v.setViewVisibility(R.id.widget_notes, noteN > 0 ? View.VISIBLE : View.GONE);
        v.setTextViewText(R.id.widget_notes, noteN + (noteN == 1 ? " Notiz" : " Notizen"));
        v.setTextColor(R.id.widget_notes, dim);

        // Inhalt der Startseite als gegliederte Liste: Abschnitts-Köpfe fett, Wer-Zeile gedimmt, Einträge als Aufzählung,
        // danach „Rest der Woche“ je Tag mit Unterpunkten. Zeilenanzahl nach Widget-Höhe.
        // Platz: Kopfzeile + Heute-Zeile + untere Reihe ≈ 104 dp, jede Textzeile ≈ 19 dp * scale + 2 dp Abstand
        int maxLines = heightDp > 0 ? Math.max(3, Math.min(40, (int) ((heightDp - 104) / (19.0 * scale + 2)))) : 8;
        v.removeAllViews(R.id.widget_home); // beim Neuzeichnen nichts doppelt anhängen
        v.removeAllViews(R.id.widget_col_today);
        v.removeAllViews(R.id.widget_col_tomorrow);
        boolean twoCols = widthDp >= 320; // breites Widget: Heute und Morgen nebeneinander
        if (twoCols) {
            v.setViewVisibility(R.id.widget_columns, View.VISIBLE);
            v.setViewVisibility(R.id.widget_home, View.GONE);
        } else {
            v.setViewVisibility(R.id.widget_columns, View.GONE);
            v.setViewVisibility(R.id.widget_home, View.VISIBLE);
        }
        if (root != null) {
            List<Row> rows = structured(root, maxLines, ink, dim, accent);
            // Zweispaltig: erste Hälfte (Heute+Morgen-Köpfe und deren Zeilen) splitten an den Abschnittsköpfen
            if (twoCols) {
                int split = splitAtSecondHead(rows);
                addRows(v, R.id.widget_col_today, rows.subList(0, split), ctx, scale, ink);
                addRows(v, R.id.widget_col_tomorrow, rows.subList(split, rows.size()), ctx, scale, ink);
            } else {
                addRows(v, R.id.widget_home, rows, ctx, scale, ink);
            }
        }

        String day = d != null ? "day/" + d.optString("date") : "today";
        v.setOnClickPendingIntent(R.id.widget_title, open(ctx, "home"));
        v.setOnClickPendingIntent(R.id.widget_icon, open(ctx, "home"));
        v.setOnClickPendingIntent(R.id.widget_today, open(ctx, day));
        v.setOnClickPendingIntent(R.id.widget_ic_shop, open(ctx, "shop"));
        v.setOnClickPendingIntent(R.id.widget_shop, open(ctx, "shop"));
        v.setOnClickPendingIntent(R.id.widget_ic_notes, open(ctx, "notes"));
        v.setOnClickPendingIntent(R.id.widget_notes, open(ctx, "notes"));
        v.setOnClickPendingIntent(R.id.widget_ic_tasks, open(ctx, "tasks"));
        v.setOnClickPendingIntent(R.id.widget_tasks, open(ctx, "tasks"));

        PendingIntent pi = PendingIntent.getActivity(ctx, 0, new Intent(ctx, MainActivity.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        v.setOnClickPendingIntent(R.id.widget_root_std, pi);
        return v;
    }

    /** Direktlink de.familie.planer://…; die Daten-URI unterscheidet die PendingIntents voneinander. */
    private static PendingIntent open(Context ctx, String link) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse("de.familie.planer://" + link), ctx, MainActivity.class);
        return PendingIntent.getActivity(ctx, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Zeilen in einen Container hängen (RemoteViews: addView). */
    private static void addRows(RemoteViews v, int containerId, List<Row> rows, Context ctx, float scale, int ink) {
        for (Row r : rows) {
            RemoteViews line = new RemoteViews(ctx.getPackageName(), R.layout.widget_std_line);
            SpannableString text = new SpannableString(r.text);
            if (r.bold) text.setSpan(new StyleSpan(Typeface.BOLD), 0, text.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            line.setTextViewText(R.id.widget_line, text);
            line.setTextColor(R.id.widget_line, r.color);
            line.setTextViewTextSize(R.id.widget_line, TypedValue.COMPLEX_UNIT_SP, 13f * scale * r.size);
            line.setOnClickPendingIntent(R.id.widget_line, open(ctx, r.link));
            v.addView(containerId, line);
        }
    }

    /** Index des zweiten Abschnittskopfes („Morgen, …“ bzw. erster Rest-der-Woche-Tag) – Split für zweispaltig. */
    private static int splitAtSecondHead(List<Row> rows) {
        int heads = 0;
        for (int i = 0; i < rows.size(); i++) {
            if (rows.get(i).bold && ++heads == 2) return i;
        }
        return rows.size();
    }

    /** Eine Widget-Zeile mit Stil und Sprungziel. */
    private static final class Row {
        final String text;
        final int color;
        final boolean bold;
        final float size;
        final String link;

        Row(String text, int color, boolean bold, float size, String link) {
            this.text = text;
            this.color = color;
            this.bold = bold;
            this.size = size;
            this.link = link;
        }
    }

    private static final class Out {
        final List<Row> rows = new ArrayList<>();
        final int max;
        boolean cut = false;

        Out(int max) {
            this.max = max;
        }

        /** Kopfzeile nur, wenn danach noch mindestens ein Punkt passt – sonst „… mehr“. */
        void head(String text, int color, float size, String link) {
            if (rows.size() + 2 > max) cut = true;
            else add(text, color, true, size, link);
        }

        void add(String text, int color, boolean bold, float size, String link) {
            if (rows.size() >= max) cut = true;
            else rows.add(new Row(text, color, bold, size, link));
        }
    }

    /** Heute/Morgen (Kopf, Wer-Zeile, Punkte) + Rest der Woche (Tag, Punkte) als Zeilenliste. */
    private static List<Row> structured(JSONObject root, int maxLines, int ink, int dim, int accent) {
        Out o = new Out(Math.max(1, maxLines - 1)); // eine Zeile Reserve für „… mehr in der App“
        JSONArray home = root.optJSONArray("home");
        if (home != null) {
            for (int i = 0; i < home.length(); i++) {
                JSONObject hd = home.optJSONObject(i);
                if (hd == null) continue;
                String day = "day/" + hd.optString("date");
                o.head(hd.optString("head", ""), ink, 1.05f, day);
                if (o.cut) break;
                String who = hd.has("whoNote") ? hd.optString("whoNote", "") : hd.optString("who", ""); // nur Abweichungen vom Büro
                if (!who.isEmpty()) o.add(who, dim, false, 0.9f, day);
                bullets(o, hd.optJSONArray("lines"), day, ink, dim, accent);
            }
        }
        JSONArray week = root.optJSONArray("week");
        if (week != null && week.length() > 0) {
            if (!o.cut) o.head(root.optString("weekTitle", "Diese Woche"), ink, 1.05f, "today");
            for (int i = 0; i < week.length() && !o.cut; i++) {
                JSONObject wd = week.optJSONObject(i);
                if (wd == null) continue;
                String day = "day/" + wd.optString("date");
                o.head(wd.optString("head", ""), dim, 0.95f, day);
                if (o.cut) break;
                bullets(o, wd.optJSONArray("lines"), day, ink, dim, accent);
            }
        }
        if (o.cut) o.rows.add(new Row("… mehr in der App", dim, false, 0.9f, "home")); // nutzt die Reserve-Zeile
        return o.rows;
    }

    private static void bullets(Out o, JSONArray ls, String day, int ink, int dim, int accent) {
        if (ls == null) return;
        for (int j = 0; j < ls.length(); j++) {
            JSONObject ln = ls.optJSONObject(j);
            if (ln == null) continue;
            String t = ln.optString("text", "");
            boolean quiet = t.endsWith("nichts Besonderes.");
            o.add((quiet ? "   " : "  •  ") + t, ln.optBoolean("alert", false) ? accent : quiet ? dim : ink, false, 1f, ln.optString("link", day));
        }
    }
}
