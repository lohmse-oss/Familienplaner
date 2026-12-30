package de.familie.planer;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;

import android.appwidget.AppWidgetHostView;
import android.content.Context;
import android.view.View;
import android.widget.RemoteViews;
import android.widget.TextView;
import androidx.test.core.app.ApplicationProvider;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Date;
import java.util.GregorianCalendar;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

/**
 * Ältere Android-Versionen: bis Android 12 läuft die Liste über den Dienst aus androidx (RemoteViewsCompatService),
 * die Punktmatrix-Schrift im Layout gibt es erst ab Android 8. Der Aufbau darf dort nicht scheitern
 * (minSdk 23) – geprüft mit der ältesten unterstützten Version und der letzten mit Dienst-Weg.
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = {23, 31})
public class WidgetCompatTest {
    private static final Date MONDAY = new GregorianCalendar(2027, 2, 15, 7, 45).getTime();

    @Test
    public void bautDieKachelAuchAufAelterenVersionen() throws Exception {
        Context ctx = ApplicationProvider.getApplicationContext();
        String json;
        try (InputStream in = WidgetCompatTest.class.getResourceAsStream("/widget-sample.json")) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
            json = new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
        RemoteViews rv = FamilyWidgetStandardProvider.render(ctx, 1, json, 360, 260, MONDAY);
        AppWidgetHostView host = new AppWidgetHostView(ctx);
        View v = rv.apply(ctx, host);
        assertEquals("15", ((TextView) v.findViewById(R.id.w_daynum)).getText().toString());
        assertEquals(View.VISIBLE, v.findViewById(R.id.w_strip).getVisibility());
        assertNotNull(v.findViewById(R.id.w_list));
        // die Zeilen liegen für den Dienst bereit
        assertNotNull(FamilyWidgetStandardProvider.render(ctx, 1, null, 0, 0, MONDAY));
    }
}
