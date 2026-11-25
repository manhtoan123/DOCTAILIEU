package vn.thuphong.reader;

import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {
    private static final String ANDROID_APP_ORIGIN = "https://app.thu-phong.local";
    private static final String PROD_HOST = "thu-phong-private.pages.dev";
    private static final Pattern SHA256_RE = Pattern.compile("^[a-f0-9]{64}$");
    private static final Pattern BUNDLE_ID_RE = Pattern.compile("^[A-Za-z0-9._-]{1,80}$");
    private static final long MAX_OTA_BYTES = 25L * 1024L * 1024L;
    private static final long MAX_OTA_UNCOMPRESSED_BYTES = 40L * 1024L * 1024L;
    private static final int MAX_OTA_ENTRIES = 500;
    private static final long MAX_APK_BYTES = 120L * 1024L * 1024L;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final AtomicBoolean busy = new AtomicBoolean(false);

    @PluginMethod
    public void getAppInfo(PluginCall call) {
        call.resolve(OtaBundleManager.buildAppInfo(getContext()));
    }

    @PluginMethod
    public void confirmBundleReady(PluginCall call) {
        call.resolve(OtaBundleManager.confirmBundleReady(getContext()));
    }

    @PluginMethod
    public void resetOtaBundle(PluginCall call) {
        OtaBundleManager.resetToBuiltIn(getContext(), getBridge());
        call.resolve();
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Intent intent = new Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + getContext().getPackageName())
            );
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
        }
        call.resolve();
    }

    @PluginMethod
    public void installDownloadedApk(PluginCall call) {
        Context context = getContext();
        String expectedSha = call.getString("sha256", "");
        if (expectedSha != null) expectedSha = expectedSha.toLowerCase(Locale.US);
        File apkFile = OtaBundleManager.getCachedApkFile(context);
        if (!apkFile.isFile()) {
            call.reject("Chưa có file APK đã tải trên thiết bị.");
            return;
        }
        String recordedSha = OtaBundleManager.getVerifiedCachedApkSha256(context);
        if (recordedSha == null || (!expectedSha.isEmpty() && !expectedSha.equals(recordedSha))) {
            call.reject("File APK tạm không khớp bản mới nhất. Hãy tải lại.");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.getPackageManager().canRequestPackageInstalls()) {
            JSObject out = new JSObject();
            out.put("status", "permission_required");
            out.put("sha256", recordedSha);
            call.resolve(out);
            return;
        }
        try {
            String actualSha = sha256File(apkFile);
            if (!actualSha.equals(recordedSha)) {
                OtaBundleManager.deleteRecursively(apkFile);
                call.reject("Kiểm tra toàn vẹn APK thất bại. Hãy tải lại.");
                return;
            }
            launchApkInstaller(context, apkFile);
            JSObject out = new JSObject();
            out.put("status", "installer_launched");
            out.put("sha256", recordedSha);
            call.resolve(out);
        } catch (Exception e) {
            call.reject("Không thể mở trình cài đặt Android: " + e.getMessage());
        }
    }

    @PluginMethod
    public void downloadAndApplyOta(PluginCall call) {
        String url = call.getString("url", "");
        String expectedSha = call.getString("sha256", "").toLowerCase(Locale.US);
        long expectedBytes = readExactLong(call, "bytes");
        String bundleId = call.getString("bundleId", "");
        String versionName = call.getString("versionName", "");
        String authToken = call.getString("authToken", null);

        if (!SHA256_RE.matcher(expectedSha).matches()
            || !BUNDLE_ID_RE.matcher(bundleId).matches()
            || versionName.isEmpty()
            || expectedBytes <= 0
            || expectedBytes > MAX_OTA_BYTES
            || !isAllowedDownloadUrl(url, "ota", expectedSha)) {
            call.reject("Thông tin gói cập nhật OTA không hợp lệ.");
            return;
        }
        if (!busy.compareAndSet(false, true)) {
            call.reject("Đang có một lượt cập nhật khác chạy.");
            return;
        }

        executor.execute(() -> {
            File zipFile = null;
            File stagingDir = null;
            try {
                Context context = getContext();
                File cacheDir = new File(context.getCacheDir(), OtaBundleManager.APK_CACHE_DIR);
                if (!cacheDir.exists() && !cacheDir.mkdirs()) {
                    throw new IOException("Không tạo được thư mục tạm.");
                }
                zipFile = new File(cacheDir, "ota-" + UUID.randomUUID() + ".zip");
                downloadAndVerify(url, expectedBytes, expectedSha, authToken, zipFile);

                emitProgress("extracting", expectedBytes, expectedBytes);
                File otaRoot = OtaBundleManager.getOtaRootDir(context);
                if (!otaRoot.exists() && !otaRoot.mkdirs()) {
                    throw new IOException("Không tạo được thư mục gói cập nhật.");
                }
                stagingDir = new File(otaRoot, "staging-" + UUID.randomUUID());
                if (!stagingDir.mkdirs()) {
                    throw new IOException("Không tạo được thư mục giải nén tạm.");
                }
                extractZipSafely(zipFile, stagingDir);
                if (!OtaBundleManager.isValidBundleDir(stagingDir)) {
                    throw new IOException("Gói cập nhật thiếu index.html.");
                }

                File finalDir = new File(otaRoot, bundleId);
                if (finalDir.exists()) {
                    OtaBundleManager.deleteRecursively(finalDir);
                }
                if (!stagingDir.renameTo(finalDir)) {
                    throw new IOException("Không thể kích hoạt thư mục bản cập nhật mới.");
                }
                stagingDir = null;

                JSObject result = new JSObject();
                result.put("status", "applying");
                result.put("bundleId", bundleId);
                call.resolve(result);

                OtaBundleManager.activatePendingOta(context, getBridge(), bundleId, versionName, finalDir);
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "Cập nhật nhanh thất bại.");
            } finally {
                if (zipFile != null) OtaBundleManager.deleteRecursively(zipFile);
                if (stagingDir != null) OtaBundleManager.deleteRecursively(stagingDir);
                busy.set(false);
            }
        });
    }

    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        String url = call.getString("url", "");
        String expectedSha = call.getString("sha256", "").toLowerCase(Locale.US);
        long expectedBytes = readExactLong(call, "bytes");
        long versionCode = readExactLong(call, "versionCode");
        String authToken = call.getString("authToken", null);

        Context context = getContext();
        long currentCode = OtaBundleManager.getInstalledVersionCode(context);
        if (!SHA256_RE.matcher(expectedSha).matches()
            || expectedBytes <= 0
            || expectedBytes > MAX_APK_BYTES
            || versionCode <= currentCode
            || !isAllowedDownloadUrl(url, "apk", expectedSha)) {
            call.reject("Thông tin bản APK mới không hợp lệ.");
            return;
        }
        if (!busy.compareAndSet(false, true)) {
            call.reject("Đang có một lượt cập nhật khác chạy.");
            return;
        }

        executor.execute(() -> {
            File partFile = null;
            try {
                File apkFile = OtaBundleManager.getCachedApkFile(context);
                File parent = apkFile.getParentFile();
                if (parent != null && !parent.exists() && !parent.mkdirs()) {
                    throw new IOException("Không tạo được thư mục tải APK.");
                }
                partFile = new File(parent, OtaBundleManager.APK_FILE_NAME + ".part");
                downloadAndVerify(url, expectedBytes, expectedSha, authToken, partFile);

                if (apkFile.exists()) OtaBundleManager.deleteRecursively(apkFile);
                if (!partFile.renameTo(apkFile)) {
                    throw new IOException("Không thể lưu file APK đã xác minh.");
                }
                partFile = null;
                OtaBundleManager.recordDownloadedApk(context, expectedSha, versionCode);

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    && !context.getPackageManager().canRequestPackageInstalls()) {
                    JSObject result = new JSObject();
                    result.put("status", "permission_required");
                    result.put("sha256", expectedSha);
                    call.resolve(result);
                    return;
                }

                launchApkInstaller(context, apkFile);
                JSObject result = new JSObject();
                result.put("status", "installer_launched");
                result.put("sha256", expectedSha);
                call.resolve(result);
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "Tải APK mới thất bại.");
            } finally {
                if (partFile != null) OtaBundleManager.deleteRecursively(partFile);
                busy.set(false);
            }
        });
    }

    private static long readExactLong(PluginCall call, String key) {
        Object value = call.getData() != null ? call.getData().opt(key) : null;
        if (value instanceof Long) return (Long) value;
        if (value instanceof Integer) return ((Integer) value).longValue();
        if (value instanceof Number) {
            double d = ((Number) value).doubleValue();
            if (Double.isFinite(d) && d == Math.rint(d) && d >= 0 && d <= Long.MAX_VALUE) {
                return (long) d;
            }
        }
        return -1L;
    }

    private boolean isAllowedDownloadUrl(String urlStr, String kind, String expectedSha) {
        if (urlStr == null || urlStr.isEmpty()) return false;
        Uri uri = Uri.parse(urlStr);
        if (uri == null) return false;
        String expectedPath = "/api/app/update/" + kind + "/" + expectedSha;
        if (!expectedPath.equals(uri.getPath())) return false;
        String scheme = uri.getScheme();
        String host = uri.getHost();
        if ("https".equalsIgnoreCase(scheme) && PROD_HOST.equalsIgnoreCase(host)) {
            return true;
        }
        boolean debuggable = (getContext().getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        return debuggable
            && "http".equalsIgnoreCase(scheme)
            && ("127.0.0.1".equals(host) || "localhost".equalsIgnoreCase(host));
    }

    private void downloadAndVerify(
        String urlStr,
        long expectedBytes,
        String expectedSha,
        String authToken,
        File targetFile
    ) throws Exception {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(20_000);
            conn.setReadTimeout(60_000);
            conn.setRequestMethod("GET");
            conn.setRequestProperty("Origin", ANDROID_APP_ORIGIN);
            if (authToken != null && !authToken.isEmpty()) {
                conn.setRequestProperty("Authorization", "Bearer " + authToken);
            }

            int status = conn.getResponseCode();
            if (status != 200) {
                throw new IOException("Máy chủ trả mã lỗi HTTP " + status + ".");
            }
            long contentLength = conn.getContentLengthLong();
            if (contentLength > 0 && contentLength != expectedBytes) {
                throw new IOException("Kích thước tệp từ máy chủ không khớp manifest.");
            }

            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            long received = 0L;
            long lastEmitTime = 0L;
            emitProgress("downloading", 0L, expectedBytes);

            try (InputStream in = new BufferedInputStream(conn.getInputStream(), 32 * 1024);
                 FileOutputStream out = new FileOutputStream(targetFile)) {
                byte[] buf = new byte[32 * 1024];
                int n;
                while ((n = in.read(buf)) != -1) {
                    received += n;
                    if (received > expectedBytes) {
                        throw new IOException("Tệp tải về vượt quá kích thước khai báo.");
                    }
                    digest.update(buf, 0, n);
                    out.write(buf, 0, n);

                    long now = System.currentTimeMillis();
                    if (now - lastEmitTime >= 150L || received == expectedBytes) {
                        lastEmitTime = now;
                        emitProgress("downloading", received, expectedBytes);
                    }
                }
                out.getFD().sync();
            }

            if (received != expectedBytes) {
                throw new IOException("Tệp tải về chưa đủ dung lượng (" + received + "/" + expectedBytes + " byte).");
            }
            emitProgress("verifying", expectedBytes, expectedBytes);
            String actualSha = bytesToHex(digest.digest());
            if (!actualSha.equalsIgnoreCase(expectedSha)) {
                throw new IOException("Mã kiểm tra SHA-256 không khớp. Đã hủy cập nhật để bảo vệ ứng dụng.");
            }
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static void extractZipSafely(File zipFile, File destDir) throws IOException {
        String canonicalRoot = destDir.getCanonicalPath() + File.separator;
        int entryCount = 0;
        long totalUncompressed = 0L;
        byte[] buf = new byte[32 * 1024];

        try (ZipInputStream zis = new ZipInputStream(new BufferedInputStream(new FileInputStream(zipFile)))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                entryCount++;
                if (entryCount > MAX_OTA_ENTRIES) {
                    throw new IOException("Gói cập nhật vượt quá số lượng tệp cho phép.");
                }
                String name = entry.getName();
                if (name == null || name.isEmpty() || name.startsWith("/") || name.contains("\\") || name.contains("..")) {
                    throw new IOException("Đường dẫn tệp trong gói cập nhật không hợp lệ.");
                }
                File outFile = new File(destDir, name);
                String canonicalOut = outFile.getCanonicalPath();
                if (!canonicalOut.startsWith(canonicalRoot)) {
                    throw new IOException("Phát hiện đường dẫn thoát khỏi thư mục cập nhật.");
                }
                if (entry.isDirectory()) {
                    if (!outFile.exists() && !outFile.mkdirs()) {
                        throw new IOException("Không tạo được thư mục giải nén.");
                    }
                } else {
                    File parent = outFile.getParentFile();
                    if (parent != null && !parent.exists() && !parent.mkdirs()) {
                        throw new IOException("Không tạo được thư mục con giải nén.");
                    }
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        int n;
                        while ((n = zis.read(buf)) != -1) {
                            totalUncompressed += n;
                            if (totalUncompressed > MAX_OTA_UNCOMPRESSED_BYTES) {
                                throw new IOException("Dung lượng giải nén vượt quá giới hạn an toàn.");
                            }
                            fos.write(buf, 0, n);
                        }
                    }
                }
                zis.closeEntry();
            }
        }
    }

    private static void launchApkInstaller(Context context, File apkFile) {
        Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", apkFile);
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        context.startActivity(intent);
    }

    private void emitProgress(String phase, long receivedBytes, long totalBytes) {
        JSObject data = new JSObject();
        data.put("phase", phase);
        data.put("receivedBytes", receivedBytes);
        data.put("totalBytes", totalBytes);
        int percent = totalBytes > 0 ? (int) Math.min(100L, (receivedBytes * 100L) / totalBytes) : 0;
        data.put("percent", percent);
        notifyListeners("updateProgress", data);
    }

    private static String sha256File(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new BufferedInputStream(new FileInputStream(file), 32 * 1024)) {
            byte[] buf = new byte[32 * 1024];
            int n;
            while ((n = in.read(buf)) != -1) digest.update(buf, 0, n);
        }
        return bytesToHex(digest.digest());
    }

    private static String bytesToHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.US, "%02x", b & 0xff));
        }
        return sb.toString();
    }

    @Override
    protected void handleOnDestroy() {
        executor.shutdownNow();
        super.handleOnDestroy();
    }
}
