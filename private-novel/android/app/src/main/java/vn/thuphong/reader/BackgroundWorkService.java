package vn.thuphong.reader;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Foreground Service (dataSync) keeping AI translation and offline preload alive
 * when the user switches away from the app or turns off the screen, with live
 * progress notification and an inline Stop action.
 */
public class BackgroundWorkService extends Service {
    public static final String ACTION_UPDATE = "vn.thuphong.reader.action.BG_UPDATE";
    public static final String ACTION_FINISH = "vn.thuphong.reader.action.BG_FINISH";
    public static final String ACTION_STOP = "vn.thuphong.reader.action.BG_STOP";
    public static final String ACTION_STOP_FROM_NOTIFICATION = "vn.thuphong.reader.action.BG_STOP_FROM_NOTIF";

    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_BODY = "body";
    public static final String EXTRA_PROGRESS = "progress";
    public static final String EXTRA_MAX = "max";
    public static final String EXTRA_INDETERMINATE = "indeterminate";
    public static final String EXTRA_TASK_KIND = "taskKind";
    public static final String EXTRA_NOTIFY_RESULT = "notifyResult";

    public static final String CHANNEL_PROGRESS = "thu_phong_bg_progress";
    public static final String CHANNEL_RESULT = "thu_phong_bg_done";

    private static final int NOTIFICATION_ID_ONGOING = 4101;
    private static final int NOTIFICATION_ID_RESULT = 4102;
    private static final long WAKELOCK_TIMEOUT_MS = 30L * 60L * 1000L;
    private static final long KEEPALIVE_PULSE_MS = 15_000L;

    private static final AtomicBoolean RUNNING = new AtomicBoolean(false);
    private static final AtomicBoolean KEEP_ALIVE_REQUESTED = new AtomicBoolean(false);

    @Nullable
    private PowerManager.WakeLock wakeLock;
    @Nullable
    private WifiManager.WifiLock wifiLock;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private String currentTaskKind = "all";

    private final Runnable keepAlivePulse = new Runnable() {
        @Override
        public void run() {
            if (!RUNNING.get()) return;
            BackgroundWorkPlugin.pulseWebViewKeepAlive();
            mainHandler.postDelayed(this, KEEPALIVE_PULSE_MS);
        }
    };

    public static void setKeepAliveRequested(boolean requested) {
        KEEP_ALIVE_REQUESTED.set(requested);
    }

    public static boolean isKeepAliveActive() {
        return RUNNING.get() || KEEP_ALIVE_REQUESTED.get();
    }

    public static boolean isRunning() {
        return RUNNING.get();
    }

    public static void ensureChannels(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;

        NotificationChannel progress = new NotificationChannel(
            CHANNEL_PROGRESS,
            "Tiến độ dịch AI & tải offline",
            NotificationManager.IMPORTANCE_LOW
        );
        progress.setDescription("Hiển thị tiến độ khi dịch AI hoặc tải chương/audio offline chạy nền.");
        progress.setShowBadge(false);
        manager.createNotificationChannel(progress);

        NotificationChannel done = new NotificationChannel(
            CHANNEL_RESULT,
            "Kết quả dịch AI & tải offline",
            NotificationManager.IMPORTANCE_DEFAULT
        );
        done.setDescription("Thông báo khi hoàn tất hoặc gặp lỗi lúc ứng dụng ở nền.");
        manager.createNotificationChannel(done);
    }

    @Override
    public void onCreate() {
        super.onCreate();
        ensureChannels(this);
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(@Nullable Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;
        if (ACTION_STOP_FROM_NOTIFICATION.equals(action)) {
            String kind = intent.getStringExtra(EXTRA_TASK_KIND);
            BackgroundWorkPlugin.dispatchStopRequested(kind != null ? kind : currentTaskKind);
            stopForegroundAndSelf();
            return START_NOT_STICKY;
        }
        if (ACTION_STOP.equals(action)) {
            stopForegroundAndSelf();
            return START_NOT_STICKY;
        }
        if (ACTION_FINISH.equals(action)) {
            boolean notifyResult = intent.getBooleanExtra(EXTRA_NOTIFY_RESULT, false);
            String title = intent.getStringExtra(EXTRA_TITLE);
            String body = intent.getStringExtra(EXTRA_BODY);
            stopForegroundAndSelf();
            if (notifyResult && title != null && !title.isEmpty()) {
                postResultNotification(this, title, body != null ? body : "");
            }
            return START_NOT_STICKY;
        }

        // ACTION_UPDATE (or fallback start)
        String title = intent != null && intent.getStringExtra(EXTRA_TITLE) != null
            ? intent.getStringExtra(EXTRA_TITLE)
            : "Thư Phòng đang chạy nền";
        String body = intent != null && intent.getStringExtra(EXTRA_BODY) != null
            ? intent.getStringExtra(EXTRA_BODY)
            : "Đang xử lý…";
        int progress = intent != null ? Math.max(0, intent.getIntExtra(EXTRA_PROGRESS, 0)) : 0;
        int max = intent != null ? Math.max(0, intent.getIntExtra(EXTRA_MAX, 0)) : 0;
        boolean indeterminate = intent == null || intent.getBooleanExtra(EXTRA_INDETERMINATE, max <= 0);
        String kind = intent != null ? intent.getStringExtra(EXTRA_TASK_KIND) : null;
        if (kind != null && !kind.isEmpty()) currentTaskKind = kind;

        Notification notification = buildProgressNotification(title, body, progress, max, indeterminate, currentTaskKind);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID_ONGOING, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            } else {
                startForeground(NOTIFICATION_ID_ONGOING, notification);
            }
            RUNNING.set(true);
            KEEP_ALIVE_REQUESTED.set(true);
            acquireWakeLock();
            BackgroundWorkPlugin.syncWebViewKeepAlive(true);
            scheduleKeepAlivePulse();
        } catch (RuntimeException e) {
            // Android 12+ may reject startForeground if triggered after app left foreground.
            RUNNING.set(false);
            KEEP_ALIVE_REQUESTED.set(false);
            cancelKeepAlivePulse();
            releaseWakeLock();
            BackgroundWorkPlugin.syncWebViewKeepAlive(false);
            postFallbackNotification(this, notification);
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onTimeout(int startId, int fgsType) {
        // Android 15 (API 35) enforces a 6h/24h quota for dataSync FGS; stop gracefully.
        BackgroundWorkPlugin.dispatchStopRequested("timeout");
        stopForegroundAndSelf();
    }

    @Override
    public void onDestroy() {
        RUNNING.set(false);
        KEEP_ALIVE_REQUESTED.set(false);
        cancelKeepAlivePulse();
        releaseWakeLock();
        BackgroundWorkPlugin.syncWebViewKeepAlive(false);
        super.onDestroy();
    }

    private void scheduleKeepAlivePulse() {
        mainHandler.removeCallbacks(keepAlivePulse);
        mainHandler.postDelayed(keepAlivePulse, KEEPALIVE_PULSE_MS);
    }

    private void cancelKeepAlivePulse() {
        mainHandler.removeCallbacks(keepAlivePulse);
    }

    private void stopForegroundAndSelf() {
        RUNNING.set(false);
        KEEP_ALIVE_REQUESTED.set(false);
        cancelKeepAlivePulse();
        releaseWakeLock();
        BackgroundWorkPlugin.syncWebViewKeepAlive(false);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE);
            } else {
                stopForeground(true);
            }
        } catch (RuntimeException ignored) {
            // Best-effort cleanup if service was not yet in foreground.
        }
        NotificationManagerCompat.from(this).cancel(NOTIFICATION_ID_ONGOING);
        stopSelf();
    }

    private void acquireWakeLock() {
        try {
            if (wakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ThuPhong:BackgroundWork");
                    wakeLock.setReferenceCounted(false);
                }
            }
            if (wakeLock != null) {
                wakeLock.acquire(WAKELOCK_TIMEOUT_MS);
            }
        } catch (RuntimeException ignored) {
            // WakeLock is best-effort; foreground service still elevates process priority.
        }
        try {
            if (wifiLock == null) {
                WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wm != null) {
                    int mode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                        ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                        : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
                    wifiLock = wm.createWifiLock(mode, "ThuPhong:BackgroundWifi");
                    wifiLock.setReferenceCounted(false);
                }
            }
            if (wifiLock != null && !wifiLock.isHeld()) {
                wifiLock.acquire();
            }
        } catch (RuntimeException ignored) {
            // WifiLock is best-effort.
        }
    }

    private void releaseWakeLock() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
        } catch (RuntimeException ignored) {
        }
        try {
            if (wifiLock != null && wifiLock.isHeld()) {
                wifiLock.release();
            }
        } catch (RuntimeException ignored) {
        }
    }

    private PendingIntent openAppIntent() {
        Intent launch = new Intent(this, MainActivity.class);
        launch.setAction(Intent.ACTION_MAIN);
        launch.addCategory(Intent.CATEGORY_LAUNCHER);
        launch.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getActivity(this, 4101, launch, flags);
    }

    private PendingIntent stopActionIntent(String taskKind) {
        Intent stop = new Intent(this, BackgroundWorkService.class);
        stop.setAction(ACTION_STOP_FROM_NOTIFICATION);
        stop.putExtra(EXTRA_TASK_KIND, taskKind);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getService(this, 4102, stop, flags);
    }

    private Notification buildProgressNotification(
        String title,
        String body,
        int progress,
        int max,
        boolean indeterminate,
        String taskKind
    ) {
        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_PROGRESS)
            .setSmallIcon(R.drawable.thu_phong)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(openAppIntent())
            .addAction(0, "Dừng", stopActionIntent(taskKind));

        if (indeterminate || max <= 0) {
            builder.setProgress(0, 0, true);
        } else {
            builder.setProgress(max, Math.min(progress, max), false);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE);
        }
        return builder.build();
    }

    private static void postFallbackNotification(Context context, Notification notification) {
        try {
            NotificationManagerCompat.from(context).notify(NOTIFICATION_ID_ONGOING, notification);
        } catch (SecurityException ignored) {
            // POST_NOTIFICATIONS denied on Android 13+; continue silently.
        }
    }

    public static void postResultNotification(Context context, String title, String body) {
        ensureChannels(context);
        Intent launch = new Intent(context, MainActivity.class);
        launch.setAction(Intent.ACTION_MAIN);
        launch.addCategory(Intent.CATEGORY_LAUNCHER);
        launch.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent tap = PendingIntent.getActivity(context, 4103, launch, flags);
        Notification notification = new NotificationCompat.Builder(context, CHANNEL_RESULT)
            .setSmallIcon(R.drawable.thu_phong)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setContentIntent(tap)
            .build();
        try {
            NotificationManagerCompat.from(context).notify(NOTIFICATION_ID_RESULT, notification);
        } catch (SecurityException ignored) {
            // POST_NOTIFICATIONS denied on Android 13+; ignore safely.
        }
    }
}
