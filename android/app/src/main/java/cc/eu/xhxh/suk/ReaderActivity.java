package cc.eu.xhxh.suk;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.HashMap;
import java.util.Map;

/** A local, packaged reader. Only JSON, Atom, article data and images come from the network. */
public final class ReaderActivity extends Activity {
    private static final String HOST = "www.xhxh.eu.cc";
    private static final String ROOT = "/__suk_reader__/";
    private static final String ENTRY = "https://" + HOST + ROOT + "index.html";
    private static final String POLICY = "default-src 'none'; "
            + "script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; "
            + "img-src 'self' https: data:; connect-src 'self' https://geeked-cn.github.io; "
            + "object-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'";
    private WebView web;
    private FrameLayout frame;
    private ReaderUpdates updates;
    private boolean isDark;

    @Override @SuppressLint("SetJavaScriptEnabled")
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        updates = ReaderUpdates.get(this);
        frame = new FrameLayout(this);
        web = new WebView(this);
        frame.addView(web, new FrameLayout.LayoutParams(-1, -1));
        setContentView(frame);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            frame.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets edges = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(edges.left, edges.top, edges.right, edges.bottom);
                return WindowInsets.CONSUMED;
            });
            frame.requestApplyInsets();
        }
        applyBars(systemDark());
        WebSettings settings = web.getSettings();
        settings.setDomStorageEnabled(true);
        settings.setJavaScriptEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setUserAgentString(settings.getUserAgentString() + " SukReader/Android");
        if (Build.VERSION.SDK_INT >= 33) settings.setAlgorithmicDarkeningAllowed(false);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setWebViewClient(new ReaderClient());
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::readerBack);
        }
        web.loadUrl(ENTRY);
    }

    private boolean systemDark() {
        return (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES;
    }

    @SuppressWarnings("deprecation")
    private void applyBars(boolean dark) {
        isDark = dark;
        int color = Color.parseColor(dark ? "#141A19" : "#F9FAF7");
        frame.setBackgroundColor(color);
        web.setBackgroundColor(color);
        getWindow().setStatusBarColor(color);
        getWindow().setNavigationBarColor(color);
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController controller = getWindow().getInsetsController();
            int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                    | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            if (controller != null) controller.setSystemBarsAppearance(dark ? 0 : light, light);
        } else {
            getWindow().getDecorView().setSystemUiVisibility(dark ? 0 :
                    View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        }
    }

    private void notifyJs(String call) {
        if (web != null) web.evaluateJavascript("window.SukApp && window.SukApp." + call, null);
    }

    void showUpdate(String state) {
        notifyJs("update(" + state + ")");
    }

    @Override public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        notifyJs("systemTheme(" + systemDark() + ")");
    }

    @Override protected void onPause() {
        updates.pause(this);
        notifyJs("visibility(false)");
        web.onPause();
        super.onPause();
    }

    @Override protected void onResume() {
        super.onResume();
        web.onResume();
        notifyJs("visibility(true)");
        updates.resume(this);
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        updates.result(this, requestCode);
    }

    @Override protected void onDestroy() {
        frame.removeView(web);
        web.destroy();
        web = null;
        super.onDestroy();
    }

    private void readerBack() {
        web.evaluateJavascript("Boolean(window.SukApp && window.SukApp.back())", result -> {
            if (!"true".equals(result) && !isFinishing()) finish();
        });
    }

    @Override @SuppressWarnings("deprecation")
    public void onBackPressed() { readerBack(); }

    private static boolean sameSite(Uri url) {
        return "https".equals(url.getScheme()) && HOST.equals(url.getAuthority());
    }

    private void launch(Intent intent) {
        try { startActivity(intent); }
        catch (ActivityNotFoundException error) {
            Toast.makeText(this, "没有找到可以打开此链接的应用", Toast.LENGTH_SHORT).show();
        }
    }

    private static WebResourceResponse missing() {
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", null,
                new ByteArrayInputStream(new byte[0]));
    }

    private static String contentType(String name) {
        if (name.endsWith(".html")) return "text/html";
        if (name.endsWith(".js")) return "application/javascript";
        if (name.endsWith(".css")) return "text/css";
        if (name.endsWith(".json")) return "application/json";
        if (name.endsWith(".svg")) return "image/svg+xml";
        if (name.endsWith(".webp")) return "image/webp";
        if (name.endsWith(".woff2")) return "font/woff2";
        return "text/plain";
    }

    private final class ReaderClient extends WebViewClient {
        @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            String path = uri.getPath();
            if (!sameSite(uri) || path == null || !path.startsWith(ROOT)) {
                // The visible document is always the packaged entry point. No remote page receives a native bridge.
                return request.isForMainFrame() ? missing() : null;
            }
            String file = path.substring(ROOT.length());
            if (!file.matches("(img/)?[a-zA-Z0-9_.-]+") || file.contains("..")
                    || (request.isForMainFrame() && !"index.html".equals(file))) return missing();
            Map<String, String> headers = new HashMap<>();
            headers.put("Content-Security-Policy", POLICY);
            headers.put("Cache-Control", "no-store");
            headers.put("X-Content-Type-Options", "nosniff");
            headers.put("Referrer-Policy", "no-referrer");
            try {
                String type = contentType(file);
                String encoding = type.startsWith("image/") || type.startsWith("font/") ? null : "UTF-8";
                return new WebResourceResponse(type, encoding, 200, "OK", headers,
                        getAssets().open("web/" + file));
            } catch (IOException error) { return missing(); }
        }

        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (!request.isForMainFrame()) return true;
            if ("suk-reader".equals(uri.getScheme()) && uri.isHierarchical()) {
                if ("update".equals(uri.getHost()) && request.hasGesture() && ENTRY.equals(view.getUrl())) {
                    if ("suk-reader://update/check".equals(uri.toString())) updates.check(true);
                    if ("suk-reader://update/install".equals(uri.toString())) updates.install(ReaderActivity.this);
                } else if ("appearance".equals(uri.getHost())) {
                    applyBars("/dark".equals(uri.getPath()));
                } else if ("share".equals(uri.getHost()) && request.hasGesture()) {
                    String link = uri.getQueryParameter("url");
                    String title = uri.getQueryParameter("title");
                    if (link != null && sameSite(Uri.parse(link))) {
                        Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain");
                        send.putExtra(Intent.EXTRA_TEXT, (title == null ? "" : title + "\n") + link);
                        launch(Intent.createChooser(send, "分享文章"));
                    }
                }
                return true;
            }
            if (sameSite(uri) && (ROOT + "index.html").equals(uri.getPath())) return false;
            if (request.hasGesture() && ("https".equals(uri.getScheme()) || "http".equals(uri.getScheme()))) {
                launch(new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE));
            }
            return true;
        }

        @Override public void onPageFinished(WebView view, String url) {
            if (url.startsWith(ENTRY)) {
                applyBars(isDark);
                notifyJs("systemTheme(" + systemDark() + ")");
                updates.send();
            }
        }
    }
}
