package vn.thuphong.reader;

import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.ViewGroup;
import android.view.ViewParent;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import com.getcapacitor.Logger;
import com.getcapacitor.ServerPath;
import java.io.File;

public class MainActivity extends BridgeActivity {
    private static final String TAG = "ThuPhongMain";
    private static final String ALLOWED_ORIGIN = "https://app.thu-phong.local";
    private static final String STATE_RECOVERY_URL = "thu_phong_recovery_url";
    private static final long CRASH_WINDOW_MS = 30_000L;
    private static final int MAX_CONSECUTIVE_CRASHES = 3;

    private static volatile String pendingRecoveryUrl = null;
    private static long lastRenderCrashAtMs = 0L;
    private static int consecutiveRenderCrashes = 0;

    private boolean activityStarted = false;
    private boolean pendingRendererRecreate = false;
    private boolean rendererDestroyed = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        if (savedInstanceState != null && pendingRecoveryUrl == null) {
            pendingRecoveryUrl = savedInstanceState.getString(STATE_RECOVERY_URL, null);
        }
        registerPlugin(ReaderScreenPlugin.class);
        registerPlugin(AppUpdaterPlugin.class);
        registerPlugin(BackgroundWorkPlugin.class);
        registerPlugin(MediaControlsPlugin.class);
        File startupOta = OtaBundleManager.resolveStartupBundle(this);
        if (startupOta != null) {
            bridgeBuilder.setServerPath(new ServerPath(ServerPath.PathType.BASE_PATH, startupOta.getAbsolutePath()));
        }
        super.onCreate(savedInstanceState);
    }

    @Override
    public void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (pendingRecoveryUrl != null) {
            outState.putString(STATE_RECOVERY_URL, pendingRecoveryUrl);
        }
    }

    @Override
    protected void load() {
        super.load();
        if (bridge == null) return;
        bridge.setWebViewClient(new BridgeWebViewClient(bridge) {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                WebResourceResponse fallback = OtaBundleManager.interceptBundledAsset(MainActivity.this, request);
                if (fallback != null) return fallback;
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (url != null && url.startsWith(ALLOWED_ORIGIN)) {
                    consecutiveRenderCrashes = 0;
                }
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                boolean handledByListener = super.onRenderProcessGone(view, detail);
                if (bridge == null || view != bridge.getWebView()) {
                    return handledByListener;
                }
                boolean crashed = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && detail != null && detail.didCrash();
                Logger.warn(TAG, "WebView render process gone (didCrash=" + crashed + ", started=" + activityStarted + ")");
                if (isFinishing() || isDestroyed()) {
                    return true;
                }
                long now = SystemClock.elapsedRealtime();
                if (now - lastRenderCrashAtMs > CRASH_WINDOW_MS) {
                    consecutiveRenderCrashes = 0;
                }
                lastRenderCrashAtMs = now;
                consecutiveRenderCrashes++;
                if (consecutiveRenderCrashes > MAX_CONSECUTIVE_CRASHES) {
                    Logger.error(TAG, "Too many consecutive WebView renderer deaths; deferring to system.", null);
                    return false;
                }

                String currentUrl = view.getUrl();
                if (currentUrl != null && currentUrl.startsWith(ALLOWED_ORIGIN + "/")) {
                    pendingRecoveryUrl = currentUrl;
                }

                if (view instanceof KeepAliveWebView) {
                    try {
                        ((KeepAliveWebView) view).setBackgroundKeepAlive(false);
                    } catch (RuntimeException ignored) {
                    }
                }
                if (BackgroundWorkService.isKeepAliveActive()) {
                    // Stop orphaned FGS because the JS execution context in the dead renderer is gone.
                    BackgroundWorkService.setKeepAliveRequested(false);
                    try {
                        Intent stopIntent = new Intent(MainActivity.this, BackgroundWorkService.class);
                        stopIntent.setAction(BackgroundWorkService.ACTION_STOP);
                        startService(stopIntent);
                    } catch (RuntimeException ignored) {
                    }
                }
                rendererDestroyed = true;
                ViewParent parent = view.getParent();
                if (parent instanceof ViewGroup) {
                    ((ViewGroup) parent).removeView(view);
                }
                try {
                    view.destroy();
                } catch (RuntimeException ignored) {
                }

                if (!activityStarted) {
                    pendingRendererRecreate = true;
                    return true;
                }

                runOnUiThread(() -> {
                    if (!isFinishing() && !isDestroyed()) {
                        recreate();
                    }
                });
                return true;
            }
        });
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            ServiceWorkerController.getInstance().setServiceWorkerClient(new ServiceWorkerClient() {
                @Override
                public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) {
                    WebResourceResponse fallback = OtaBundleManager.interceptBundledAsset(MainActivity.this, request);
                    if (fallback != null) return fallback;
                    return bridge.getLocalServer().shouldInterceptRequest(request);
                }
            });
        }
        OtaBundleManager.startWatchdogIfPending(this, bridge);

        String recoverUrl = pendingRecoveryUrl;
        pendingRecoveryUrl = null;
        if (recoverUrl != null && recoverUrl.startsWith(ALLOWED_ORIGIN + "/")) {
            String appUrl = bridge.getAppUrl();
            if (!recoverUrl.equals(appUrl) && !recoverUrl.equals(appUrl + "/")) {
                WebView webView = bridge.getWebView();
                if (webView != null) {
                    webView.post(() -> webView.loadUrl(recoverUrl));
                }
            }
        }
    }

    @Override
    public void onStart() {
        super.onStart();
        activityStarted = true;
        if (pendingRendererRecreate) {
            pendingRendererRecreate = false;
            recreate();
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        if (pendingRendererRecreate) {
            pendingRendererRecreate = false;
            recreate();
            return;
        }
        if (rendererDestroyed) return;
        if (bridge != null && bridge.getWebView() instanceof KeepAliveWebView) {
            ((KeepAliveWebView) bridge.getWebView()).onHostResume();
        }
        syncKeepAliveState();
    }

    @Override
    public void onPause() {
        super.onPause();
        keepWebViewAliveInBackground();
    }

    @Override
    public void onStop() {
        activityStarted = false;
        super.onStop();
        keepWebViewAliveInBackground();
    }

    @Override
    public void onDestroy() {
        if (!rendererDestroyed && bridge != null && bridge.getWebView() instanceof KeepAliveWebView) {
            try {
                ((KeepAliveWebView) bridge.getWebView()).setBackgroundKeepAlive(false);
            } catch (RuntimeException ignored) {
            }
        }
        super.onDestroy();
    }

    private void syncKeepAliveState() {
        if (rendererDestroyed || bridge == null) return;
        WebView webView = bridge.getWebView();
        if (webView instanceof KeepAliveWebView) {
            ((KeepAliveWebView) webView).setBackgroundKeepAlive(BackgroundWorkService.isKeepAliveActive());
        }
    }

    private void keepWebViewAliveInBackground() {
        if (rendererDestroyed || !BackgroundWorkService.isKeepAliveActive() || bridge == null) return;
        WebView webView = bridge.getWebView();
        if (webView instanceof KeepAliveWebView) {
            ((KeepAliveWebView) webView).setBackgroundKeepAlive(true);
        } else if (webView != null) {
            webView.onResume();
            webView.resumeTimers();
        }
    }
}
