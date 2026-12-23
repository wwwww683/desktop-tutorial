package cn.edu.xju.schedule;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

/** 重启后把上课提醒重新排一遍（闹钟不会跨重启存活）。 */
public class ReminderBootReceiver extends BroadcastReceiver {

    private static final String TAG = "XjuReminderBoot";

    @Override
    public void onReceive(Context ctx, Intent intent) {
        if (ctx == null || intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action)
                && !"android.intent.action.QUICKBOOT_POWERON".equals(action)) {
            return;
        }
        try {
            Reminders.reschedule(ctx);
        } catch (Throwable t) {
            Log.w(TAG, "reschedule after boot failed: " + t);
        }
    }
}
