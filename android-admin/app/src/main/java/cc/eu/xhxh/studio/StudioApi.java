package cc.eu.xhxh.studio;

import android.net.Uri;
import android.util.Base64;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.zip.GZIPInputStream;

import javax.net.ssl.HttpsURLConnection;

/**
 * All storage and API work runs on the Activity's serial executor.
 * Authentication artifacts never leave native code except for the challenge sent to the browser.
 */
final class StudioApi {
    static final String SITE = "https://www.xhxh.eu.cc";
    private static final String PREFIX = "/api/studio";
    private static final String AUTH = "auth";
    private static final String PENDING = "pending";
    private static final long TTL_MS = 10 * 60 * 1000L;
    private static final int MAX_BYTES = 6 * 1024 * 1024;
    private static final int FLAGS = Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING;
    private static final String URL_TOKEN = "^[a-zA-Z0-9_-]{43}$";
    private final SecureStore storage;

    static final class Failure extends Exception {
        final int status;

        Failure(int status, String message) {
            super(message);
            this.status = status;
        }
    }

    StudioApi(SecureStore storage) {
        this.storage = storage;
    }

    Uri start() throws Exception {
        byte[] random = new byte[32];
        new SecureRandom().nextBytes(random);
        String verifier = Base64.encodeToString(random, FLAGS);
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(
                verifier.getBytes(StandardCharsets.US_ASCII));
        String challenge = Base64.encodeToString(digest, FLAGS);
        storage.put(PENDING, new JSONObject().put("verifier", verifier)
                .put("expires", System.currentTimeMillis() + TTL_MS));
        return Uri.parse(SITE + PREFIX + "/start").buildUpon()
                .appendQueryParameter("challenge", challenge).build();
    }

    private static JSONObject identity(JSONObject response) throws Exception {
        String login = response.optString("login", "");
        long id = response.optLong("id", -1);
        if (!"Geeked-cn".equalsIgnoreCase(login) || id != 209116810L) {
            throw new Failure(403, "仅允许博客所有者的 GitHub 账号登录");
        }
        return new JSONObject().put("login", login).put("id", id);
    }

    // The caller checks the exact callback scheme, host and path before queuing this operation.
    JSONObject authorize(Uri callback) throws Exception {
        JSONObject pending = storage.get(PENDING);
        if (pending == null) return null;
        long now = System.currentTimeMillis();
        long remaining = pending.optLong("expires") - now;
        if (remaining <= 0 || remaining > TTL_MS) {
            storage.remove(PENDING);
            throw new Failure(410, "本次登录已过期，请重新授权");
        }
        String code = callback.getQueryParameter("code");
        String error = callback.getQueryParameter("error");
        if (error != null && code == null && callback.getQueryParameters("error").size() == 1) {
            storage.remove(PENDING);
            switch (error) {
                case "denied": throw new Failure(403, "授权未通过，请使用博客所有者的 GitHub 账号");
                case "expired": throw new Failure(410, "授权已过期，请重新登录");
                case "setup": throw new Failure(503, "网站尚未配置 GitHub 登录，请先完成配置");
                default: throw new Failure(400, "登录已取消，可以重新授权");
            }
        }
        if (error != null || code == null || !code.matches(URL_TOKEN)
                || callback.getQueryParameters("code").size() != 1) {
            throw new Failure(400, "未收到有效的授权结果，请重新登录");
        }
        String verifier = pending.optString("verifier", "");
        if (!verifier.matches(URL_TOKEN)) throw new Failure(410, "请重新发起 GitHub 登录");
        // A code can be successfully exchanged only by the app installation holding this verifier.
        JSONObject result = request("/exchange",
                new JSONObject().put("code", code).put("verifier", verifier), null);
        JSONObject user = identity(result);
        String token = result.optString("token", "");
        long expires = result.optLong("expiresAt", 0);
        if (!token.matches(URL_TOKEN) || expires <= System.currentTimeMillis()) {
            throw new Failure(401, "会话无效，请检查系统时间并重新登录");
        }
        storage.put(AUTH, new JSONObject().put("token", token).put("expires", expires));
        storage.remove(PENDING);
        return user;
    }

    private String currentSession() {
        JSONObject auth = storage.get(AUTH);
        if (auth == null) return null;
        String token = auth.optString("token", "");
        if (!token.matches(URL_TOKEN) || auth.optLong("expires") <= System.currentTimeMillis()) {
            storage.remove(AUTH);
            return null;
        }
        return token;
    }

    JSONObject me() throws Exception {
        String token = currentSession();
        if (token == null) return null;
        try {
            return identity(request("/me", null, token));
        } catch (Failure denied) {
            if (denied.status != 401 && denied.status != 403) throw denied;
            storage.remove(AUTH);
            return null;
        }
    }

    void logout() throws Exception {
        String token = currentSession();
        storage.remove(PENDING);
        storage.remove(AUTH);
        if (token != null) {
            try {
                request("/logout", new JSONObject(), token);
            } catch (Failure denied) {
                if (denied.status != 401) throw denied;
            }
        }
    }

    JSONObject api(String path, JSONObject payload) throws Exception {
        String session = currentSession();
        if (session == null) throw new Failure(401, "请重新登录");
        if (path.length() > 4096 || !path.startsWith("/api/admin/")) {
            throw new Failure(400, "不支持该操作");
        }
        URI uri = URI.create(path);
        if (uri.getRawFragment() != null || uri.getRawAuthority() != null
                || uri.getScheme() != null || !path.equals(uri.toASCIIString())) {
            throw new Failure(400, "请求格式不正确");
        }
        String route = uri.getRawPath();
        boolean read = route.matches("/api/admin/(stats|posts|post|comments)");
        boolean write = route.matches("/api/admin/(publish|delete|upload|comments)");
        if ((payload == null && !read) || (payload != null && !write)) {
            throw new Failure(400, "不支持该操作");
        }
        try {
            // Only these data routes are visible to the local UI. Token endpoints are separate.
            JSONObject result = request(path.substring("/api".length()), payload, session);
            result.remove("token");
            result.remove("verifier");
            return result;
        } catch (Failure denied) {
            if (denied.status == 401) storage.remove(AUTH);
            throw denied;
        }
    }

    private static String responseText(InputStream in) throws IOException {
        if (in == null) return "";
        try (InputStream input = in; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int count;
            while ((count = input.read(buffer)) != -1) {
                if (out.size() + count > MAX_BYTES) throw new IOException("Response too large");
                out.write(buffer, 0, count);
            }
            return out.toString("UTF-8");
        }
    }

    private static Failure remoteError(int status, JSONObject data) {
        String message = data == null ? "" : data.optString("error", "");
        if (status == 401) message = "登录状态失效，请重新登录";
        if (status == 429) message = "操作过于频繁，请稍后重试";
        if (status == 413) message = "提交的内容过大";
        if (status == 409 || status == 422) message = "文章状态发生变化，请刷新后重试";
        if (message.isEmpty() || message.length() > 150 || message.startsWith("GitHub API")
                || message.matches(".*[a-zA-Z0-9_\\\\-]{32,}.*")) {
            message = "网站暂时无法处理请求 (" + status + ")";
        }
        return new Failure(status, message);
    }

    private JSONObject request(String route, JSONObject body, String token) throws Exception {
        URL url = new URL(SITE + PREFIX + route);
        HttpsURLConnection connection = (HttpsURLConnection) url.openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(10000);
            connection.setReadTimeout(22000);
            connection.setRequestProperty("Origin", SITE);
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("Cache-Control", "no-store");
            connection.setRequestProperty("User-Agent", "SukStudio/1.0 (Android)");
            if (token != null) connection.setRequestProperty("Authorization", "Bearer " + token);
            if (body != null) {
                byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                if (bytes.length > MAX_BYTES) throw new Failure(413, "提交的内容过大");
                connection.setRequestMethod("POST");
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(bytes.length);
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                try (OutputStream stream = connection.getOutputStream()) { stream.write(bytes); }
            }
            int status = connection.getResponseCode();
            if (status >= 300 && status < 400) throw new Failure(502, "后台接口地址不正确");
            InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            if (stream != null && "gzip".equalsIgnoreCase(connection.getContentEncoding())) {
                stream = new GZIPInputStream(stream);
            }
            String raw = responseText(stream);
            JSONObject data;
            try { data = new JSONObject(raw); }
            catch (JSONException invalid) { throw remoteError(status >= 400 ? status : 502, null); }
            if (status < 200 || status >= 300 || !data.optBoolean("ok", false)) {
                throw remoteError(status >= 400 ? status : 400, data);
            }
            return data;
        } finally { connection.disconnect(); }
    }
}
