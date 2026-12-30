package de.familie.planer;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.appwidget.AppWidgetHostView;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.os.Looper;
import android.view.View;
import android.widget.ListView;
import android.widget.RemoteViews;
import android.widget.TextView;
import androidx.test.core.app.ApplicationProvider;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Date;
import java.util.GregorianCalendar;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.Shadows;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;

/**
 * Baut das Standard-Widget so auf, wie es der Launcher tut (RemoteViews anwenden, messen, zeichnen) – ohne Gerät.
 * Schützt vor „Widget kann nicht geladen werden“: unerlaubte Views, fehlende Ressourcen oder Fehler im Aufbau
 * fallen hier auf. Die Beispieldaten (widget-sample.json) stammen aus core/widget.ts.
 * Mit -Pwidget.preview.dir=<Ordner> landen die gezeichneten Kacheln zusätzlich als PNG im Ordner.
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34, qualifiers = "w411dp-h891dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class WidgetRenderTest {
    private static final Date MONDAY = new GregorianCalendar(2027, 2, 15, 7, 45).getTime(); // Tag der Beispieldaten
    private final Context ctx = ApplicationProvider.getApplicationContext();

    private static String sample() throws Exception {
        try (InputStream in = WidgetRenderTest.class.getResourceAsStream("/widget-sample.json")) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    /** RemoteViews anwenden und in der gewünschten Größe auslegen – wie der Launcher. */
    private View apply(RemoteViews rv, int wDp, int hDp) {
        AppWidgetHostView host = new AppWidgetHostView(ctx); // Listen setzt Android nur in einem Widget-Rahmen
        View v = rv.apply(ctx, host);
        host.addView(v);
        float d = ctx.getResources().getDisplayMetrics().density;
        int w = Math.round(wDp * d);
        int h = Math.round(hDp * d);
        for (int i = 0; i < 2; i++) { // zweiter Durchlauf: Liste hat ihre Zeilen
            host.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY));
            host.layout(0, 0, w, h);
            Shadows.shadowOf(Looper.getMainLooper()).idle();
        }
        return host;
    }

    private void save(View host, String name) throws Exception {
        String dir = System.getProperty("widget.preview.dir", "");
        if (dir.isEmpty() || host.getWidth() <= 0 || host.getHeight() <= 0) return;
        Bitmap bmp = Bitmap.createBitmap(host.getWidth(), host.getHeight(), Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(bmp);
        if (!name.endsWith("vorschau")) c.drawColor(name.contains("light") ? 0xFFDDE3EA : 0xFF27303B); // Hintergrundbild-Ersatz
        host.draw(c);
        File f = new File(dir, name + ".png");
        f.getParentFile().mkdirs();
        try (FileOutputStream out = new FileOutputStream(f)) {
            bmp.compress(Bitmap.CompressFormat.PNG, 100, out);
        }
    }

    private View render(String json, int wDp, int hDp, Date now, String name) throws Exception {
        View host = apply(FamilyWidgetStandardProvider.render(ctx, 1, json, wDp, hDp, now), wDp, hDp);
        save(host, name);
        return host;
    }

    @Test
    public void zeigtDenPlanInAllenStilenUndGroessen() throws Exception {
        String json = sample();
        for (String style : new String[] {"dark", "light", "glass", "transparent"}) {
            String j = json.replace("\"style\":\"dark\"", "\"style\":\"" + style + "\"");
            View big = render(j, 360, 420, MONDAY, "widget-" + style + "-4x4");
            ListView list = big.findViewById(R.id.w_list);
            assertNotNull(list.getAdapter());
            assertTrue("Liste hat Zeilen", list.getAdapter().getCount() > 10);
            assertTrue("Zeilen sind sichtbar", list.getChildCount() > 5);
            assertEquals(View.VISIBLE, big.findViewById(R.id.w_strip).getVisibility());
            assertEquals("15", ((TextView) big.findViewById(R.id.w_daynum)).getText().toString());
            assertEquals("MONTAG", ((TextView) big.findViewById(R.id.w_weekday)).getText().toString());
            assertEquals("März · KW 11", ((TextView) big.findViewById(R.id.w_month)).getText().toString());
            assertEquals("3", ((TextView) big.findViewById(R.id.w_chip_shop_n)).getText().toString());
            assertEquals("2 !", ((TextView) big.findViewById(R.id.w_chip_tasks_n)).getText().toString()); // eine überfällig
        }
        // 4×2: kein Wochenstreifen, die Liste bekommt den Platz
        View small = render(json, 360, 170, MONDAY, "widget-dark-4x2");
        assertEquals(View.GONE, small.findViewById(R.id.w_strip).getVisibility());
        assertTrue(((ListView) small.findViewById(R.id.w_list)).getChildCount() >= 2);
        render(json, 360, 260, MONDAY, "widget-dark-4x3");
        render(json, 360, 260, MONDAY, "widget-vorschau"); // Vorlage für res/drawable-nodpi/widget_standard_preview.png
        render(json.replace("\"scaleStandard\":1", "\"scaleStandard\":1.3").replace("\"noteN\":0", "\"noteN\":2"), 360, 420, MONDAY, "widget-dark-4x4-gross");
        // schmal: Notizen und „+“ weichen
        View narrow = render(json.replace("\"noteN\":0", "\"noteN\":2"), 240, 260, MONDAY, "widget-dark-3x3");
        assertEquals(View.GONE, narrow.findViewById(R.id.w_chip_notes).getVisibility());
        assertEquals(View.GONE, narrow.findViewById(R.id.w_add).getVisibility());
        assertEquals("MO", ((TextView) narrow.findViewById(R.id.w_weekday)).getText().toString()); // nichts wird abgeschnitten
        assertEquals("KW 11", ((TextView) narrow.findViewById(R.id.w_month)).getText().toString());
    }

    @Test
    public void ordnetDieDatenDemEchtenDatumZu() throws Exception {
        String json = sample();
        JSONObject root = new JSONObject(json);
        // heute = Tag der Daten: Plan „ab heute“
        assertEquals("2027-03-15", FamilyWidgetStandardProvider.pickPlan(root, "2027-03-15").getJSONObject(0).getString("date"));
        // am nächsten Morgen, App noch nicht geöffnet: Plan „ab morgen“ (laufende Dienstreise steht dann am ersten Tag)
        assertEquals("2027-03-16", FamilyWidgetStandardProvider.pickPlan(root, "2027-03-16").getJSONObject(0).getString("date"));
        // zwei Tage alt: der Plan, der den Tag noch enthält
        assertNotNull(FamilyWidgetStandardProvider.pickPlan(root, "2027-03-18"));
        // viel zu alt: kein Plan
        assertEquals(null, FamilyWidgetStandardProvider.pickPlan(root, "2027-04-20"));
        assertEquals(1, FamilyWidgetStandardProvider.daysBetween("2027-03-15", "2027-03-16"));
        assertEquals(-14, FamilyWidgetStandardProvider.daysBetween("2027-03-29", "2027-03-15"));
        assertEquals(Integer.MIN_VALUE, FamilyWidgetStandardProvider.daysBetween("2027-03-15", "kaputt"));

        Date tuesday = new GregorianCalendar(2027, 2, 16, 6, 30).getTime();
        View next = render(json, 360, 420, tuesday, "widget-dark-folgetag");
        assertEquals("16", ((TextView) next.findViewById(R.id.w_daynum)).getText().toString());
        assertTrue(((ListView) next.findViewById(R.id.w_list)).getAdapter().getCount() > 5);

        Date later = new GregorianCalendar(2027, 3, 20, 9, 0).getTime();
        View old = render(json, 360, 260, later, "widget-dark-veraltet");
        assertEquals(0, ((ListView) old.findViewById(R.id.w_list)).getAdapter().getCount());
        assertEquals(View.GONE, old.findViewById(R.id.w_strip).getVisibility());
        assertTrue(((TextView) old.findViewById(R.id.w_empty)).getText().toString().contains("nicht mehr aktuell"));
    }

    @Test
    public void bleibtBeiFehlendenOderDefektenDatenBenutzbar() throws Exception {
        View none = render(null, 360, 170, MONDAY, "widget-ohne-daten");
        assertTrue(((TextView) none.findViewById(R.id.w_empty)).getText().toString().contains("App einmal öffnen"));
        render("kein json", 360, 170, MONDAY, "widget-defekt-1");
        View junk = render("{\"style\":\"light\",\"days\":\"x\",\"plans\":[null,{\"days\":[null,{\"date\":\"2027-03-15\",\"rows\":[null,{},{\"c\":\"rot\",\"t\":5},{\"main\":\"Zahnarzt\",\"c\":\"rot\",\"ic\":\"?\"}]}]}]}", 360, 260, MONDAY, "widget-defekt-2");
        assertEquals(3, ((ListView) junk.findViewById(R.id.w_list)).getAdapter().getCount()); // Kopf + die eine lesbare Zeile + Stand
        render("{\"plans\":[{\"from\":\"2027-03-15\",\"days\":[{\"date\":\"x\"},{\"date\":\"2027-03-15\"}]}],\"days\":[{\"date\":\"2027-03-15\"},null,{\"date\":\"\"}]}", 0, 0, MONDAY, "widget-defekt-3");
    }
}
