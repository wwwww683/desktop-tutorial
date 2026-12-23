package cn.edu.xju.schedule;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Base64;
import android.util.Log;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.ValueCallback;
import android.widget.ProgressBar;
import android.widget.Toast;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;

/**
 * Main shell: a full-screen WebView that loads file:///android_asset/www/index.html.
 *
 * JS bridge contract (window.AndroidBridge):
 *   void    openJwxt()      -> opens JwxtActivity (jwxt.xju.edu.cn)
 *   boolean hasCapture()    -> true when a page capture is pending
 *   String  takeCapture()   -> {"url","html","ts"} JSON, then clears the store
 *   void    clearCapture()  -> drops any pending capture
 *   String  getVersion()    -> versionName ("1.0.0")
 *   void    setReminders(String json) -> 安排上课提醒（AlarmManager）
 *   void    clearReminders()          -> 取消全部上课提醒
 *   void    saveImage(String dataUrl) -> 把 PNG 存进相册
 * Extras: getCaptureMeta(), toast(String).
 */
public class MainActivity extends Activity {
    private static final String TAG = "XjuSchedule";
    private static final String START_URL = "file:///android_asset/www/index.html";
    private static final int LIGHT_BAR_COLOR = 0xFFF2F2F7;
    private static final int DARK_BAR_COLOR = 0xFF000000;
    private static final String VERSION_FALLBACK = "1.9.5";
    private static final String UI_PREFS = "xju_ui";
    private static final String THEME_KEY = "theme";
    private static final int REQ_FILE_CHOOSER = 1001;
    private static final int REQ_NOTIFICATIONS = 1002;

    private WebView webView;
    private ProgressBar progressBar;
    private volatile boolean pageReady = false;
    /** 网页里有弹层打开时置 true，返回键先交给网页处理。 */
    private volatile boolean overlayOpen = false;
    private ValueCallback<Uri[]> filePathCallback;

    static boolean safeHttpUrl(String raw) {
        if (raw == null || raw.length() > 2048) return false;
        try {
            Uri uri = Uri.parse(raw);
            String scheme = uri.getScheme();
            String host = uri.getHost();
            return ("https".equalsIgnoreCase(scheme) || "http".equalsIgnoreCase(scheme))
                    && host != null && host.length() > 0 && uri.getUserInfo() == null;
        } catch (Throwable error) {
            return false;
        }
    }

    private boolean openExternalUrl(final String raw) {
        if (!safeHttpUrl(raw)) return false;
        runOnUiThread(new Runnable() {
            @Override public void run() {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(raw)));
                } catch (Throwable error) {
                    Toast.makeText(MainActivity.this, "没有可打开此链接的应用", Toast.LENGTH_LONG).show();
                }
            }
        });
        return true;
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);
        // 冷启动先按上次的主题铺底色，深色模式不再闪一下白屏。
        boolean startDark = "dark".equals(getSharedPreferences(UI_PREFS, MODE_PRIVATE).getString(THEME_KEY, "light"));
        int startColor = startDark ? DARK_BAR_COLOR : LIGHT_BAR_COLOR;
        getWindow().getDecorView().setBackgroundColor(startColor);
        applyThemeBars(startDark ? "dark" : "light");
        CaptureStore.get().attach(this);
        Reminders.ensureChannel(this);
        requestNotificationPermission();

        webView = findViewById(R.id.webview);
        progressBar = findViewById(R.id.progress);
        progressBar.setVisibility(View.VISIBLE);

        WebViewSetup.apply(webView);
        webView.setBackgroundColor(startColor);
        webView.addJavascriptInterface(new Bridge(), "AndroidBridge");
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                pageReady = true;
                progressBar.setVisibility(View.GONE);
                notifyNativeReturn();
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                if (START_URL.equals(url)) {
                    return false;
                }
                if (safeHttpUrl(url)) {
                    openExternalUrl(url);
                } else if (url != null) {
                    Log.w(TAG, "blocked non-local or unsafe navigation");
                }
                return true;
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                if (progressBar == null) {
                    return;
                }
                if (newProgress >= 100) {
                    progressBar.setVisibility(View.GONE);
                } else {
                    progressBar.setVisibility(View.VISIBLE);
                    progressBar.setProgress(newProgress);
                }
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             WebChromeClient.FileChooserParams params) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                try {
                    startActivityForResult(params.createIntent(), REQ_FILE_CHOOSER);
                } catch (Exception e) {
                    filePathCallback = null;
                    Toast.makeText(MainActivity.this, "无法打开文件选择器", Toast.LENGTH_SHORT).show();
                    return false;
                }
                return true;
            }
        });

        webView.loadUrl(START_URL);
        Log.i(TAG, "MainActivity created, loading " + START_URL);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQ_FILE_CHOOSER) {
            return;
        }
        if (filePathCallback == null) {
            return;
        }
        Uri[] results = null;
        if (resultCode == RESULT_OK && data != null) {
            ClipData clip = data.getClipData();
            if (clip != null && clip.getItemCount() > 0) {
                results = new Uri[clip.getItemCount()];
                for (int i = 0; i < clip.getItemCount(); i++) {
                    results[i] = clip.getItemAt(i).getUri();
                }
            } else if (data.getData() != null) {
                results = new Uri[]{data.getData()};
            }
        }
        filePathCallback.onReceiveValue(results);
        filePathCallback = null;
    }

    /** Ping the page after returning from JwxtActivity so it can pull a fresh capture. */
    private void notifyNativeReturn() {
        if (webView == null || !pageReady) {
            return;
        }
        // HTML can be hundreds of KB, so we never push it into the page here.
        // The page pulls it synchronously via AndroidBridge.hasCapture()/takeCapture().
        final String js = "(function(){try{if(typeof window.__xjuNativeReturn==='function'){"
                + "window.__xjuNativeReturn();}}catch(e){}})();";
        webView.evaluateJavascript(js, null);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            webView.onResume();
        }
        notifyNativeReturn();
    }

    @Override
    protected void onPause() {
        if (webView != null) {
            webView.onPause();
        }
        super.onPause();
    }

    @Override
    public void onBackPressed() {
        // 弹层（日程/成绩/设置…）开着时，返回键先关弹层：
        // 单页应用没有浏览历史，否则按一下就直接退出 App。
        if (overlayOpen && webView != null) {
            overlayOpen = false;
            webView.evaluateJavascript("window.__xjuBack && window.__xjuBack()", null);
            return;
        }
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.removeJavascriptInterface("AndroidBridge");
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    /** Cream status/navigation bars need dark icons, otherwise they vanish into the paper colour. */
    private void applyLightSystemBars() {
        try {
            View decor = getWindow().getDecorView();
            int flags = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            }
            decor.setSystemUiVisibility(flags);
        } catch (Throwable t) {
            Log.w(TAG, "cannot set light system bars: " + t);
        }
    }

    /** Keep Android chrome aligned with the WebView theme. */
    /** 读系统 uiMode：夜间就是深色。 */
    private boolean isSystemDarkNow() {
        try {
            Configuration config = getResources().getConfiguration();
            return (config.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        } catch (Throwable t) {
            return false;
        }
    }

    /** 系统切深浅色时不会重建 Activity（manifest 声明了 uiMode），主动通知网页。 */
    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        final WebView view = webView;
        if (view == null) return;
        view.post(new Runnable() {
            @Override
            public void run() {
                try {
                    view.evaluateJavascript("window.__xjuSystemTheme && window.__xjuSystemTheme()", null);
                } catch (Throwable t) {
                    Log.w(TAG, "cannot notify system theme change", t);
                }
            }
        });
    }

    private void applyThemeBars(String theme) {
        boolean dark = "dark".equals(theme);
        int color = dark ? DARK_BAR_COLOR : LIGHT_BAR_COLOR;
        getSharedPreferences(UI_PREFS, MODE_PRIVATE).edit().putString(THEME_KEY, dark ? "dark" : "light").apply();
        getWindow().setStatusBarColor(color);
        getWindow().setNavigationBarColor(color);
        if (dark) {
            getWindow().getDecorView().setSystemUiVisibility(0);
        } else {
            applyLightSystemBars();
        }
    }

    /** Android 13+ 需要运行时授权才能发通知。 */
    private void requestNotificationPermission() {
        if (Build.VERSION.SDK_INT < 33) return;
        try {
            if (checkSelfPermission("android.permission.POST_NOTIFICATIONS") == android.content.pm.PackageManager.PERMISSION_GRANTED) return;
            requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, REQ_NOTIFICATIONS);
        } catch (Throwable t) {
            Log.w(TAG, "cannot request notification permission: " + t);
        }
    }

    private String appVersion() {
        try {
            PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            if (info.versionName != null && info.versionName.length() > 0) {
                return info.versionName;
            }
        } catch (Throwable t) {
            Log.w(TAG, "cannot read versionName: " + t);
        }
        return VERSION_FALLBACK;
    }

    /** Methods exposed to JavaScript as window.AndroidBridge. Called on a binder thread. */
    private final class Bridge {
        @JavascriptInterface
        public void setOverlay(boolean open) {
            overlayOpen = open;
        }

        @JavascriptInterface
        public void openJwxt() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        startActivity(new Intent(MainActivity.this, JwxtActivity.class));
                    } catch (Throwable t) {
                        Log.e(TAG, "cannot open JwxtActivity", t);
                        Toast.makeText(MainActivity.this, "无法打开教务系统页面", Toast.LENGTH_SHORT).show();
                    }
                }
            });
        }

        @JavascriptInterface
        public boolean hasCapture() {
            return CaptureStore.get().has();
        }

        @JavascriptInterface
        public String takeCapture() {
            return CaptureStore.get().takeJson();
        }

        @JavascriptInterface
        public String getCaptureMeta() {
            return CaptureStore.get().metaJson();
        }

        @JavascriptInterface
        public void clearCapture() {
            CaptureStore.get().clear();
        }

        @JavascriptInterface
        public String getVersion() {
            return appVersion();
        }

        /** 系统当前是不是深色。壳用了 Light 主题，WebView 的 prefers-color-scheme
         *  永远报 light，所以「跟随系统」必须由原生告诉网页。 */
        @JavascriptInterface
        public boolean isSystemDark() {
            return isSystemDarkNow();
        }

        /* ---- C 核心（可选）----
           打包了 libxju_core.so 就走 C 算，没打包就返回空/哨兵值，
           网页侧 store.js 会退回原来的 JS 实现。 */
        @JavascriptInterface
        public boolean coreAvailable() {
            return NativeCore.available();
        }

        @JavascriptInterface
        public String coreVersion() {
            if (!NativeCore.available()) return "";
            try {
                return NativeCore.version();
            } catch (Throwable t) {
                Log.w(TAG, "coreVersion failed", t);
                return "";
            }
        }

        @JavascriptInterface
        public String coreStats(String gradesJson) {
            if (!NativeCore.available() || gradesJson == null) return null;
            try {
                return NativeCore.nativeStatsJson(gradesJson);
            } catch (Throwable t) {
                Log.w(TAG, "coreStats failed", t);
                return null;
            }
        }

        @JavascriptInterface
        public double corePoint(double score) {
            if (!NativeCore.available()) return -1d;
            try {
                return NativeCore.nativePoint(score);
            } catch (Throwable t) {
                Log.w(TAG, "corePoint failed", t);
                return -1d;
            }
        }

        @JavascriptInterface
        public boolean openExternal(String raw) {
            return openExternalUrl(raw);
        }

        @JavascriptInterface
        public String readAppResource(String name) {
            final String asset;
            final int limit;
            if ("wllama-js".equals(name)) {
                asset = "www/vendor/wllama/index.min.js";
                limit = 256 * 1024;
            } else if ("wllama-wasm".equals(name)) {
                asset = "www/vendor/wllama/wllama.wasm";
                limit = 12 * 1024 * 1024;
            } else {
                return null;
            }
            try {
                InputStream input = getAssets().open(asset);
                ByteArrayOutputStream output = new ByteArrayOutputStream();
                byte[] buffer = new byte[8192];
                int total = 0, count;
                while ((count = input.read(buffer)) != -1) {
                    total += count;
                    if (total > limit) {
                        input.close();
                        return null;
                    }
                    output.write(buffer, 0, count);
                }
                input.close();
                return Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP);
            } catch (Throwable error) {
                Log.e(TAG, "cannot read allowlisted app resource", error);
                return null;
            }
        }

        @JavascriptInterface
        public void setTheme(final String theme) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    applyThemeBars("dark".equals(theme) ? "dark" : "light");
                }
            });
        }

        @JavascriptInterface
        public void setReminders(String json) {
            Reminders.apply(MainActivity.this, json);
        }

        @JavascriptInterface
        public void clearReminders() {
            Reminders.apply(MainActivity.this, "[]");
        }

        @JavascriptInterface
        public void saveImage(final String dataUrl) {
            final String path = ImageSaver.save(MainActivity.this, dataUrl);
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    boolean ok = path != null && !path.isEmpty();
                    Toast.makeText(MainActivity.this, ok ? "课表图片已存到相册" : "图片保存失败", Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void toast(final String message) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    String text = String.valueOf(message == null ? "" : message);
                    if (text.length() > 200) text = text.substring(0, 200);
                    Toast.makeText(MainActivity.this, text, Toast.LENGTH_SHORT).show();
                }
            });
        }
    }
}
