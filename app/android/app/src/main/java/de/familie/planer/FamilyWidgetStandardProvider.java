package de.familie.planer;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.graphics.Typeface;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
import android.text.style.RelativeSizeSpan;
import android.text.style.StyleSpan;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Homescreen-Widget im Standard-Android-Stil (textbasiert): moderne Kachel mit Icons – Titel mit App-Icon,
 * heutiger Tag (Einträge + Ampel), darunter gegliedert: Heute/Morgen (fetter Kopf, Wer-Zeile, Einträge als
 * Aufzählung) und „Rest der Woche“ (je Tag ein Kopf mit Unterpunkten), ganz unten Einkauf und Aufgaben.
 * Die Zahl der Textzeilen richtet sich nach der Widget-Höhe (onAppWidgetOptionsChanged).
 * Nutzt dieselben Daten wie das Nothing-Widget (SharedPreferences). Antippen öffnet die App.
 * Nur RemoteViews-erlaubte Views (LinearLayout/TextView/ImageView) – sonst "Widget kann nicht geladen werden".
 */
public class FamilyWidgetStandardProvider extends AppWidgetProvider {

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] appWidgetIds) {
        for (int id : appWidgetIds) {
            Bundle opts = manager.getAppWidgetOptions(id);
            manager.updateAppWidget(id, build(context, opts != null ? opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0) : 0));
        }
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int appWidgetId, Bundle newOptions) {
        manager.updateAppWidget(appWidgetId, build(context, newOptions != null ? newOptions.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0) : 0));
    }

    public static void refreshAll(Context ctx) {
        AppWidgetManager manager = AppWidgetManager.getInstance(ctx);
        int[] ids = manager.getAppWidgetIds(new ComponentName(ctx, FamilyWidgetStandardProvider.class));
        if (ids == null) return;
        for (int id : ids) {
            // echte Höhe mitgeben – sonst fällt das Widget nach jedem Datenupdate auf wenige Zeilen zurück
            Bundle opts = manager.getAppWidgetOptions(id);
            manager.updateAppWidget(id, build(ctx, opts != null ? opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0) : 0));
        }
    }

    static RemoteViews build(Context ctx, int heightDp) {
        try {
            return buildInner(ctx, heightDp);
        } catch (Exception e) {
            // nie "Widget kann nicht geladen werden" riskieren – Fallback-Kachel
            RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_standard);
            v.setTextViewText(R.id.widget_title, "Familienplaner");
            v.setTextViewText(R.id.widget_today, "App öffnen");
            v.setTextViewText(R.id.widget_updated, "");
            v.setTextViewText(R.id.widget_shop, "");
            v.setTextViewText(R.id.widget_tasks, "");
            v.setViewVisibility(R.id.widget_home, View.GONE);
            PendingIntent pi = PendingIntent.getActivity(ctx, 0, new Intent(ctx, MainActivity.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            v.setOnClickPendingIntent(R.id.widget_root_std, pi);
            return v;
        }
    }

    private static RemoteViews buildInner(Context ctx, int heightDp) {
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
        v.setTextViewTextSize(R.id.widget_home, TypedValue.COMPLEX_UNIT_SP, 13f * scale);
        v.setTextViewTextSize(R.id.widget_shop, TypedValue.COMPLEX_UNIT_SP, 13f * scale);
        v.setTextViewTextSize(R.id.widget_tasks, TypedValue.COMPLEX_UNIT_SP, 13f * scale);
        v.setInt(R.id.widget_icon, "setColorFilter", ink);
        v.setInt(R.id.widget_ic_shop, "setColorFilter", dim);
        v.setInt(R.id.widget_ic_tasks, "setColorFilter", dim);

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
            shopLine = shopN == 0 ? "alles besorgt" : shopN + (shopN == 1 ? " Artikel offen" : " Artikel offen");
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

        // Inhalt der Startseite als gegliederte Liste: Abschnitts-Köpfe fett, Wer-Zeile gedimmt, Einträge als Aufzählung,
        // danach „Rest der Woche“ je Tag mit Unterpunkten. Zeilenanzahl nach Widget-Höhe.
        // Platz: Kopfzeile + Heute-Zeile + untere Reihe ≈ 96 dp, jede Textzeile ≈ 19 dp * scale
        int maxLines = heightDp > 0 ? Math.max(3, Math.min(40, (int) ((heightDp - 96) / (19.0 * scale)))) : 8;
        CharSequence homeText = root != null ? structured(root, maxLines, ink, dim, accent) : "";
        if (homeText.length() == 0) {
            v.setViewVisibility(R.id.widget_home, View.GONE);
        } else {
            v.setViewVisibility(R.id.widget_home, View.VISIBLE);
            v.setTextViewText(R.id.widget_home, homeText);
            v.setTextColor(R.id.widget_home, ink);
        }

        PendingIntent pi = PendingIntent.getActivity(ctx, 0, new Intent(ctx, MainActivity.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        v.setOnClickPendingIntent(R.id.widget_root_std, pi);
        return v;
    }

    /** Eine Zeile mit Stil; Zeilen werden mit Umbruch getrennt. */
    private static final class Out {
        final SpannableStringBuilder sb = new SpannableStringBuilder();
        final int max;
        int lines = 0;
        boolean cut = false;

        Out(int max) {
            this.max = max;
        }

        boolean full() {
            return lines >= max;
        }

        /** Kopfzeile nur, wenn danach noch mindestens ein Punkt passt – sonst „… mehr“. */
        void head(String text, int color, float size) {
            if (lines + 2 > max) cut = true;
            else add(text, color, true, size);
        }

        void add(String text, int color, boolean bold, float size) {
            if (full()) {
                cut = true;
                return;
            }
            if (sb.length() > 0) sb.append('\n');
            int start = sb.length();
            sb.append(text);
            int end = sb.length();
            sb.setSpan(new ForegroundColorSpan(color), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            if (bold) sb.setSpan(new StyleSpan(Typeface.BOLD), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            if (size != 1f) sb.setSpan(new RelativeSizeSpan(size), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            lines++;
        }
    }

    /** Heute/Morgen (Kopf, Wer-Zeile, Punkte) + Rest der Woche (Tag, Punkte) als gestylter Text. */
    static CharSequence structured(JSONObject root, int maxLines, int ink, int dim, int accent) {
        Out o = new Out(Math.max(1, maxLines - 1)); // eine Zeile Reserve für „… mehr in der App“
        JSONArray home = root.optJSONArray("home");
        if (home != null) {
            for (int i = 0; i < home.length(); i++) {
                JSONObject hd = home.optJSONObject(i);
                if (hd == null) continue;
                o.head(hd.optString("head", ""), ink, 1.05f);
                if (o.cut) break;
                String who = hd.has("whoNote") ? hd.optString("whoNote", "") : hd.optString("who", ""); // nur Abweichungen vom Büro
                if (!who.isEmpty()) o.add(who, dim, false, 0.9f);
                bullets(o, hd.optJSONArray("lines"), ink, dim, accent);
            }
        }
        JSONArray week = root.optJSONArray("week");
        if (week != null && week.length() > 0) {
            if (!o.cut) o.head(root.optString("weekTitle", "Diese Woche"), ink, 1.05f);
            for (int i = 0; i < week.length() && !o.cut; i++) {
                JSONObject wd = week.optJSONObject(i);
                if (wd == null) continue;
                o.head(wd.optString("head", ""), dim, 0.95f);
                if (o.cut) break;
                bullets(o, wd.optJSONArray("lines"), ink, dim, accent);
            }
        }
        if (o.cut) {
            o.lines--; // Reserve-Zeile freigeben
            o.add("… mehr in der App", dim, false, 0.9f);
        }
        return o.sb;
    }

    private static void bullets(Out o, JSONArray ls, int ink, int dim, int accent) {
        if (ls == null) return;
        for (int j = 0; j < ls.length(); j++) {
            JSONObject ln = ls.optJSONObject(j);
            if (ln == null) continue;
            String t = ln.optString("text", "");
            boolean quiet = t.endsWith("nichts Besonderes.");
            o.add((quiet ? "   " : "  •  ") + t, ln.optBoolean("alert", false) ? accent : quiet ? dim : ink, false, 1f);
        }
    }
}
