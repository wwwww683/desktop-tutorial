package cn.edu.xju.schedule;

import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 上课提醒：JS 侧把「下一次课前几分钟」的绝对时间算好，这里只负责落到 AlarmManager。
 * 数据同时存进 SharedPreferences，开机广播后可原样恢复（ReminderBootReceiver）。
 */
public final class Reminders {

    static final String CHANNEL_ID = "class-reminders";
    static final String PREFS = "xju_reminders";
    static final String KEY_PAYLOAD = "payload";
    private static final String TAG = "XjuReminders";
    private static final int BASE_ID = 1000;
    private static final int MAX_ALARMS = 120;

    private Reminders() {
    }

    static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static void ensureChannel(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "上课提醒", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("每次课前按设置的时间提前提醒");
        ch.enableVibration(true);
        try {
            nm.createNotificationChannel(ch);
        } catch (Throwable t) {
            Log.w(TAG, "cannot create channel: " + t);
        }
    }

    static int pendingFlags() {
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
        return flags;
    }

    static int noCreateFlags() {
        int flags = PendingIntent.FLAG_NO_CREATE;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
        return flags;
    }

    static void cancelAll(Context ctx) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        for (int i = 0; i < MAX_ALARMS; i++) {
            Intent probe = new Intent(ctx, ReminderReceiver.class);
            PendingIntent pi = PendingIntent.getBroadcast(ctx, BASE_ID + i, probe, noCreateFlags());
            if (pi != null) {
                am.cancel(pi);
                pi.cancel();
            }
        }
    }

    private static String clip(String value, int max) {
        String text = value == null ? "" : value;
        return text.length() > max ? text.substring(0, max) : text;
    }

    /** json: [{"at":1700000000000,"title":"高等数学","room":"A201","label":"第 1-2 节"}] */
    static void apply(Context ctx, String json) {
        JSONArray clean = new JSONArray();
        try {
            if (json != null && json.length() <= 512 * 1024) {
                JSONArray input = new JSONArray(json);
                for (int i = 0; i < input.length() && clean.length() < MAX_ALARMS; i++) {
                    JSONObject item = input.optJSONObject(i);
                    if (item == null) continue;
                    long at = item.optLong("at", 0L);
                    if (at <= 0) continue;
                    JSONObject out = new JSONObject();
                    out.put("at", at);
                    out.put("start", item.optLong("start", at));
                    out.put("title", clip(item.optString("title", "上课"), 120));
                    out.put("room", clip(item.optString("room", ""), 120));
                    out.put("label", clip(item.optString("label", ""), 120));
                    clean.put(out);
                }
            }
        } catch (Throwable error) {
            Log.w(TAG, "rejected malformed reminders");
            clean = new JSONArray();
        }
        String payload = clean.toString();
        cancelAll(ctx);
        prefs(ctx).edit().putString(KEY_PAYLOAD, payload).apply();
        ensureChannel(ctx);

        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        long now = System.currentTimeMillis();
        int scheduled = 0;
        for (int i = 0; i < clean.length() && scheduled < MAX_ALARMS; i++) {
            JSONObject o = clean.optJSONObject(i);
            if (o == null) continue;
            long at = o.optLong("at", 0L);
            if (at <= now + 20000L) continue;
            Intent intent = new Intent(ctx, ReminderReceiver.class);
            intent.putExtra("title", o.optString("title", "上课"));
            intent.putExtra("room", o.optString("room", ""));
            intent.putExtra("label", o.optString("label", ""));
            intent.putExtra("start", o.optLong("start", at));
            intent.putExtra("id", BASE_ID + scheduled);
            PendingIntent pi = PendingIntent.getBroadcast(ctx, BASE_ID + scheduled, intent, pendingFlags());
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
                } else {
                    am.setExact(AlarmManager.RTC_WAKEUP, at, pi);
                }
            } catch (SecurityException se) {
                // 没有精确闹钟权限时退回普通闹钟，允许系统延迟几分钟
                am.set(AlarmManager.RTC_WAKEUP, at, pi);
            }
            scheduled++;
        }
        Log.i(TAG, "scheduled " + scheduled + " reminders");
    }

    static void reschedule(Context ctx) {
        String payload = prefs(ctx).getString(KEY_PAYLOAD, "[]");
        if (payload == null || payload.trim().isEmpty() || "[]".equals(payload.trim())) return;
        apply(ctx, payload);
    }

    static String peek(Context ctx) {
        return prefs(ctx).getString(KEY_PAYLOAD, "[]");
    }
}
