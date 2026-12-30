package de.familie.planer;

import android.content.Context;
import android.content.SharedPreferences;
import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.io.IOException;
import java.util.List;
import org.json.JSONObject;

/** Periodischer Hintergrund-Abgleich (siehe PartnerSync). */
public class PartnerSyncWorker extends Worker {
    public PartnerSyncWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context ctx = getApplicationContext();
        SharedPreferences sp = ctx.getSharedPreferences(PartnerSync.PREFS, Context.MODE_PRIVATE);
        String server = sp.getString("server", "");
        String code = sp.getString("code", "");
        String me = sp.getString("me", "");
        if (server.length() == 0 || code.length() == 0) return Result.success();

        // Hinweise aus: nichts abrufen. Der Stand „seen“ bleibt stehen, damit die App die Änderungen
        // beim nächsten Öffnen selbst als Hinweis zeigt.
        if (!sp.getBoolean("notify", true)) return Result.success();

        long seen = sp.getLong("seen", 0);
        try {
            JSONObject res = PartnerSync.fetch(server, code, seen);
            long rev = res.getLong("rev");
            if (seen == 0) {
                // erster Lauf ohne Stand: nur merken, nichts melden
                sp.edit().putLong("seen", rev).apply();
                return Result.success();
            }
            if (res.optBoolean("full", false)) {
                // vollständiger Stand (Gerät war sehr lange weg): das sind keine „neuen“ Änderungen – nichts melden
                if (rev > seen) sp.edit().putLong("seen", rev).apply();
                return Result.success();
            }
            List<JSONObject> changes = PartnerSync.partnerChanges(res.getJSONArray("items"), me);
            // Nur als gesehen merken, wenn der Hinweis wirklich angezeigt wurde (oder es nichts zu melden gab).
            // Sonst zeigt die App die Änderungen beim nächsten Öffnen selbst.
            boolean shown = PartnerSync.notifyChanges(ctx, changes);
            if (shown && rev > seen) sp.edit().putLong("seen", rev).apply();
            return Result.success();
        } catch (SecurityException e) {
            return Result.success(); // falscher Code: nicht ständig neu versuchen
        } catch (PartnerSync.PermanentException e) {
            return Result.success(); // Adresse falsch oder Anfrage abgelehnt: der nächste reguläre Lauf versucht es wieder
        } catch (IOException e) {
            // Netzfehler: ein paar Mal zügig wiederholen, dann auf den nächsten regulären Lauf warten
            return getRunAttemptCount() < 3 ? Result.retry() : Result.success();
        } catch (Exception e) {
            return Result.failure();
        }
    }
}
