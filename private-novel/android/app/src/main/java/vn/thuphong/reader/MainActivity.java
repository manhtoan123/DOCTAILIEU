package vn.thuphong.reader;

import android.os.Build;
import android.os.Bundle;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import com.getcapacitor.ServerPath;
import java.io.File;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ReaderScreenPlugin.class);
        registerPlugin(AppUpdaterPlugin.class);
        registerPlugin(BackgroundWorkPlugin.class);
        File startupOta = OtaBundleManager.resolveStartupBundle(this);
        if (startupOta != null) {
            bridgeBuilder.setServerPath(new ServerPath(ServerPath.PathType.BASE_PATH, startupOta.getAbsolutePath()));
        }
        super.onCreate(savedInstanceState);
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
    }

    @Override
    public void onPause() {
        super.onPause();
        keepWebViewAliveInBackground();
    }

    @Override
    public void onStop() {
        super.onStop();
        keepWebViewAliveInBackground();
    }

    private void keepWebViewAliveInBackground() {
        if (!BackgroundWorkService.isRunning() || bridge == null) return;
        WebView webView = bridge.getWebView();
        if (webView != null) {
            webView.onResume();
            webView.resumeTimers();
        }
    }
}
