package cc.eu.xhxh.suk;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;

import javax.net.ssl.HttpsURLConnection;

/** Release URLs are built from fixed repository coordinates, never supplied by web content. */
final class UpdateFeed {
    private static final String ROOT = "https://github.com/Geeked-cn/geeked-cn.github.io/releases/";
    private static final String API = "https://api.github.com/repos/Geeked-cn/geeked-cn.github.io/releases";
    private static final int MAX_METADATA = 8 * 1024;
    static final long MAX_SIZE = 64L * 1024 * 1024;

    final int code;
    final String name;
    final long size;
    final String sha256;
    final String notes;

    UpdateFeed(int schema, String packageName, long code, String name, long size,
               String sha256, String notes) throws IOException {
        if (schema != 1 || !"cc.eu.xhxh.suk".equals(packageName) || code < 1 || code > 2100000000L
                || !name.matches("[0-9]{1,12}\\.[0-9]{1,12}\\.[0-9]{1,12}")
                || size <= 0 || size > MAX_SIZE || !sha256.matches("[0-9a-f]{64}")
                || notes.length() > 600) {
            throw new IOException("invalid release metadata");
        }
        this.code = (int) code;
        this.name = name;
        this.size = size;
        this.sha256 = sha256;
        this.notes = notes;
    }

    boolean newerThan(long installed) {
        return code > installed;
    }

    String apkUrl() {
        return ROOT + "download/reader-v" + name + "/Suk-Blog-" + name + ".apk";
    }

    static boolean trusted(URL url) {
        if (!"https".equals(url.getProtocol()) || url.getUserInfo() != null
                || (url.getPort() != -1 && url.getPort() != 443)) return false;
        String host = url.getHost().toLowerCase(Locale.ROOT);
        return ("github.com".equals(host) && url.getPath().startsWith("/Geeked-cn/geeked-cn.github.io/releases/"))
                || ("api.github.com".equals(host) && url.getPath().matches(
                    "/repos/Geeked-cn/geeked-cn\\.github\\.io/releases(/assets/[0-9]+)?"))
                || "release-assets.githubusercontent.com".equals(host)
                || "objects.githubusercontent.com".equals(host)
                || "github-releases.githubusercontent.com".equals(host);
    }

    private static HttpsURLConnection open(String address, long limit) throws IOException {
        URL url = new URL(address);
        for (int hop = 0; hop <= 5; hop++) {
            if (!trusted(url)) throw new IOException("untrusted host");
            HttpsURLConnection connection = (HttpsURLConnection) url.openConnection();
            boolean keep = false;
            try {
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(9000);
                connection.setReadTimeout(16000);
                connection.setUseCaches(false);
                connection.setRequestProperty("Accept-Encoding", "identity");
                connection.setRequestProperty("User-Agent", "SukReader-Android");
                if (url.getHost().equals("api.github.com") && url.getPath().contains("/assets/"))
                    connection.setRequestProperty("Accept", "application/octet-stream");
                int status = connection.getResponseCode();
                if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                    String redirect = connection.getHeaderField("Location");
                    if (redirect == null) throw new IOException("missing redirect");
                    url = new URL(url, redirect);
                    continue;
                }
                if (status != 200 || connection.getContentLengthLong() > limit)
                    throw new IOException("unexpected HTTP response");
                keep = true;
                return connection;
            } finally {
                if (!keep) connection.disconnect();
            }
        }
        throw new IOException("too many redirects");
    }

    static String latest() throws IOException {
        return text(ROOT + "latest/download/reader-update.json", MAX_METADATA);
    }

    static String releases() throws IOException {
        return text(API + "?per_page=10", 512 * 1024);
    }

    static String manifest(long asset) throws IOException {
        return text(API + "/assets/" + asset, MAX_METADATA);
    }

    private static String text(String url, int max) throws IOException {
        HttpsURLConnection connection = open(url, max);
        try (InputStream in = connection.getInputStream()) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[1024];
            int count;
            while ((count = in.read(buffer)) != -1) {
                if (out.size() + count > max) throw new IOException("manifest too large");
                out.write(buffer, 0, count);
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        } finally {
            connection.disconnect();
        }
    }

    interface Progress { void onProgress(int percent); }

    void download(long asset, File part, Progress listener) throws Exception {
        HttpsURLConnection connection = open(asset > 0 ? API + "/assets/" + asset : apkUrl(), size);
        try (InputStream in = connection.getInputStream()) {
            transfer(in, part, listener);
        } finally {
            connection.disconnect();
        }
    }

    void checkFile(File apk) throws Exception {
        if (!apk.isFile() || apk.length() != size) throw new IOException("file size mismatch");
        try (FileInputStream input = new FileInputStream(apk)) {
            transfer(input, null, null);
        }
    }

    // Write only an unexposed temporary file. The controller publishes it after package verification.
    void transfer(InputStream in, File part, Progress listener) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        byte[] buffer = new byte[32768];
        long written = 0;
        int last = -1;
        try (FileOutputStream out = part == null ? null : new FileOutputStream(part)) {
            int count;
            while ((count = in.read(buffer)) != -1) {
                if (Thread.currentThread().isInterrupted()) throw new InterruptedIOException();
                written += count;
                if (written > size) throw new IOException("file too large");
                digest.update(buffer, 0, count);
                if (out != null) out.write(buffer, 0, count);
                int progress = (int) (written * 100 / size);
                if (listener != null && progress != last) listener.onProgress(progress);
                last = progress;
            }
            if (written != size) throw new IOException("incomplete download");
            StringBuilder hex = new StringBuilder();
            for (byte b : digest.digest()) {
                hex.append(Character.forDigit((b >> 4) & 15, 16)).append(Character.forDigit(b & 15, 16));
            }
            if (!sha256.equals(hex.toString())) throw new IOException("SHA-256 mismatch");
            if (out != null) out.getFD().sync();
        }
    }
}
