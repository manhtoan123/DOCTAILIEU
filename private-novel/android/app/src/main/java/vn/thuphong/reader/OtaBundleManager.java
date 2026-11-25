package vn.thuphong.reader;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import androidx.core.content.pm.PackageInfoCompat;
import com.getcapacitor.Bridge;
import com.getcapacitor.JSObject;
import com.getcapacitor.Logger;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import org.json.JSONObject;

public final class OtaBundleManager {
    private static final String TAG = "ThuPhongOta";
    private static final String PREFS_NAME = "thu_phong_app_update";
    private static final String KEY_NATIVE_VERSION_CODE = "native_version_code";
    private static final String KEY_ACTIVE_BUNDLE_ID = "active_bundle_id";
    private static final String KEY_ACTIVE_BUNDLE_VERSION = "active_bundle_version";
    private static final String KEY_ACTIVE_BUNDLE_PATH = "active_bundle_path";
    private static final String KEY_PENDING_BUNDLE_ID = "pending_bundle_id";
    private static final String KEY_PENDING_BUNDLE_VERSION = "pending_bundle_version";
    private static final String KEY_PENDING_BUNDLE_PATH = "pending_bundle_path";
    private static final String KEY_PENDING_BOOT_ATTEMPTS = "pending_boot_attempts";
    private static final String KEY_FAILED_BUNDLE_ID = "failed_bundle_id";
    private static final String KEY_DOWNLOADED_APK_SHA256 = "downloaded_apk_sha256";
    private static final String KEY_DOWNLOADED_APK_VERSION_CODE = "downloaded_apk_version_code";

    public static final String OTA_ROOT_DIR = "ota_bundles";
    public static final String APK_CACHE_DIR = "updates";
    public static final String APK_FILE_NAME = "update.apk";
    private static final long WATCHDOG_TIMEOUT_MS = 12_000L;

    private static final Handler MAIN_HANDLER = new Handler(Looper.getMainLooper());
    private static volatile File currentServedOtaDir = null;
    private static Runnable pendingWatchdog = null;

    private OtaBundleManager() {}

    public static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    public static File getOtaRootDir(Context context) {
        return new File(context.getApplicationContext().getFilesDir(), OTA_ROOT_DIR);
    }

    public static File getCachedApkFile(Context context) {
        return new File(new File(context.getApplicationContext().getCacheDir(), APK_CACHE_DIR), APK_FILE_NAME);
    }

    public static long getInstalledVersionCode(Context context) {
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            return PackageInfoCompat.getLongVersionCode(info);
        } catch (Exception e) {
            return 1L;
        }
    }

    public static String getInstalledVersionName(Context context) {
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            return info.versionName != null ? info.versionName : "0.0.0";
        } catch (Exception e) {
            return "0.0.0";
        }
    }

    private static JSONObject readBuiltInMeta(Context context) {
        try (InputStream in = context.getApplicationContext().getAssets().open("public/app-build.json")) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return new JSONObject(new String(out.toByteArray(), StandardCharsets.UTF_8));
        } catch (Exception ignored) {
            return null;
        }
    }

    public static String getBuiltInBundleId(Context context) {
        JSONObject meta = readBuiltInMeta(context);
        if (meta != null) {
            String id = meta.optString("bundleId", "");
            if (!id.isEmpty()) return id;
        }
        return getInstalledVersionName(context) + "-r" + getInstalledVersionCode(context);
    }

    public static boolean isValidBundleDir(File dir) {
        return dir != null && dir.isDirectory() && new File(dir, "index.html").isFile();
    }

    public static synchronized File resolveStartupBundle(Context context) {
        Context app = context.getApplicationContext();
        SharedPreferences sp = prefs(app);
        long installedCode = getInstalledVersionCode(app);
        long storedCode = sp.getLong(KEY_NATIVE_VERSION_CODE, -1L);

        if (storedCode != installedCode) {
            Logger.info(TAG, "Detected native version change (" + storedCode + " -> " + installedCode + "); clearing previous OTA state.");
            deleteRecursively(getOtaRootDir(app));
            deleteRecursively(getCachedApkFile(app));
            sp.edit()
                .clear()
                .putLong(KEY_NATIVE_VERSION_CODE, installedCode)
                .commit();
            currentServedOtaDir = null;
            return null;
        }

        String pendingPath = sp.getString(KEY_PENDING_BUNDLE_PATH, null);
        if (pendingPath != null && !pendingPath.isEmpty()) {
            File pendingDir = new File(pendingPath);
            int attempts = sp.getInt(KEY_PENDING_BOOT_ATTEMPTS, 0);
            if (attempts >= 1 || !isValidBundleDir(pendingDir)) {
                String failedId = sp.getString(KEY_PENDING_BUNDLE_ID, null);
                Logger.warn(TAG, "Pending OTA bundle failed to confirm on previous boot; rolling back: " + failedId);
                deleteRecursively(pendingDir);
                SharedPreferences.Editor editor = sp.edit()
                    .remove(KEY_PENDING_BUNDLE_ID)
                    .remove(KEY_PENDING_BUNDLE_VERSION)
                    .remove(KEY_PENDING_BUNDLE_PATH)
                    .remove(KEY_PENDING_BOOT_ATTEMPTS);
                if (failedId != null && !failedId.isEmpty()) {
                    editor.putString(KEY_FAILED_BUNDLE_ID, failedId);
                }
                editor.commit();
            } else {
                sp.edit().putInt(KEY_PENDING_BOOT_ATTEMPTS, attempts + 1).commit();
                currentServedOtaDir = pendingDir;
                return pendingDir;
            }
        }

        String activePath = sp.getString(KEY_ACTIVE_BUNDLE_PATH, null);
        if (activePath != null && !activePath.isEmpty()) {
            File activeDir = new File(activePath);
            if (isValidBundleDir(activeDir)) {
                currentServedOtaDir = activeDir;
                return activeDir;
            }
            sp.edit()
                .remove(KEY_ACTIVE_BUNDLE_ID)
                .remove(KEY_ACTIVE_BUNDLE_VERSION)
                .remove(KEY_ACTIVE_BUNDLE_PATH)
                .commit();
        }

        currentServedOtaDir = null;
        return null;
    }

    public static synchronized void activatePendingOta(
        Context context,
        Bridge bridge,
        String bundleId,
        String versionName,
        File bundleDir
    ) {
        Context app = context.getApplicationContext();
        SharedPreferences sp = prefs(app);
        sp.edit()
            .putLong(KEY_NATIVE_VERSION_CODE, getInstalledVersionCode(app))
            .putString(KEY_PENDING_BUNDLE_ID, bundleId)
            .putString(KEY_PENDING_BUNDLE_VERSION, versionName)
            .putString(KEY_PENDING_BUNDLE_PATH, bundleDir.getAbsolutePath())
            .putInt(KEY_PENDING_BOOT_ATTEMPTS, 1)
            .commit();

        currentServedOtaDir = bundleDir;
        MAIN_HANDLER.post(() -> {
            startWatchdogIfPending(app, bridge);
            bridge.setServerBasePath(bundleDir.getAbsolutePath());
        });
    }

    public static synchronized void startWatchdogIfPending(Context context, Bridge bridge) {
        cancelWatchdog();
        Context app = context.getApplicationContext();
        SharedPreferences sp = prefs(app);
        String pendingPath = sp.getString(KEY_PENDING_BUNDLE_PATH, null);
        if (pendingPath == null || pendingPath.isEmpty()) return;

        pendingWatchdog = () -> rollbackPending(app, bridge);
        MAIN_HANDLER.postDelayed(pendingWatchdog, WATCHDOG_TIMEOUT_MS);
    }

    private static synchronized void cancelWatchdog() {
        if (pendingWatchdog != null) {
            MAIN_HANDLER.removeCallbacks(pendingWatchdog);
            pendingWatchdog = null;
        }
    }

    public static synchronized void rollbackPending(Context context, Bridge bridge) {
        cancelWatchdog();
        Context app = context.getApplicationContext();
        SharedPreferences sp = prefs(app);
        String pendingPath = sp.getString(KEY_PENDING_BUNDLE_PATH, null);
        if (pendingPath == null || pendingPath.isEmpty()) return;

        String failedId = sp.getString(KEY_PENDING_BUNDLE_ID, null);
        Logger.warn(TAG, "Watchdog rolling back unconfirmed OTA bundle: " + failedId);
        deleteRecursively(new File(pendingPath));

        SharedPreferences.Editor editor = sp.edit()
            .remove(KEY_PENDING_BUNDLE_ID)
            .remove(KEY_PENDING_BUNDLE_VERSION)
            .remove(KEY_PENDING_BUNDLE_PATH)
            .remove(KEY_PENDING_BOOT_ATTEMPTS);
        if (failedId != null && !failedId.isEmpty()) {
            editor.putString(KEY_FAILED_BUNDLE_ID, failedId);
        }
        editor.commit();

        String activePath = sp.getString(KEY_ACTIVE_BUNDLE_PATH, null);
        File activeDir = activePath != null ? new File(activePath) : null;
        if (isValidBundleDir(activeDir)) {
            currentServedOtaDir = activeDir;
            MAIN_HANDLER.post(() -> bridge.setServerBasePath(activeDir.getAbsolutePath()));
        } else {
            currentServedOtaDir = null;
            MAIN_HANDLER.post(() -> bridge.setServerAssetPath("public"));
        }
    }

    public static synchronized JSObject confirmBundleReady(Context context) {
        cancelWatchdog();
        Context app = context.getApplicationContext();
        SharedPreferences sp = prefs(app);
        String pendingPath = sp.getString(KEY_PENDING_BUNDLE_PATH, null);
        boolean confirmed = false;

        if (pendingPath != null && !pendingPath.isEmpty()) {
            File pendingDir = new File(pendingPath);
            if (isValidBundleDir(pendingDir)) {
                String bundleId = sp.getString(KEY_PENDING_BUNDLE_ID, "");
                String bundleVersion = sp.getString(KEY_PENDING_BUNDLE_VERSION, getInstalledVersionName(app));
                String failedId = sp.getString(KEY_FAILED_BUNDLE_ID, null);
                SharedPreferences.Editor editor = sp.edit()
                    .putString(KEY_ACTIVE_BUNDLE_ID, bundleId)
                    .putString(KEY_ACTIVE_BUNDLE_VERSION, bundleVersion)
                    .putString(KEY_ACTIVE_BUNDLE_PATH, pendingDir.getAbsolutePath())
                    .remove(KEY_PENDING_BUNDLE_ID)
                    .remove(KEY_PENDING_BUNDLE_VERSION)
                    .remove(KEY_PENDING_BUNDLE_PATH)
                    .remove(KEY_PENDING_BOOT_ATTEMPTS);
                if (bundleId.equals(failedId)) {
                    editor.remove(KEY_FAILED_BUNDLE_ID);
                }
                editor.commit();
                currentServedOtaDir = pendingDir;
                pruneUnusedBundles(app, pendingDir);
                confirmed = true;
            }
        }

        JSObject out = new JSObject();
        out.put("confirmed", confirmed);
        out.put("bundleId", getCurrentBundleId(app));
        return out;
    }

    public static synchronized void resetToBuiltIn(Context context, Bridge bridge) {
        cancelWatchdog();
        Context app = context.getApplicationContext();
        SharedPreferences sp = prefs(app);
        sp.edit()
            .remove(KEY_ACTIVE_BUNDLE_ID)
            .remove(KEY_ACTIVE_BUNDLE_VERSION)
            .remove(KEY_ACTIVE_BUNDLE_PATH)
            .remove(KEY_PENDING_BUNDLE_ID)
            .remove(KEY_PENDING_BUNDLE_VERSION)
            .remove(KEY_PENDING_BUNDLE_PATH)
            .remove(KEY_PENDING_BOOT_ATTEMPTS)
            .remove(KEY_FAILED_BUNDLE_ID)
            .commit();
        deleteRecursively(getOtaRootDir(app));
        currentServedOtaDir = null;
        MAIN_HANDLER.post(() -> bridge.setServerAssetPath("public"));
    }

    public static synchronized void recordDownloadedApk(Context context, String sha256, long versionCode) {
        prefs(context).edit()
            .putString(KEY_DOWNLOADED_APK_SHA256, sha256)
            .putLong(KEY_DOWNLOADED_APK_VERSION_CODE, versionCode)
            .commit();
    }

    public static synchronized String getVerifiedCachedApkSha256(Context context) {
        File apk = getCachedApkFile(context);
        if (!apk.isFile()) return null;
        SharedPreferences sp = prefs(context);
        long versionCode = sp.getLong(KEY_DOWNLOADED_APK_VERSION_CODE, 0L);
        if (versionCode <= getInstalledVersionCode(context)) return null;
        String sha = sp.getString(KEY_DOWNLOADED_APK_SHA256, null);
        return (sha != null && sha.length() == 64) ? sha : null;
    }

    public static synchronized String getCurrentBundleId(Context context) {
        SharedPreferences sp = prefs(context);
        String pendingId = sp.getString(KEY_PENDING_BUNDLE_ID, null);
        if (pendingId != null && !pendingId.isEmpty() && currentServedOtaDir != null) return pendingId;
        String activeId = sp.getString(KEY_ACTIVE_BUNDLE_ID, null);
        if (activeId != null && !activeId.isEmpty() && currentServedOtaDir != null) return activeId;
        return getBuiltInBundleId(context);
    }

    public static synchronized JSObject buildAppInfo(Context context) {
        Context app = context.getApplicationContext();
        SharedPreferences sp = prefs(app);
        long nativeCode = getInstalledVersionCode(app);
        String nativeName = getInstalledVersionName(app);
        boolean otaActive = currentServedOtaDir != null;

        String bundleId;
        String bundleVersion;
        if (otaActive) {
            String pendingId = sp.getString(KEY_PENDING_BUNDLE_ID, null);
            if (pendingId != null && !pendingId.isEmpty()) {
                bundleId = pendingId;
                bundleVersion = sp.getString(KEY_PENDING_BUNDLE_VERSION, nativeName);
            } else {
                bundleId = sp.getString(KEY_ACTIVE_BUNDLE_ID, getBuiltInBundleId(app));
                bundleVersion = sp.getString(KEY_ACTIVE_BUNDLE_VERSION, nativeName);
            }
        } else {
            bundleId = getBuiltInBundleId(app);
            bundleVersion = nativeName;
        }

        boolean canInstall = Build.VERSION.SDK_INT < Build.VERSION_CODES.O
            || app.getPackageManager().canRequestPackageInstalls();
        String failedId = sp.getString(KEY_FAILED_BUNDLE_ID, null);
        String cachedApkSha = getVerifiedCachedApkSha256(app);

        JSObject info = new JSObject();
        info.put("nativeVersionCode", nativeCode);
        info.put("nativeVersionName", nativeName);
        info.put("bundleId", bundleId);
        info.put("bundleVersion", bundleVersion);
        info.put("isOtaActive", otaActive);
        info.put("failedBundleId", failedId != null && !failedId.isEmpty() ? failedId : JSONObject.NULL);
        info.put("canRequestPackageInstalls", canInstall);
        info.put("downloadedApkSha256", cachedApkSha != null ? cachedApkSha : JSONObject.NULL);
        return info;
    }

    public static WebResourceResponse interceptBundledAsset(Context context, WebResourceRequest request) {
        File activeDir = currentServedOtaDir;
        if (activeDir == null || request == null) return null;
        if (!"GET".equalsIgnoreCase(request.getMethod())) return null;
        Uri uri = request.getUrl();
        if (uri == null) return null;
        if (!"https".equalsIgnoreCase(uri.getScheme())) return null;
        if (!"app.thu-phong.local".equalsIgnoreCase(uri.getHost())) return null;
        String path = uri.getPath();
        if (path == null) return null;
        if (!path.startsWith("/assets/dictionaries/") && !path.startsWith("/pdfjs/")) return null;
        if (path.contains("..") || path.contains("\\") || path.indexOf('\0') >= 0) return null;

        File override = new File(activeDir, path.substring(1));
        if (override.isFile()) return null;

        try {
            InputStream stream = context.getApplicationContext().getAssets().open("public" + path);
            String lower = path.toLowerCase(Locale.US);
            String mimeType = "application/octet-stream";
            String encoding = null;
            if (lower.endsWith(".json")) {
                mimeType = "application/json";
                encoding = "UTF-8";
            } else if (lower.endsWith(".txt")) {
                mimeType = "text/plain";
                encoding = "UTF-8";
            } else if (lower.endsWith(".js") || lower.endsWith(".mjs")) {
                mimeType = "text/javascript";
                encoding = "UTF-8";
            } else if (lower.endsWith(".wasm")) {
                mimeType = "application/wasm";
            }
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-cache");
            return new WebResourceResponse(mimeType, encoding, 200, "OK", headers, stream);
        } catch (IOException ignored) {
            return null;
        }
    }

    private static void pruneUnusedBundles(Context context, File keepDir) {
        File root = getOtaRootDir(context);
        File[] children = root.listFiles();
        if (children == null) return;
        String keepCanonical;
        try {
            keepCanonical = keepDir.getCanonicalPath();
        } catch (IOException e) {
            keepCanonical = keepDir.getAbsolutePath();
        }
        for (File child : children) {
            String childPath;
            try {
                childPath = child.getCanonicalPath();
            } catch (IOException e) {
                childPath = child.getAbsolutePath();
            }
            if (!childPath.equals(keepCanonical)) {
                deleteRecursively(child);
            }
        }
    }

    public static void deleteRecursively(File target) {
        if (target == null || !target.exists()) return;
        if (target.isDirectory()) {
            File[] children = target.listFiles();
            if (children != null) {
                for (File child : children) deleteRecursively(child);
            }
        }
        //noinspection ResultOfMethodCallIgnored
        target.delete();
    }
}
