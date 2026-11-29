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
    private volatile boolean embedMode = false;
    private volatile boolean tvNavigation = false;

    public class TvBridge {
        @JavascriptInterface
        public void setEmbedMode(boolean active) {
            embedMode = active;
        }

        @JavascriptInterface
        public void setTvNavigation(boolean active) {
            tvNavigation = active;
        }

        @JavascriptInterface
        public void tapCenter() {
            final WebView webView = getBridge() != null ? getBridge().getWebView() : null;
            if (webView == null) return;
            webView.post(() -> {
                float x = webView.getWidth() / 2f;
                float y = webView.getHeight() / 2f;
                if (x <= 0 || y <= 0) return;
                long downTime = SystemClock.uptimeMillis();
                MotionEvent down = MotionEvent.obtain(downTime, downTime, MotionEvent.ACTION_DOWN, x, y, 0);
                MotionEvent up = MotionEvent.obtain(downTime, downTime + 40, MotionEvent.ACTION_UP, x, y, 0);
                webView.dispatchTouchEvent(down);
                webView.dispatchTouchEvent(up);
                down.recycle();
                up.recycle();
            });
        }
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
            "window.dispatchEvent(new KeyboardEvent('keydown', { key: '" + key + "', keyCode: " + keyCode + ", bubbles: true, cancelable: true }));",
            null
        );
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (event.getAction() == KeyEvent.ACTION_DOWN) {
            int keyCode = event.getKeyCode();
            WebView webView = getBridge() != null ? getBridge().getWebView() : null;

            if (webView != null) {
                if (isTvMode()) {
                    if (keyCode == KeyEvent.KEYCODE_BACK) {
                        embedMode = false;
                        emitKey(webView, "Escape", 27);
                        return true;
                    }
                    if (keyCode == KeyEvent.KEYCODE_MENU) {
                        embedMode = false;
                        emitKey(webView, "ContextMenu", 93);
                        return true;
                    }
                    // When controlling an embedded player iframe, pass D-pad, OK, and media keys directly to WebView
                    if (embedMode) {
                        return super.dispatchKeyEvent(event);
                    }
                    if (keyCode == KeyEvent.KEYCODE_DPAD_UP) { emitKey(webView, "ArrowUp", 38); return true; }
                    if (keyCode == KeyEvent.KEYCODE_DPAD_DOWN) { emitKey(webView, "ArrowDown", 40); return true; }
                    if (keyCode == KeyEvent.KEYCODE_DPAD_LEFT) { emitKey(webView, "ArrowLeft", 37); return true; }
                    if (keyCode == KeyEvent.KEYCODE_DPAD_RIGHT) { emitKey(webView, "ArrowRight", 39); return true; }
                    if (keyCode == KeyEvent.KEYCODE_DPAD_CENTER || keyCode == KeyEvent.KEYCODE_ENTER) {
                        emitKey(webView, "Enter", 13);
                        return true;
                    }
                }
                if (keyCode == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE || keyCode == KeyEvent.KEYCODE_MEDIA_PLAY || keyCode == KeyEvent.KEYCODE_MEDIA_PAUSE) {
                    emitKey(webView, "MediaPlayPause", 85);
                    return true;
                }
                if (keyCode == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD) {
                    emitKey(webView, "MediaFastForward", 90);
                    return true;
                }
                if (keyCode == KeyEvent.KEYCODE_MEDIA_REWIND) {
                    emitKey(webView, "MediaRewind", 89);
                    return true;
                }
            }
        }
        return super.dispatchKeyEvent(event);
    }
}
