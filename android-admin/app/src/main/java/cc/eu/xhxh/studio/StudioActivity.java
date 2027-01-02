package cc.eu.xhxh.studio;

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
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.CookieManager;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.SocketTimeoutException;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;

public final class StudioActivity extends Activity {
    private static final String ORIGIN = "https://studio.suk.invalid";
    private static final String ROOT = "/app/";
    private static final String ENTRY = ORIGIN + ROOT + "index.html";
    private static final String POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; "
            + "img-src 'self' data:; connect-src 'none'; object-src 'none'; child-src 'none'; "
            + "frame-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
    private static final Set<String> FILES = new HashSet<>(Arrays.asList(
            "index.html", "studio.css", "studio.js", "bridge.js", "mark.svg",
            "icons.svg", "marked.min.js", "purify.min.js", "js-yaml.min.js"));
    private static final int PICK_IMAGE = 402;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private FrameLayout frame;
    private WebView web;
    private WebMessagePort channel;
    private StudioApi api;
    private Call signingIn, selecting;
    private boolean waitingForBrowser, exchanging;
    // Only used by the serial worker, for a callback which cold-started the app.
    private StudioApi.Failure launchNotice;

    @Override @SuppressLint("SetJavaScriptEnabled")
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(false);
        api = new StudioApi(new SecureStore(this));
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
        applyBars((getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setGeolocationEnabled(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        if (Build.VERSION.SDK_INT >= 33) settings.setAlgorithmicDarkeningAllowed(false);
        CookieManager.getInstance().setAcceptCookie(false);
        web.setWebViewClient(new LocalClient());
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::studioBack);
        }
        // Process death while visiting GitHub is common. Enqueue the exchange before the UI's me().
        acceptCallback(getIntent(), true);
        web.loadUrl(ENTRY);
    }

    @SuppressWarnings("deprecation")
    private void applyBars(boolean dark) {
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

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        acceptCallback(intent, false);
    }

    private void acceptCallback(Intent intent, boolean cold) {
        if (exchanging || intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) return;
        Uri uri = intent.getData();
        if (uri == null || !uri.isHierarchical() || !"sukstudio".equals(uri.getScheme())
                || !"oauth".equals(uri.getEncodedAuthority()) || !"/callback".equals(uri.getEncodedPath())
                || uri.getFragment() != null || uri.toString().length() > 256) return;
        setIntent(new Intent(this, StudioActivity.class).setAction(Intent.ACTION_MAIN));
        exchanging = true;
        waitingForBrowser = false;
        io.execute(() -> {
            try {
                JSONObject user = api.authorize(uri);
                ui.post(() -> finishLogin(user, null, cold));
            } catch (Exception ex) {
                StudioApi.Failure failure = errorFor(ex);
                if (cold) launchNotice = failure;
                ui.post(() -> finishLogin(null, failure, cold));
            }
        });
    }

    private void finishLogin(JSONObject user, StudioApi.Failure failure, boolean cold) {
        exchanging = false;
        if (web == null || isFinishing()) return;
        Call call = signingIn;
        signingIn = null;
        if (call != null) {
            if (failure != null) call.fail(failure);
            else if (user != null) call.done(user);
            else call.fail(410, "请重新发起 GitHub 登录");
        } else if (!cold && user != null) {
            // The browser may complete an earlier authorization after the user briefly returned.
            web.reload();
        }
    }

    private void beginLogin(Call call) {
        if (signingIn != null || exchanging) {
            call.fail(409, "正在处理 GitHub 授权，请稍候");
            return;
        }
        signingIn = call;
        io.execute(() -> {
            try {
                Uri url = api.start();
                ui.post(() -> {
                    if (signingIn != call || web == null || isFinishing()) return;
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE));
                        waitingForBrowser = true;
                    } catch (ActivityNotFoundException | SecurityException missing) {
                        signingIn = null;
                        call.fail(503, "请先安装可打开 GitHub 的浏览器");
                    }
                });
            } catch (Exception ex) {
                ui.post(() -> finishLogin(null, errorFor(ex), false));
            }
        });
    }

    @Override protected void onPause() {
        web.onPause();
        super.onPause();
    }

    @Override protected void onResume() {
        super.onResume();
        web.onResume();
        if (waitingForBrowser && signingIn != null) {
            waitingForBrowser = false;
            Call pendingCall = signingIn;
            ui.postDelayed(() -> {
                if (!exchanging && pendingCall == signingIn) {
                    signingIn = null;
                    pendingCall.fail(400, "尚未完成 GitHub 授权。可以回到浏览器继续，或重新登录。");
                }
            }, 500);
        }
    }

    @Override protected void onDestroy() {
        signingIn = selecting = null;
        ui.removeCallbacksAndMessages(null);
        if (channel != null) channel.close();
        channel = null;
        io.shutdownNow();
        frame.removeView(web);
        web.destroy();
        web = null;
        super.onDestroy();
    }

    private void studioBack() {
        web.evaluateJavascript("Boolean(window.StudioUI && window.StudioUI.back())", result -> {
            if (!"true".equals(result) && !isFinishing() && !isDestroyed()) finish();
        });
    }

    @Override @SuppressWarnings("deprecation")
    public void onBackPressed() { studioBack(); }

    @SuppressWarnings("deprecation")
    private void pickImage(Call call) {
        if (selecting != null) {
            call.fail(409, "已有图片正在选择");
            return;
        }
        // User-mediated, one-time read access. No broad storage or media permission.
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("image/*").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        selecting = call;
        try { startActivityForResult(intent, PICK_IMAGE); }
        catch (ActivityNotFoundException | SecurityException missing) {
            selecting = null;
            call.fail(503, "系统图片选择器不可用");
        }
    }

    @Override @SuppressWarnings("deprecation")
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != PICK_IMAGE || selecting == null) return;
        Call call = selecting;
        selecting = null;
        if (result != RESULT_OK || data == null || data.getData() == null) {
            call.done(null);
            return;
        }
        Uri image = data.getData();
        io.execute(() -> {
            try { call.done(ImageUpload.read(getContentResolver(), image)); }
            catch (Exception | OutOfMemoryError ex) { call.fail(400, "无法处理这张图片，请改选较小的照片"); }
        });
    }

    private static StudioApi.Failure errorFor(Exception ex) {
        if (ex instanceof StudioApi.Failure) return (StudioApi.Failure)ex;
        if (ex instanceof SocketTimeoutException) return new StudioApi.Failure(0, "网站响应超时，请检查网络并刷新确认");
        if (ex instanceof IOException) return new StudioApi.Failure(0, "暂时无法连接网站，请检查网络后重试");
        return new StudioApi.Failure(0, "操作未完成，请重试");
    }

    private final class Call {
        final WebMessagePort source;
        final Object id;

        Call(WebMessagePort source, Object id) {
            this.source = source;
            this.id = id;
        }

        void done(Object value) { send(value, null, 200); }
        void fail(int status, String message) { send(null, message, status); }
        void fail(StudioApi.Failure failure) { fail(failure.status, failure.getMessage()); }

        void execute(Callable<Object> task) {
            try {
                io.execute(() -> {
                    try { done(task.call()); }
                    catch (Exception ex) { fail(errorFor(ex)); }
                });
            } catch (RejectedExecutionException ignored) { /* Activity already closed. */ }
        }

        private void send(Object value, String error, int status) {
            try {
                JSONObject data = new JSONObject().put("id", id).put("ok", error == null);
                if (error == null) data.put("value", value == null ? JSONObject.NULL : value);
                else data.put("status", status).put("error", error);
                String payload = data.toString();
                ui.post(() -> {
                    if (source == channel && web != null) source.postMessage(new WebMessage(payload));
                });
            } catch (JSONException invalid) {
                // Only fixed JSON fields and parsed server responses are sent.
            }
        }
    }

    private void dispatch(WebMessagePort source, WebMessage message) {
        String json = message.getData();
        if (source != channel || json == null || json.length() > 6 * 1024 * 1024) return;
        Call call = null;
        try {
            JSONObject data = new JSONObject(json);
            Object id = data.get("id");
            if (!(id instanceof Number || id instanceof String)) return;
            call = new Call(source, id);
            JSONArray args = data.optJSONArray("args");
            if (args == null) args = new JSONArray();
            switch (data.getString("method")) {
                case "login": beginLogin(call); break;
                case "me":
                    call.execute(() -> {
                        StudioApi.Failure notice = launchNotice;
                        launchNotice = null;
                        if (notice != null) throw notice;
                        return api.me();
                    });
                    break;
                case "api":
                    String path = args.getString(0);
                    JSONObject body = args.optJSONObject(1);
                    call.execute(() -> api.api(path, body));
                    break;
                case "logout":
                    call.execute(() -> { api.logout(); return null; });
                    break;
                case "pickImage":
                    pickImage(call);
                    break;
                case "openSite":
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(StudioApi.SITE + "/"))
                            .addCategory(Intent.CATEGORY_BROWSABLE));
                    call.done(null);
                    break;
                case "bars":
                    applyBars(args.optBoolean(0, false));
                    call.done(null);
                    break;
                default: call.fail(400, "不支持该操作");
            }
        } catch (ActivityNotFoundException | SecurityException missing) {
            if (call != null) call.fail(503, "请先安装浏览器");
        } catch (JSONException invalid) {
            if (call != null) call.fail(400, "请求格式不正确");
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
        if (name.endsWith(".svg")) return "image/svg+xml";
        return "text/plain";
    }

    private final class LocalClient extends WebViewClient {
        @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            String path = uri.getEncodedPath();
            if (!"https".equals(uri.getScheme()) || !"studio.suk.invalid".equals(uri.getEncodedAuthority())
                    || !"GET".equals(request.getMethod()) || uri.getQuery() != null
                    || path == null || !path.startsWith(ROOT)) return missing();
            String file = path.substring(ROOT.length());
            if (!FILES.contains(file) || (request.isForMainFrame() && !ENTRY.equals(uri.toString()))) return missing();
            Map<String, String> headers = new HashMap<>();
            headers.put("Content-Security-Policy", POLICY);
            headers.put("Cache-Control", "no-store");
            headers.put("X-Content-Type-Options", "nosniff");
            headers.put("Referrer-Policy", "no-referrer");
            try {
                return new WebResourceResponse(contentType(file), "UTF-8", 200, "OK", headers,
                        getAssets().open("studio/" + file));
            } catch (IOException error) { return missing(); }
        }

        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return true; // No document navigation or external URLs are allowed in the privileged UI.
        }

        @Override public void onPageFinished(WebView view, String url) {
            if (web == null || !ENTRY.equals(url) || !ENTRY.equals(view.getUrl())) return;
            if (channel != null) channel.close();
            WebMessagePort[] ports = view.createWebMessageChannel();
            channel = ports[0];
            channel.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                @Override public void onMessage(WebMessagePort source, WebMessage message) {
                    dispatch(source, message);
                }
            });
            view.postWebMessage(new WebMessage("studio-native", new WebMessagePort[] {ports[1]}),
                    Uri.parse(ORIGIN));
        }
    }
}
