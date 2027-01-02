package cc.eu.xhxh.suk;

import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/** Shared by the visible reader and JobScheduler. UI state is confined to the main thread. */
final class ReaderUpdates {
    static final int PERMISSION = 6101;
    static final int INSTALL = 6102;
    private static final int JOB_ID = 6103;
    private static final long INTERVAL = TimeUnit.MINUTES.toMillis(30);
    private static ReaderUpdates instance;

    static ReaderUpdates get(Context context) {
        if (instance == null) instance = new ReaderUpdates(context.getApplicationContext());
        return instance;
    }

    private final Context app;
    private final SharedPreferences prefs;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final File dir, apk, part;
    private final long installed;
    private final String current;
    private ReaderActivity activity;
    private UpdateFeed release;
    private String status = "idle", message = "";
    private boolean checking, manual, resumeInstall;
    private int progress;
    private long lastCheck = -INTERVAL;
    private Runnable jobDone;
    private volatile boolean stop;
    private final Runnable tick = () -> check(false);

    @SuppressWarnings("deprecation")
    private ReaderUpdates(Context context) {
        app = context;
        prefs = app.getSharedPreferences("reader-updates", Context.MODE_PRIVATE);
        dir = new File(app.getCacheDir(), "reader-update");
        apk = new File(dir, "release.apk");
        part = new File(dir, "download.tmp.apk");
        try {
            PackageInfo info = app.getPackageManager().getPackageInfo(app.getPackageName(), 0);
            installed = Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
            current = info.versionName;
        } catch (Exception impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    void resume(ReaderActivity screen) {
        activity = screen;
        try {
            JobScheduler jobs = app.getSystemService(JobScheduler.class);
            if (jobs != null && jobs.getPendingJob(JOB_ID) == null) {
                jobs.schedule(new JobInfo.Builder(JOB_ID, new ComponentName(app, ReaderUpdateJob.class))
                        .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                        .setPeriodic(TimeUnit.HOURS.toMillis(6)).build());
            }
        } catch (RuntimeException unavailable) {
            // Foreground checks remain available when background work is restricted.
        }
        send();
        if (resumeInstall) {
            resumeInstall = false;
            install(screen);
            return;
        }
        if (!"installing".equals(status)) check(false);
    }

    void pause(ReaderActivity screen) {
        if (activity == screen) {
            activity = null;
            ui.removeCallbacks(tick);
        }
    }

    void background(Runnable done) {
        if (checking || "installing".equals(status)
                || SystemClock.elapsedRealtime() - lastCheck < INTERVAL) {
            ui.post(done);
            return;
        }
        jobDone = done;
        check(false);
    }

    void stopBackground() {
        if (jobDone != null && activity == null) stop = true;
        jobDone = null;
    }

    void send() {
        if (activity == null) return;
        try {
            JSONObject state = new JSONObject()
                    .put("current", current).put("status", status).put("message", message)
                    .put("version", release != null ? release.name : "")
                    .put("notes", release != null ? release.notes : "")
                    .put("size", release != null ? release.size : 0)
                    .put("progress", progress).put("manual", manual)
                    .put("canInstall", ReaderInstaller.allowed(app));
            activity.showUpdate(state.toString());
        } catch (JSONException ignored) { }
    }

    private void set(String next, UpdateFeed value, String hint, int percent) {
        status = next;
        release = value;
        message = hint;
        progress = percent;
        send();
    }

    private void schedule() {
        ui.removeCallbacks(tick);
        if (activity != null) ui.postDelayed(tick,
                Math.max(1000, INTERVAL - (SystemClock.elapsedRealtime() - lastCheck)));
    }

    void check(boolean byUser) {
        if (checking || "installing".equals(status)) return;
        if (!byUser && SystemClock.elapsedRealtime() - lastCheck < INTERVAL) {
            schedule();
            return;
        }
        checking = true;
        stop = false;
        manual = byUser;
        lastCheck = SystemClock.elapsedRealtime();
        set("checking", null, "", 0);
        io.execute(this::fetch);
    }

    private static UpdateFeed parse(String text) throws Exception {
        JSONObject value = new JSONObject(text);
        if (!(value.get("versionCode") instanceof Integer) || !(value.get("size") instanceof Integer)
                || !Integer.valueOf(1).equals(value.get("schema"))) throw new IOException();
        return new UpdateFeed(1, value.getString("packageName"), value.getLong("versionCode"),
                value.getString("versionName"), value.getLong("size"), value.getString("sha256"),
                value.getString("notes"));
    }

    // Fallback for networks where the GitHub website is unreachable but the public API works.
    private static long assetId(String version, String filename) throws Exception {
        JSONArray releases = new JSONArray(UpdateFeed.releases());
        for (int i = 0; i < releases.length(); i++) {
            JSONObject release = releases.getJSONObject(i);
            String tag = release.getString("tag_name");
            if (release.getBoolean("draft") || release.getBoolean("prerelease")
                    || !tag.matches("reader-v[0-9]+\\.[0-9]+\\.[0-9]+")
                    || (version != null && !tag.equals("reader-v" + version))) continue;
            JSONArray assets = release.getJSONArray("assets");
            for (int j = 0; j < assets.length(); j++) {
                JSONObject asset = assets.getJSONObject(j);
                if (filename.equals(asset.getString("name")) && asset.getLong("id") > 0)
                    return asset.getLong("id");
            }
            break;
        }
        throw new IOException("reader release not found");
    }

    private void verify(UpdateFeed item) throws Exception {
        item.checkFile(apk);
        ReaderInstaller.verify(app, apk, item.code, item.name);
    }

    private void clearCache() {
        prefs.edit().remove("manifest").apply();
        if (apk.isFile()) apk.delete();
    }

    private UpdateFeed cached() {
        try {
            String data = prefs.getString("manifest", null);
            if (data != null) {
                UpdateFeed item = parse(data);
                if (item.newerThan(installed)) {
                    verify(item);
                    return item;
                }
            }
        } catch (Exception invalid) { /* Discard damaged or incompatible cached packages. */ }
        clearCache();
        return null;
    }

    private void finish(String state, UpdateFeed item, String text) {
        ui.post(() -> {
            checking = false;
            if (stop) lastCheck = -INTERVAL;
            set(state, item, text, item == null ? 0 : 100);
            Runnable done = jobDone;
            jobDone = null;
            if (done != null) done.run();
            schedule();
        });
    }

    private void fetch() {
        part.delete();
        UpdateFeed old = cached();
        String problem = "无法连接 GitHub，请检查网络后重试。";
        try {
            if (stop) throw new IOException();
            String text;
            boolean api = false;
            try {
                text = UpdateFeed.latest();
            } catch (IOException unavailable) {
                if (stop) throw unavailable;
                api = true;
                text = UpdateFeed.manifest(assetId(null, "reader-update.json"));
            }
            problem = "无法读取 GitHub 的版本信息，请稍后重试。";
            UpdateFeed item = parse(text);
            if (old != null && old.code >= item.code) {
                finish("ready", old, "");
                return;
            }
            if (!item.newerThan(installed)) {
                finish("latest", null, "");
                return;
            }
            problem = "下载失败，请检查网络和存储空间后重试。";
            if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException();
            if (stop) throw new IOException();
            ui.post(() -> set("downloading", item, "", 0));
            UpdateFeed.Progress listener = percent -> {
                if (stop) throw new IllegalStateException();
                ui.post(() -> set("downloading", item, "", percent));
            };
            String filename = "Suk-Blog-" + item.name + ".apk";
            try {
                item.download(api ? assetId(item.name, filename) : 0, part, listener);
            } catch (IOException unavailable) {
                if (api || stop) throw unavailable;
                item.download(assetId(item.name, filename), part, listener);
            }
            ui.post(() -> set("verifying", item, "", 100));
            problem = "更新包校验失败，已停止安装。";
            ReaderInstaller.verify(app, part, item.code, item.name);
            if (!part.renameTo(apk)) throw new IOException();
            prefs.edit().putString("manifest", text).apply();
            finish("ready", item, "");
        } catch (Exception failed) {
            if (old != null) finish("ready", old, "当前可安装已校验的离线更新包。");
            else finish("error", null, problem);
        } finally {
            part.delete();
        }
    }

    void install(ReaderActivity screen) {
        if (screen != activity || !"ready".equals(status) || release == null || checking) return;
        UpdateFeed selected = release;
        set("installing", selected, "", 100);
        ui.removeCallbacks(tick);
        io.execute(() -> {
            try {
                verify(selected);
                ui.post(() -> {
                    if (activity != screen) {
                        readyAgain("");
                        return;
                    }
                    try {
                        if (ReaderInstaller.allowed(app)) ReaderInstaller.install(screen, INSTALL);
                        else ReaderInstaller.requestPermission(screen, PERMISSION);
                    } catch (IllegalStateException unavailable) {
                        readyAgain(unavailable.getMessage());
                    }
                });
            } catch (Exception invalid) {
                clearCache();
                ui.post(() -> {
                    set("error", null, "更新包已失效，请重新下载。", 0);
                    schedule();
                });
            }
        });
    }

    private void readyAgain(String hint) {
        set("ready", release, hint, 100);
        schedule();
    }

    void result(ReaderActivity screen, int requestCode) {
        if (!"installing".equals(status) || release == null) return;
        if (requestCode == PERMISSION) {
            if (ReaderInstaller.allowed(app)) {
                // The activity receives onActivityResult before onResume.
                readyAgain("");
                resumeInstall = true;
            } else readyAgain("尚未允许安装，可稍后再试。");
        } else if (requestCode == INSTALL) {
            readyAgain("如未完成安装，可稍后再试。");
        }
    }
}
