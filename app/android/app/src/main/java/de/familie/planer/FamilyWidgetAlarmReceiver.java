package de.familie.planer;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

/**
 * Sorgt dafür, dass die Homescreen-Widgets auch ohne App-Start aktuell bleiben:
 *  - registriert für BOOT_COMPLETED, TIME_SET, DATE_CHANGED, TIMEZONE_CHANGED
 *  - wiederholender Alarm alle 30 Minuten (updatePeriodMillis allein wird in Doze
 *    gerne stundenlang verschoben – der Alarm weckt das Widget zuverlässig)
 *  - bei Mitternacht (TIME_TICK über den Alarm) wechselt das Widget auf den neuen Tag
 */
public class FamilyWidgetAlarmReceiver extends BroadcastReceiver {
    public static final String ACTION_REFRESH = "de.familie.planer.action.WIDGET_REFRESH";
    private static final long INTERVAL_MS = 30 * 60 * 1000L;

    @Override
    public void onReceive(Context ctx, Intent intent) {
        FamilyWidgetProvider.refreshAll(ctx);
        FamilyWidgetStandardProvider.refreshAll(ctx);
        if (Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) scheduleAlarm(ctx);
    }

    /** Wiederholenden Alarm setzen (überschreibt sich bei jedem Aufruf selbst). */
    public static void scheduleAlarm(Context ctx) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        Intent i = new Intent(ctx, FamilyWidgetAlarmReceiver.class).setAction(ACTION_REFRESH);
        PendingIntent pi = PendingIntent.getBroadcast(ctx, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        long first = System.currentTimeMillis() + 60_000L;
        am.setInexactRepeating(AlarmManager.RTC_WAKEUP, first, INTERVAL_MS, pi);
    }
}
