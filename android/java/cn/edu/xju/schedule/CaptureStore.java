package cn.edu.xju.schedule;

import android.content.Context;
import android.util.Log;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

/**
 * Holds the last page captured from the jwxt WebView.
 *
 * Capture HTML is typically a few hundred KB, so it is passed to JS as a JSON string only
 * when the page explicitly calls takeCapture(). The store also mirrors the payload to
 * files/jwxt_capture.json so a process restart does not silently lose a capture.
 */
public final class CaptureStore {
    private static final String TAG = "XjuCapture";
    private static final String FILE_NAME = "jwxt_capture.json";
    private static final CaptureStore INSTANCE = new CaptureStore();

    private String html;
    private String url = "";
    private long ts;
    private File dir;
    private boolean loaded;

    private CaptureStore() {
    }

    public static CaptureStore get() {
        return INSTANCE;
    }

    public synchronized void attach(Context context) {
        if (dir == null && context != null) {
            dir = new File(context.getApplicationContext().getFilesDir(), FILE_NAME);
            loadFromDisk();
        }
    }

    public synchronized boolean has() {
        return html != null && html.length() > 0;
    }

    public synchronized void save(String pageUrl, String pageHtml) {
        String safeHtml = pageHtml == null ? "" : pageHtml;
        if (!JwxtActivity.campusUrl(pageUrl)
                || safeHtml.getBytes(StandardCharsets.UTF_8).length > 5 * 1024 * 1024) {
            Log.w(TAG, "rejected non-campus or oversized capture");
            return;
        }
        url = pageUrl;
        ts = System.currentTimeMillis();
        html = safeHtml;
        persist();
        Log.i(TAG, "captured " + html.length() + " chars from " + url);
    }

    /** Returns {"url":..,"html":..,"ts":..} and clears the store; empty string when nothing pending. */
    public synchronized String takeJson() {
        if (!has()) {
            return "";
        }
        String payload;
        try {
            JSONObject o = new JSONObject();
            o.put("url", url);
            o.put("html", html);
            o.put("ts", ts);
            payload = o.toString();
        } catch (Throwable t) {
            Log.e(TAG, "cannot build capture json", t);
            payload = "";
        }
        clearLocked();
        return payload;
    }

    /** Small metadata probe: {"has":true,"url":..,"ts":..,"bytes":N}; never returns the HTML. */
    public synchronized String metaJson() {
        try {
            JSONObject o = new JSONObject();
            o.put("has", has());
            o.put("url", url == null ? "" : url);
            o.put("ts", ts);
            o.put("bytes", html == null ? 0 : html.getBytes(StandardCharsets.UTF_8).length);
            return o.toString();
        } catch (Throwable t) {
            return "{\"has\":false}";
        }
    }

    public synchronized void clear() {
        clearLocked();
    }

    private void clearLocked() {
        html = null;
        url = "";
        ts = 0L;
        loaded = true;
        if (dir != null && dir.exists() && !dir.delete()) {
            Log.w(TAG, "cannot delete " + dir);
        }
    }

    private void persist() {
        if (dir == null) {
            return;
        }
        FileOutputStream out = null;
        try {
            JSONObject o = new JSONObject();
            o.put("url", url);
            o.put("html", html);
            o.put("ts", ts);
            out = new FileOutputStream(dir);
            out.write(o.toString().getBytes(StandardCharsets.UTF_8));
            out.flush();
        } catch (Throwable t) {
            Log.w(TAG, "cannot persist capture", t);
        } finally {
            if (out != null) {
                try {
                    out.close();
                } catch (Throwable ignored) {
                }
            }
        }
    }

    private void loadFromDisk() {
        if (loaded || dir == null) {
            return;
        }
        loaded = true;
        if (!dir.exists()) {
            return;
        }
        if (dir.length() > 6 * 1024 * 1024) {
            Log.w(TAG, "rejected oversized persisted capture");
            return;
        }
        FileInputStream in = null;
        try {
            in = new FileInputStream(dir);
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] chunk = new byte[8192];
            int n;
            while ((n = in.read(chunk)) > 0) {
                buf.write(chunk, 0, n);
            }
            JSONObject o = new JSONObject(new String(buf.toByteArray(), StandardCharsets.UTF_8));
            String restoredHtml = o.optString("html", null);
            String restoredUrl = o.optString("url", "");
            if (!JwxtActivity.campusUrl(restoredUrl) || restoredHtml == null
                    || restoredHtml.getBytes(StandardCharsets.UTF_8).length > 5 * 1024 * 1024) {
                throw new IllegalArgumentException("invalid persisted capture");
            }
            html = restoredHtml;
            url = restoredUrl;
            ts = o.optLong("ts", 0L);
            Log.i(TAG, "restored capture from disk, " + html.length() + " chars");
        } catch (Throwable t) {
            Log.w(TAG, "cannot restore capture", t);
            html = null;
        } finally {
            if (in != null) {
                try {
                    in.close();
                } catch (Throwable ignored) {
                }
            }
        }
    }
}
