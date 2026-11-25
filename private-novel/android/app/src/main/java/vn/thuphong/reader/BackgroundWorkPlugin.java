package vn.thuphong.reader;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.lang.ref.WeakReference;

/**
 * Capacitor plugin bridging JS AI translation / offline preload progress to
 * {@link BackgroundWorkService} and relaying Stop actions back to JS.
 */
@CapacitorPlugin(
    name = "BackgroundWork",
    permissions = {
        @Permission(alias = "notifications", strings = {Manifest.permission.POST_NOTIFICATIONS})
    }
)
public class BackgroundWorkPlugin extends Plugin {
    private static volatile WeakReference<BackgroundWorkPlugin> activeInstance = new WeakReference<>(null);
    private volatile boolean inForeground = true;

    @Override
    public void load() {
        super.load();
        activeInstance = new WeakReference<>(this);
        BackgroundWorkService.ensureChannels(getContext());
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        inForeground = true;
    }

    @Override
    protected void handleOnPause() {
        inForeground = false;
        super.handleOnPause();
    }

    @Override
    protected void handleOnDestroy() {
        BackgroundWorkPlugin current = activeInstance.get();
        if (current == this) {
            activeInstance = new WeakReference<>(null);
        }
        super.handleOnDestroy();
    }

    static void dispatchStopRequested(String taskKind) {
        BackgroundWorkPlugin plugin = activeInstance.get();
        if (plugin == null) return;
        JSObject payload = new JSObject();
        payload.put("taskKind", taskKind != null ? taskKind : "all");
        plugin.notifyListeners("stopRequested", payload, true);
    }

    @PluginMethod
    public void ensureNotificationPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            JSObject out = new JSObject();
            out.put("granted", true);
            call.resolve(out);
            return;
        }
        if (getPermissionState("notifications") == PermissionState.GRANTED) {
            JSObject out = new JSObject();
            out.put("granted", true);
            call.resolve(out);
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationsPermissionCallback");
    }

    @PermissionCallback
    private void notificationsPermissionCallback(PluginCall call) {
        JSObject out = new JSObject();
        out.put("granted", getPermissionState("notifications") == PermissionState.GRANTED);
        call.resolve(out);
    }

    @PluginMethod
    public void update(PluginCall call) {
        Context context = getContext();
        String title = call.getString("title", "Thư Phòng đang chạy nền");
        String body = call.getString("body", "Đang xử lý…");
        int progress = call.getInt("progress", 0);
        int max = call.getInt("max", 0);
        boolean indeterminate = Boolean.TRUE.equals(call.getBoolean("indeterminate", max <= 0));
        String taskKind = call.getString("taskKind", "all");

        Intent intent = new Intent(context, BackgroundWorkService.class);
        intent.setAction(BackgroundWorkService.ACTION_UPDATE);
        intent.putExtra(BackgroundWorkService.EXTRA_TITLE, title);
        intent.putExtra(BackgroundWorkService.EXTRA_BODY, body);
        intent.putExtra(BackgroundWorkService.EXTRA_PROGRESS, progress);
        intent.putExtra(BackgroundWorkService.EXTRA_MAX, max);
        intent.putExtra(BackgroundWorkService.EXTRA_INDETERMINATE, indeterminate);
        intent.putExtra(BackgroundWorkService.EXTRA_TASK_KIND, taskKind);

        try {
            if (BackgroundWorkService.isRunning()) {
                context.startService(intent);
            } else {
                ContextCompat.startForegroundService(context, intent);
            }
        } catch (RuntimeException ignored) {
            // Avoid crashing if OS disallows FGS launch while already backgrounded.
        }
        call.resolve();
    }

    @PluginMethod
    public void finish(PluginCall call) {
        Context context = getContext();
        String title = call.getString("title", "");
        String body = call.getString("body", "");
        boolean notifyIfBackground = Boolean.TRUE.equals(call.getBoolean("notifyIfBackground", true));
        boolean shouldNotify = notifyIfBackground && !inForeground && title != null && !title.isEmpty();

        if (BackgroundWorkService.isRunning()) {
            Intent intent = new Intent(context, BackgroundWorkService.class);
            intent.setAction(BackgroundWorkService.ACTION_FINISH);
            intent.putExtra(BackgroundWorkService.EXTRA_TITLE, title);
            intent.putExtra(BackgroundWorkService.EXTRA_BODY, body);
            intent.putExtra(BackgroundWorkService.EXTRA_NOTIFY_RESULT, shouldNotify);
            try {
                context.startService(intent);
            } catch (RuntimeException ignored) {
                if (shouldNotify) BackgroundWorkService.postResultNotification(context, title, body != null ? body : "");
            }
        } else if (shouldNotify) {
            BackgroundWorkService.postResultNotification(context, title, body != null ? body : "");
        }
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        Context context = getContext();
        if (BackgroundWorkService.isRunning()) {
            Intent intent = new Intent(context, BackgroundWorkService.class);
            intent.setAction(BackgroundWorkService.ACTION_STOP);
            try {
                context.startService(intent);
            } catch (RuntimeException ignored) {
            }
        }
        call.resolve();
    }
}
