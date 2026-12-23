package cn.edu.xju.schedule;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.content.Intent;
import android.net.Uri;
import android.net.http.SslCertificate;
import android.net.http.SslError;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.JsResult;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import java.security.MessageDigest;
import java.util.HashMap;
import java.util.Map;

/**
 * Second WebView that loads the XJU jwxt (教务系统) site so the user can log in with the
 * normal web form. "抓取本页" grabs document.documentElement.outerHTML, stores it in
 * CaptureStore, then finishes; MainActivity.onResume pings window.__xjuNativeReturn().
 */
public class JwxtActivity extends Activity {
    public static final String JWXT_URL = "https://jwxt.xju.edu.cn/xjdxjw/";
    /** Off-campus entry: XJU WebVPN (one-stop hall account, no client needed). */
    public static final String WEBVPN_URL = "https://webvpn1.xju.edu.cn/";
    private static final String TAG = "XjuJwxt";
    private static final int STATUS_BAR_COLOR = 0xFF961E19;

    private static final String CAPTURE_JS =
            "(function(){try{"
                    + "function grab(doc,depth,out){"
                    + "if(!doc||depth>4)return;"
                    + "try{var clone=doc.documentElement?doc.documentElement.cloneNode(true):null;"
                    + "if(clone){var junk=clone.querySelectorAll('script,style');"
                    + "for(var k=0;k<junk.length;k++){if(junk[k].parentNode)junk[k].parentNode.removeChild(junk[k]);}"
                    + "var h=clone.outerHTML;if(h&&h.length>40)out.push(h);}"
                    + "else{var h2=doc.body?doc.body.innerHTML:'';if(h2&&h2.length>40)out.push(h2);}}catch(ignore){}"
                    + "if(depth>=4)return;"
                    + "try{var fs=doc.querySelectorAll('iframe,frame');"
                    + "for(var i=0;i<fs.length;i++){try{var fd=fs[i].contentDocument;"
                    + "if(fd&&fd.documentElement)grab(fd,depth+1,out);}catch(ignore){}}}catch(ignore){}"
                    + "}"
                    + "var parts=[];grab(document,0,parts);"
                    + "return parts.join('<!--XJU_IFRAME-->');"
                    + "}catch(e){return '__CAPTURE_ERROR__'+e;}})();";

    /** Collect visible menu/link texts from the page and all same-origin frames. */
    private static final String MENU_JS =
            "(function(){try{"
                    + "var out=[],seen={};"
                    + "function add(t){t=(t||'').replace(/\\s+/g,' ').trim();"
                    + "if(!t||t.length<2||t.length>30)return;if(seen[t])return;seen[t]=1;out.push(t);}"
                    + "function scan(d,depth){if(!d||depth>4)return;"
                    + "try{var es=d.querySelectorAll('a,button,li,[onclick]');"
                    + "for(var i=0;i<es.length;i++){var e=es[i];"
                    + "var t=e.innerText||e.textContent||'';"
                    + "if(/课表|教学|考试|成绩|选课|安排|学生|课程|我的|首页/.test(t))add(t);}}catch(ignore){}"
                    + "try{var fs=d.querySelectorAll('iframe,frame');"
                    + "for(var j=0;j<fs.length;j++){try{scan(fs[j].contentDocument,depth+1);}catch(ignore){}}}catch(ignore){}"
                    + "}"
                    + "scan(document,0);"
                    + "out.sort(function(a,b){function p(s){return /课表/.test(s)?0:/教学/.test(s)?1:/考试/.test(s)?2:3}return p(a)-p(b);});"
                    + "return JSON.stringify(out.slice(0,40));"
                    + "}catch(e){return '[]';}})()";

    private WebView webView;
    private ProgressBar progressBar;
    private Button captureButton;
    private TextView statusText;
    private boolean sslDialogShown;
    private boolean errorDialogShown;
    private final Map<String, String> trustedCertificates = new HashMap<>();

    static boolean campusUrl(String raw) {
        if (!MainActivity.safeHttpUrl(raw)) return false;
        try {
            String host = Uri.parse(raw).getHost();
            if (host == null) return false;
            host = host.toLowerCase();
            return "xju.edu.cn".equals(host) || host.endsWith(".xju.edu.cn");
        } catch (Throwable error) {
            return false;
        }
    }

    private static String certificateFingerprint(SslError error) {
        try {
            Bundle state = SslCertificate.saveState(error.getCertificate());
            byte[] der = state != null ? state.getByteArray("x509-certificate") : null;
            if (der == null || der.length == 0) return null;
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(der);
            StringBuilder out = new StringBuilder();
            for (byte value : digest) {
                if (out.length() > 0) out.append(':');
                out.append(String.format("%02X", value & 0xff));
            }
            return out.toString();
        } catch (Throwable errorReadingCertificate) {
            return null;
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_jwxt);
        getWindow().setStatusBarColor(STATUS_BAR_COLOR);
        getWindow().setNavigationBarColor(0xFF6E1414);
        CaptureStore.get().attach(this);

        webView = findViewById(R.id.jwxt_webview);
        progressBar = findViewById(R.id.jwxt_progress);
        captureButton = findViewById(R.id.btn_capture);
        statusText = findViewById(R.id.jwxt_status);
        Button closeButton = findViewById(R.id.btn_close);
        Button webVpnButton = findViewById(R.id.btn_webvpn);
        Button findButton = findViewById(R.id.btn_find);

        WebViewSetup.apply(webView);
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                if (campusUrl(url)) return false;
                if (MainActivity.safeHttpUrl(url)) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                    } catch (Throwable error) {
                        Toast.makeText(JwxtActivity.this, "没有可打开此链接的应用", Toast.LENGTH_LONG).show();
                    }
                }
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                errorDialogShown = false;
                if (statusText != null) {
                    statusText.setText(getString(R.string.jwxt_loading));
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (progressBar != null) {
                    progressBar.setVisibility(View.GONE);
                }
                if (statusText != null) {
                    statusText.setText(url);
                }
            }

            /**
             * XJU uses a WoTrus certificate that many Android builds do not trust.
             * Without this override the default behaviour cancels the request and the
             * page stays blank, which looks exactly like "教务系统加载不进去".
             * We explain the risk and let the user decide; we never proceed silently.
             */
            @Override
            public void onReceivedSslError(WebView view, final SslErrorHandler handler, SslError error) {
                String detail = sslErrorText(error != null ? error.getPrimaryError() : SslError.SSL_INVALID);
                final String failedUrl = error != null ? error.getUrl() : view.getUrl();
                final String failedHost = hostOf(failedUrl);
                final String fingerprint = certificateFingerprint(error);
                Log.w(TAG, "SSL error " + detail + " for " + failedHost);
                if (failedHost == null || fingerprint == null || !campusUrl(failedUrl)) {
                    handler.cancel();
                    Toast.makeText(JwxtActivity.this, "无法核实校园站点的证书指纹，已取消", Toast.LENGTH_LONG).show();
                    return;
                }
                // 只信任用户在本次会话中接受的同一域名、同一证书；换证书必须重新确认。
                if (fingerprint.equals(trustedCertificates.get(failedHost))) {
                    handler.proceed();
                    return;
                }
                if (sslDialogShown || isFinishing()) {
                    handler.cancel();
                    return;
                }
                sslDialogShown = true;
                new AlertDialog.Builder(JwxtActivity.this)
                        .setTitle(R.string.ssl_title)
                        .setMessage(getString(R.string.ssl_message, detail, failedUrl)
                                + "\n\n证书 SHA-256：\n" + fingerprint)
                        .setCancelable(false)
                        .setPositiveButton(R.string.ssl_continue, new DialogInterface.OnClickListener() {
                            @Override
                            public void onClick(DialogInterface dialog, int which) {
                                Log.w(TAG, "User accepted one certificate for " + failedHost);
                                trustedCertificates.put(failedHost, fingerprint);
                                handler.proceed();
                            }
                        })
                        .setNegativeButton(R.string.ssl_cancel, new DialogInterface.OnClickListener() {
                            @Override
                            public void onClick(DialogInterface dialog, int which) {
                                sslDialogShown = false;
                                trustedCertificates.remove(failedHost);
                                handler.cancel();
                            }
                        })
                        .show();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request == null || !request.isForMainFrame()) {
                    return;
                }
                String desc = error != null
                        ? (error.getErrorCode() + " " + error.getDescription())
                        : "未知错误";
                showLoadError(desc);
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request,
                                            WebResourceResponse errorResponse) {
                if (request == null || !request.isForMainFrame() || errorResponse == null) {
                    return;
                }
                int code = errorResponse.getStatusCode();
                if (code >= 400) {
                    showLoadError("HTTP " + code);
                }
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                if (progressBar == null) {
                    return;
                }
                progressBar.setProgress(newProgress);
                progressBar.setVisibility(newProgress >= 100 ? View.GONE : View.VISIBLE);
            }

            @Override
            public boolean onJsAlert(WebView view, String url, String message, final JsResult result) {
                new AlertDialog.Builder(JwxtActivity.this)
                        .setMessage(message)
                        .setCancelable(false)
                        .setPositiveButton(android.R.string.ok, new DialogInterface.OnClickListener() {
                            @Override
                            public void onClick(DialogInterface dialog, int which) {
                                result.confirm();
                            }
                        })
                        .show();
                return true;
            }

            @Override
            public boolean onJsConfirm(WebView view, String url, String message, final JsResult result) {
                new AlertDialog.Builder(JwxtActivity.this)
                        .setMessage(message)
                        .setCancelable(false)
                        .setPositiveButton(android.R.string.ok, new DialogInterface.OnClickListener() {
                            @Override
                            public void onClick(DialogInterface dialog, int which) {
                                result.confirm();
                            }
                        })
                        .setNegativeButton(android.R.string.cancel, new DialogInterface.OnClickListener() {
                            @Override
                            public void onClick(DialogInterface dialog, int which) {
                                result.cancel();
                            }
                        })
                        .show();
                return true;
            }
        });
        webView.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(String url, String userAgent, String contentDisposition,
                                        String mimeType, long contentLength) {
                Toast.makeText(JwxtActivity.this, "教务系统不支持在应用内下载文件", Toast.LENGTH_SHORT).show();
            }
        });

        captureButton.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                captureCurrentPage();
            }
        });
        findButton.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                showPageEntries();
            }
        });
        closeButton.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                finish();
            }
        });
        webVpnButton.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                // 不同 WebVPN 主机分别校验并绑定证书指纹。
                sslDialogShown = false;
                errorDialogShown = false;
                if (statusText != null) {
                    statusText.setText(getString(R.string.webvpn_loading));
                }
                webView.loadUrl(WEBVPN_URL);
            }
        });

        webView.loadUrl(JWXT_URL);
        Log.i(TAG, "JwxtActivity created, loading " + JWXT_URL);
    }

    /** Shows a chooser with the menu/link texts found on the current page and frames. */
    private void showPageEntries() {
        if (webView == null) {
            return;
        }
        webView.evaluateJavascript(MENU_JS, value -> {
            String json = decodeJsString(value);
            org.json.JSONArray arr;
            try {
                arr = new org.json.JSONArray(json == null ? "[]" : json);
            } catch (Exception e) {
                Toast.makeText(JwxtActivity.this, "页面入口解析失败", Toast.LENGTH_SHORT).show();
                return;
            }
            if (arr.length() == 0) {
                new AlertDialog.Builder(JwxtActivity.this)
                        .setTitle("没找到文字入口")
                        .setMessage("当前页和 iframe 里没有可点击的「课表/教学安排」文字菜单。请把教务系统页面截图发给开发者，或在电脑上登录后另存课表 HTML 导入。")
                        .setPositiveButton(android.R.string.ok, null)
                        .show();
                return;
            }
            final String[] items = new String[arr.length()];
            for (int i = 0; i < arr.length(); i++) {
                items[i] = arr.optString(i, "");
            }
            new AlertDialog.Builder(JwxtActivity.this)
                    .setTitle("页面入口（点一下进入）")
                    .setItems(items, (dialog, which) -> clickEntry(items[which]))
                    .setNegativeButton(R.string.close, null)
                    .show();
        });
    }

    /** Clicks an element whose visible text equals the selected menu entry. */
    private void clickEntry(final String text) {
        if (webView == null || text == null) {
            return;
        }
        String js = "(function(){try{"
                + "var t=" + org.json.JSONObject.quote(text) + ";"
                + "function scan(d,depth){if(!d||depth>4)return false;"
                + "try{var es=d.querySelectorAll('a,button,li,[onclick]');"
                + "for(var i=0;i<es.length;i++){var e=es[i];"
                + "var x=(e.innerText||e.textContent||'').replace(/\\s+/g,' ').trim();"
                + "if(x===t){e.click();return true;}}}catch(ignore){}"
                + "try{var fs=d.querySelectorAll('iframe,frame');"
                + "for(var j=0;j<fs.length;j++){try{if(scan(fs[j].contentDocument,depth+1))return true;}catch(ignore){}}}catch(ignore){}"
                + "return false;}"
                + "return scan(document,0)?'OK':'NO';"
                + "}catch(e){return 'ERR'+e;}})()";
        webView.evaluateJavascript(js, value -> {
            String r = decodeJsString(value);
            if ("OK".equals(r)) {
                Toast.makeText(JwxtActivity.this,
                        "已点击「" + text + "」，等页面加载后点「抓取本页」", Toast.LENGTH_LONG).show();
            } else {
                Toast.makeText(JwxtActivity.this,
                        "没点中这个入口，请手动点击页面上的「" + text + "」", Toast.LENGTH_LONG).show();
            }
        });
    }

    /**
     * evaluateJavascript("...outerHTML") returns a JSON-encoded string. We store it and
     * finish; the HTML never travels back through the main WebView.
     */
    private void captureCurrentPage() {
        if (webView == null) {
            return;
        }
        final String currentUrl = webView.getUrl();
        if (!campusUrl(currentUrl)) {
            Toast.makeText(this, "只允许抓取新疆大学校园站点页面", Toast.LENGTH_LONG).show();
            return;
        }
        captureButton.setEnabled(false);
        captureButton.setText(R.string.capture_page_working);
        webView.evaluateJavascript(CAPTURE_JS, value -> {
            captureButton.setEnabled(true);
            captureButton.setText(R.string.capture_page);
            String html = decodeJsString(value);
            if (html == null || html.trim().length() == 0) {
                Toast.makeText(JwxtActivity.this, R.string.capture_empty, Toast.LENGTH_LONG).show();
                return;
            }
            if (html.startsWith("__CAPTURE_ERROR__")) {
                Toast.makeText(JwxtActivity.this,
                        "抓取脚本出错: " + html.substring("__CAPTURE_ERROR__".length()),
                        Toast.LENGTH_LONG).show();
                return;
            }
            byte[] htmlBytes = html.getBytes(java.nio.charset.StandardCharsets.UTF_8);
            if (htmlBytes.length > 5 * 1024 * 1024) {
                Toast.makeText(JwxtActivity.this, "页面超过 5 MB，已拒绝抓取", Toast.LENGTH_LONG).show();
                return;
            }
            CaptureStore.get().save(currentUrl, html);
            int kb = Math.max(1, htmlBytes.length / 1024);
            Toast.makeText(JwxtActivity.this,
                    "已抓取 " + kb + " KB 页面，正在返回主界面", Toast.LENGTH_SHORT).show();
            finish();
        });
    }

    /** Turns the JSON string literal returned by evaluateJavascript back into plain text. */
    private static String decodeJsString(String value) {
        if (value == null) {
            return null;
        }
        String v = value.trim();
        if (v.length() == 0 || "null".equals(v)) {
            return null;
        }
        try {
            Object parsed = new org.json.JSONTokener(v).nextValue();
            if (parsed instanceof String) {
                return (String) parsed;
            }
            if (parsed == null) {
                return null;
            }
            return parsed.toString();
        } catch (Throwable t) {
            Log.w(TAG, "JSONTokener failed, falling back to manual unescape", t);
        }
        if (v.length() >= 2 && v.charAt(0) == '"' && v.charAt(v.length() - 1) == '"') {
            return unescapeJson(v.substring(1, v.length() - 1));
        }
        return v;
    }

    private static String unescapeJson(String s) {
        StringBuilder sb = new StringBuilder(s.length());
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c != '\\' || i + 1 >= s.length()) {
                sb.append(c);
                continue;
            }
            char n = s.charAt(++i);
            switch (n) {
                case 'n':
                    sb.append('\n');
                    break;
                case 'r':
                    sb.append('\r');
                    break;
                case 't':
                    sb.append('\t');
                    break;
                case 'b':
                    sb.append('\b');
                    break;
                case 'f':
                    sb.append('\f');
                    break;
                case 'u':
                    if (i + 4 < s.length()) {
                        try {
                            sb.append((char) Integer.parseInt(s.substring(i + 1, i + 5), 16));
                            i += 4;
                        } catch (NumberFormatException ignored) {
                            sb.append('u');
                        }
                    } else {
                        sb.append('u');
                    }
                    break;
                default:
                    sb.append(n);
            }
        }
        return sb.toString();
    }

    private static String hostOf(String url) {
        if (url == null) {
            return null;
        }
        try {
            return Uri.parse(url).getHost();
        } catch (Throwable ignored) {
            return null;
        }
    }

    /** Human-readable Android SSL error code, so the dialog can explain what failed. */
    private static String sslErrorText(int code) {
        switch (code) {
            case SslError.SSL_NOTYETVALID:
                return "证书尚未生效";
            case SslError.SSL_EXPIRED:
                return "证书已过期";
            case SslError.SSL_IDMISMATCH:
                return "证书域名不匹配";
            case SslError.SSL_UNTRUSTED:
                return "系统不信任该证书颁发机构（可能是 WoTrus）";
            case SslError.SSL_DATE_INVALID:
                return "设备日期/时间不正确";
            case SslError.SSL_INVALID:
                return "证书内容无效";
            default:
                return "未知证书错误（代码 " + code + "）";
        }
    }

    /** Shows the real failure instead of leaving the user with a blank white page. */
    private void showLoadError(String description) {
        final String url = webView != null && webView.getUrl() != null
                ? webView.getUrl() : JWXT_URL;
        Log.e(TAG, "Load failed: " + description + " @ " + url);
        if (statusText != null) {
            statusText.setText("加载失败：" + description);
        }
        if (errorDialogShown || isFinishing()) {
            return;
        }
        errorDialogShown = true;
        new AlertDialog.Builder(JwxtActivity.this)
                .setTitle(R.string.load_error_title)
                .setMessage(getString(R.string.load_error_message, description, url))
                .setCancelable(true)
                .setPositiveButton(R.string.retry, new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface dialog, int which) {
                        errorDialogShown = false;
                        if (webView != null) {
                            webView.reload();
                        }
                    }
                })
                .setNeutralButton(R.string.open_in_browser, new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface dialog, int which) {
                        openInBrowser(url);
                    }
                })
                .setNegativeButton(R.string.close, null)
                .show();
    }

    private void openInBrowser(String url) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            startActivity(intent);
        } catch (Throwable t) {
            Log.w(TAG, "No browser available", t);
            Toast.makeText(this, "没有可用的浏览器", Toast.LENGTH_LONG).show();
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        finish();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            webView.onResume();
        }
    }

    @Override
    protected void onPause() {
        if (webView != null) {
            webView.onPause();
        }
        CookieManager.getInstance().flush();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            ViewGroup parent = (ViewGroup) webView.getParent();
            if (parent != null) {
                parent.removeView(webView);
            }
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
