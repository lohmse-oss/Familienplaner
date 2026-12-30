package de.familie.planer;

import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {
    private static final String TAG = "Familienplaner";
    /** Schutz vor einer Neustart-Schleife: so viele Renderer-Ausfälle in kurzer Zeit fangen wir ab. */
    private static final int MAX_RECOVERIES = 3;
    private static final long RECOVERY_WINDOW_MS = 60_000;
    private static int recoveries = 0;
    private static long firstRecoveryAt = 0;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Eigenes Plugin: die App schickt die Daten für das Homescreen-Widget
        registerPlugin(FamilyWidgetPlugin.class);
        super.onCreate(savedInstanceState);
        if (getBridge() != null) getBridge().addWebViewListener(new RendererGuard());
    }

    /**
     * Android beendet im Hintergrund gern nur den Renderer-Prozess der WebView (Speicher), lässt die App aber leben.
     * Ohne Behandlung stürzt die App dann beim Zurückkehren ab bzw. zeigt eine tote Seite – man musste sie beenden
     * und neu starten. Hier wird stattdessen die Activity samt WebView frisch aufgebaut; der UI-Zustand (Tab,
     * offenes Fenster, Entwürfe) kommt aus der Sicherung in resume.ts zurück.
     */
    private final class RendererGuard extends WebViewListener {
        @Override
        public boolean onRenderProcessGone(WebView webView, RenderProcessGoneDetail detail) {
            long now = SystemClock.elapsedRealtime();
            if (now - firstRecoveryAt > RECOVERY_WINDOW_MS) {
                firstRecoveryAt = now;
                recoveries = 0;
            }
            if (++recoveries > MAX_RECOVERIES) {
                Log.e(TAG, "WebView-Renderer fällt wiederholt aus – kein weiterer Neuaufbau");
                return false; // System beendet die App; nächster Start ist ein sauberer Kaltstart
            }
            boolean crashed = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && detail != null && detail.didCrash();
            Log.w(TAG, "WebView-Renderer beendet (Absturz: " + crashed + ") – Oberfläche wird neu aufgebaut");
            new Handler(Looper.getMainLooper()).post(() -> {
                if (!isFinishing() && !isDestroyed()) recreate();
            });
            return true;
        }
    }
}
