package cn.edu.xju.schedule;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.util.Log;

/** 收到闹钟后推一条通知：课程名 + 教室 + 第几节。 */
public class ReminderReceiver extends BroadcastReceiver {

    private static final String TAG = "XjuReminder";
    static final int BRAND_COLOR = 0xFF961E19;

    @Override
    public void onReceive(Context ctx, Intent intent) {
        if (ctx == null || intent == null) return;
        String title = intent.getStringExtra("title");
        String room = intent.getStringExtra("room");
        String label = intent.getStringExtra("label");
        int id = intent.getIntExtra("id", 2000);
        if (title == null || title.isEmpty()) title = "准备上课";

        StringBuilder text = new StringBuilder();
        if (label != null && !label.isEmpty()) text.append(label);
        if (room != null && !room.isEmpty()) {
            if (text.length() > 0) text.append(" · ");
            text.append(room);
        }
        if (text.length() == 0) text.append("马上开始，别迟到");

        Reminders.ensureChannel(ctx);
        try {
            Notification.Builder b;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                b = new Notification.Builder(ctx, Reminders.CHANNEL_ID);
            } else {
                b = new Notification.Builder(ctx);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    b.setPriority(Notification.PRIORITY_HIGH);
                }
            }
            Intent open = new Intent(ctx, MainActivity.class);
            open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent tap = PendingIntent.getActivity(ctx, 0, open, Reminders.pendingFlags());
            b.setSmallIcon(android.R.drawable.ic_dialog_info)
                    .setContentTitle(title)
                    .setContentText(text.toString())
                    .setStyle(new Notification.BigTextStyle().bigText(title + "\n" + text))
                    .setAutoCancel(true)
                    .setContentIntent(tap)
                    .setShowWhen(true)
                    .setWhen(System.currentTimeMillis());
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                b.setColor(BRAND_COLOR);
            }
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(id, b.build());
        } catch (Throwable t) {
            Log.e(TAG, "cannot post reminder: " + t);
        }
    }
}
