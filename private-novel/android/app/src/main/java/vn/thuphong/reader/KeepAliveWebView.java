package vn.thuphong.reader;

import android.content.Context;
import android.os.Build;
import android.util.AttributeSet;
import android.view.View;
import android.webkit.WebView;
import com.getcapacitor.CapacitorWebView;

/**
 * CapacitorWebView subclass that preserves renderer priority and Chromium visibility
 * while BackgroundWorkService is running, and restores WebView pause state when
 * background work finishes with the window hidden.
 */
public class KeepAliveWebView extends CapacitorWebView {
    private int lastRealWindowVisibility = View.VISIBLE;
    private int lastRealViewVisibility = View.VISIBLE;
    private boolean keepAliveActive = false;
    private boolean pausedForBackground = false;

    public KeepAliveWebView(Context context, AttributeSet attrs) {
        super(context, attrs);
    }

    @Override
    protected void onWindowVisibilityChanged(int visibility) {
        lastRealWindowVisibility = visibility;
        if (keepAliveActive && visibility != View.VISIBLE) {
            super.onWindowVisibilityChanged(View.VISIBLE);
            return;
        }
        super.onWindowVisibilityChanged(visibility);
        if (visibility == View.VISIBLE && pausedForBackground) {
            pausedForBackground = false;
            onResume();
            resumeTimers();
        }
    }

    @Override
    protected void onVisibilityChanged(View changedView, int visibility) {
        if (changedView == this) {
            lastRealViewVisibility = visibility;
        }
        if (keepAliveActive && visibility != View.VISIBLE) {
            super.onVisibilityChanged(changedView, View.VISIBLE);
            return;
        }
        super.onVisibilityChanged(changedView, visibility);
    }

    public void onHostResume() {
        if (pausedForBackground) {
            pausedForBackground = false;
            onResume();
            resumeTimers();
        }
    }

    public void setBackgroundKeepAlive(boolean active) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            setRendererPriorityPolicy(
                active ? WebView.RENDERER_PRIORITY_IMPORTANT : WebView.RENDERER_PRIORITY_BOUND,
                !active
            );
        }
        boolean changed = (keepAliveActive != active);
        keepAliveActive = active;
        if (active) {
            pausedForBackground = false;
            onResume();
            resumeTimers();
            if (changed || lastRealWindowVisibility != View.VISIBLE) {
                super.onWindowVisibilityChanged(View.VISIBLE);
            }
            if (lastRealViewVisibility != View.VISIBLE) {
                super.onVisibilityChanged(this, View.VISIBLE);
            }
        } else {
            if (lastRealWindowVisibility == View.VISIBLE) {
                if (pausedForBackground) {
                    pausedForBackground = false;
                    onResume();
                    resumeTimers();
                }
            } else if (changed) {
                if (lastRealViewVisibility != View.VISIBLE) {
                    super.onVisibilityChanged(this, lastRealViewVisibility);
                }
                super.onWindowVisibilityChanged(lastRealWindowVisibility);
                if (!pausedForBackground) {
                    pausedForBackground = true;
                    onPause();
                }
            }
        }
    }

    public void pulseBackgroundKeepAlive() {
        if (!keepAliveActive) return;
        pausedForBackground = false;
        onResume();
        resumeTimers();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        }
        super.onWindowVisibilityChanged(View.VISIBLE);
    }
}
