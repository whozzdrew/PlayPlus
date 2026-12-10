package com.playplus.app;

import android.app.UiModeManager;
import android.content.Context;
import android.content.res.Configuration;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private volatile boolean tvNavigation = false;

    public class TvBridge {
        @JavascriptInterface
        public void setEmbedMode(boolean active) {
            // Virtual cursor mode disabled: controls live in Play+ React UI
        }

        @JavascriptInterface
        public void setTvCursorMode(boolean active) {
            // Virtual cursor mode disabled: controls live in Play+ React UI
        }

        @JavascriptInterface
        public void setTvNavigation(boolean active) {
            tvNavigation = active;
        }

        @JavascriptInterface
        public void tapCenter() {
            final WebView webView = getBridge() != null ? getBridge().getWebView() : null;
            if (webView == null) return;
            webView.post(() -> dispatchTap(webView, webView.getWidth() / 2f, webView.getHeight() / 2f));
        }

        @JavascriptInterface
        public void sendSpaceKey() {
            final WebView webView = getBridge() != null ? getBridge().getWebView() : null;
            if (webView == null) return;
            webView.post(() -> {
                webView.dispatchKeyEvent(new KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_SPACE));
                webView.dispatchKeyEvent(new KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_SPACE));
            });
        }

        @JavascriptInterface
        public void sendSeekKey(boolean forward) {
            final WebView webView = getBridge() != null ? getBridge().getWebView() : null;
            if (webView == null) return;
            final int code = forward ? KeyEvent.KEYCODE_DPAD_RIGHT : KeyEvent.KEYCODE_DPAD_LEFT;
            webView.post(() -> {
                webView.dispatchKeyEvent(new KeyEvent(KeyEvent.ACTION_DOWN, code));
                webView.dispatchKeyEvent(new KeyEvent(KeyEvent.ACTION_UP, code));
            });
        }
    }

    private void dispatchTap(WebView webView, float x, float y) {
        if (x <= 0 || y <= 0) return;
        long downTime = SystemClock.uptimeMillis();
        MotionEvent down = MotionEvent.obtain(downTime, downTime, MotionEvent.ACTION_DOWN, x, y, 0);
        MotionEvent up = MotionEvent.obtain(downTime, downTime + 45, MotionEvent.ACTION_UP, x, y, 0);
        webView.dispatchTouchEvent(down);
        webView.dispatchTouchEvent(up);
        down.recycle();
        up.recycle();
    }

    private boolean isTvMode() {
        if (tvNavigation) return true;
        UiModeManager uiModeManager = (UiModeManager) getSystemService(Context.UI_MODE_SERVICE);
        return uiModeManager != null
            && uiModeManager.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION;
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView != null) {
            WebSettings settings = webView.getSettings();
            settings.setSupportMultipleWindows(false);
            settings.setJavaScriptCanOpenWindowsAutomatically(false);
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setDomStorageEnabled(true);
            CookieManager cookieManager = CookieManager.getInstance();
            cookieManager.setAcceptCookie(true);
            cookieManager.setAcceptThirdPartyCookies(webView, true);
            webView.addJavascriptInterface(new TvBridge(), "PlayPlusNative");
        }
    }

    private void emitKey(WebView webView, String key, int keyCode) {
        webView.evaluateJavascript(
            "(function(){var t=document.activeElement&&document.activeElement!==document.body?document.activeElement:window;t.dispatchEvent(new KeyboardEvent('keydown',{key:'" + key + "',keyCode:" + keyCode + ",which:" + keyCode + ",bubbles:true,cancelable:true}));})();",
            null
        );
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        int keyCode = event.getKeyCode();
        WebView webView = getBridge() != null ? getBridge().getWebView() : null;

        if (webView != null) {
            // Always intercept hardware media keys so iframes/WebView never swallow them
            if (keyCode == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE) {
                if (event.getAction() == KeyEvent.ACTION_DOWN) emitKey(webView, "MediaPlayPause", 85);
                return true;
            }
            if (keyCode == KeyEvent.KEYCODE_MEDIA_PLAY) {
                if (event.getAction() == KeyEvent.ACTION_DOWN) emitKey(webView, "MediaPlay", 126);
                return true;
            }
            if (keyCode == KeyEvent.KEYCODE_MEDIA_PAUSE) {
                if (event.getAction() == KeyEvent.ACTION_DOWN) emitKey(webView, "MediaPause", 127);
                return true;
            }
            if (keyCode == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD) {
                if (event.getAction() == KeyEvent.ACTION_DOWN) emitKey(webView, "MediaFastForward", 90);
                return true;
            }
            if (keyCode == KeyEvent.KEYCODE_MEDIA_REWIND) {
                if (event.getAction() == KeyEvent.ACTION_DOWN) emitKey(webView, "MediaRewind", 89);
                return true;
            }

            if (isTvMode()) {
                if (keyCode == KeyEvent.KEYCODE_BACK) {
                    if (event.getAction() == KeyEvent.ACTION_DOWN) emitKey(webView, "Escape", 27);
                    return true;
                }
                if (keyCode == KeyEvent.KEYCODE_MENU) {
                    if (event.getAction() == KeyEvent.ACTION_DOWN) emitKey(webView, "ContextMenu", 93);
                    return true;
                }
            }
        }
        // Let WebView deliver DPAD arrows and Enter/Select natively to JS without evaluateJavascript overhead
        return super.dispatchKeyEvent(event);
    }
}
