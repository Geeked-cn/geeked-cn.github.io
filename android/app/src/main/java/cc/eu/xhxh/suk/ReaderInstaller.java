package cc.eu.xhxh.suk;

import android.app.Activity;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.pm.Signature;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.provider.Settings;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

/** Verifies reader updates and lends the system installer read access to one cached APK. */
public final class ReaderInstaller extends ContentProvider {
    private static final String PACKAGE = "cc.eu.xhxh.suk";
    private static final String MIME = "application/vnd.android.package-archive";
    private static final String CACHE_PATH = "reader-update/release.apk";
    private static final Uri APK = Uri.parse("content://" + PACKAGE + ".updates/release.apk");

    @SuppressWarnings("deprecation")
    private static long code(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }

    @SuppressWarnings("deprecation")
    private static Set<Signature> signers(PackageInfo info) throws IOException {
        Signature[] certificates;
        if (Build.VERSION.SDK_INT >= 28) {
            // Compare current signers only. An old certificate in a rotation history is insufficient.
            certificates = info.signingInfo == null ? null : info.signingInfo.getApkContentsSigners();
        } else {
            certificates = info.signatures;
        }
        if (certificates == null || certificates.length == 0) throw new IOException("无法读取应用签名");
        Set<Signature> signers = new HashSet<>(Arrays.asList(certificates));
        if (signers.contains(null)) throw new IOException("无法读取应用签名");
        return signers;
    }

    @SuppressWarnings("deprecation")
    static void verify(Context context, File apk, int versionCode, String versionName) throws Exception {
        PackageManager pm = context.getPackageManager();
        int flags = Build.VERSION.SDK_INT >= 28
                ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo installed;
        PackageInfo update;
        try {
            installed = pm.getPackageInfo(context.getPackageName(), flags);
            update = pm.getPackageArchiveInfo(apk.getAbsolutePath(), flags);
        } catch (PackageManager.NameNotFoundException | RuntimeException error) {
            throw new IOException("无法读取应用信息，请重新下载更新包", error);
        }
        if (update == null || update.applicationInfo == null) {
            throw new IOException("更新包无效或与当前系统不兼容");
        }
        if (!PACKAGE.equals(installed.packageName) || !PACKAGE.equals(update.packageName)) {
            throw new IOException("更新包与当前应用的包名不一致");
        }
        if (code(update) <= code(installed)) {
            throw new IOException("更新包版本不高于当前版本");
        }
        if (code(update) != versionCode || versionName == null || versionName.isEmpty()
                || !versionName.equals(update.versionName)) {
            throw new IOException("更新包版本与发布信息不一致");
        }
        if (update.applicationInfo.minSdkVersion > Build.VERSION.SDK_INT) {
            throw new IOException("当前 Android 版本过低，无法安装此更新");
        }
        if (!signers(installed).equals(signers(update))) {
            throw new IOException("更新包签名与当前应用不一致，已停止安装");
        }
    }

    static boolean allowed(Context context) {
        try {
            return context.getPackageManager().canRequestPackageInstalls();
        } catch (SecurityException denied) {
            return false;
        }
    }

    static void requestPermission(Activity activity, int requestCode) {
        Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.fromParts("package", activity.getPackageName(), null));
        launchSystem(activity, settings, requestCode, "无法打开设置，请在系统设置中允许此应用安装未知应用");
    }

    @SuppressWarnings("deprecation")
    static void install(Activity activity, int requestCode) {
        if (!allowed(activity)) throw new IllegalStateException("请先允许此应用安装未知应用");
        if (!cachedApk(activity).isFile()) throw new IllegalStateException("更新包已失效，请重新下载");
        Intent intent = new Intent(Intent.ACTION_VIEW)
                .setDataAndType(APK, MIME)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                .putExtra(Intent.EXTRA_RETURN_RESULT, true);
        launchSystem(activity, intent, requestCode, "无法打开系统安装程序，请检查系统设置后重试");
    }

    @SuppressWarnings("deprecation")
    private static void launchSystem(Activity activity, Intent intent, int requestCode, String message) {
        PackageManager pm = activity.getPackageManager();
        int flags = PackageManager.MATCH_DEFAULT_ONLY | PackageManager.MATCH_SYSTEM_ONLY;
        try {
            for (ResolveInfo target : pm.queryIntentActivities(intent, flags)) {
                ActivityInfo info = target.activityInfo;
                if (info == null || !info.exported) continue;
                if (Intent.ACTION_VIEW.equals(intent.getAction()) && pm.checkPermission(
                        android.Manifest.permission.INSTALL_PACKAGES, info.packageName)
                        != PackageManager.PERMISSION_GRANTED) continue;
                intent.setClassName(info.packageName, info.name);
                activity.startActivityForResult(intent, requestCode);
                return;
            }
        } catch (RuntimeException error) {
            throw new IllegalStateException(message, error);
        }
        throw new IllegalStateException(message);
    }

    private static File cachedApk(Context context) {
        return new File(context.getCacheDir(), CACHE_PATH);
    }

    private static void checkUri(Uri uri) {
        if (!APK.equals(uri)) throw new IllegalArgumentException("无效的更新包地址");
    }

    @Override public boolean onCreate() { return true; }

    @Override public String getType(Uri uri) {
        checkUri(uri);
        return MIME;
    }

    @Override public Cursor query(Uri uri, String[] projection, String selection,
                                  String[] selectionArgs, String sortOrder) {
        checkUri(uri);
        File file = cachedApk(getContext());
        if (projection == null) {
            projection = new String[]{ OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE };
        }
        MatrixCursor result = new MatrixCursor(projection, 1);
        if (file.isFile()) {
            MatrixCursor.RowBuilder row = result.newRow();
            for (String column : projection) {
                if (OpenableColumns.DISPLAY_NAME.equals(column)) row.add(file.getName());
                else if (OpenableColumns.SIZE.equals(column)) row.add(file.length());
                else row.add(null);
            }
        }
        return result;
    }

    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        checkUri(uri);
        if (!"r".equals(mode)) throw new FileNotFoundException("更新包仅供读取");
        File file = cachedApk(getContext());
        try {
            File cache = getContext().getCacheDir().getCanonicalFile();
            if (new File(cache, CACHE_PATH).equals(file.getCanonicalFile()) && file.isFile()) {
                return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
            }
        } catch (IOException error) {
            throw new FileNotFoundException("无法读取更新包，请重新下载");
        }
        throw new FileNotFoundException("更新包已失效，请重新下载");
    }

    @Override public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException("更新包仅供读取");
    }

    @Override public int delete(Uri uri, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("更新包仅供读取");
    }

    @Override public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("更新包仅供读取");
    }
}
