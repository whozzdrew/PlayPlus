package com.playplus.app;

import android.app.UiModeManager;
import android.content.Context;
import android.content.res.Configuration;
import android.os.Bundle;
import android.view.KeyEvent;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private volatile boolean embedMode = false;

    public class TvBridge {
        @JavascriptInterface
        public void setEmbedMode(boolean active) {
            embedMode = active;
        }
    }

    private boolean isTvMode() {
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
                    // When controlling an embedded player iframe, pass D-pad & OK directly to WebView
                    if (!embedMode) {
                        if (keyCode == KeyEvent.KEYCODE_DPAD_UP) { emitKey(webView, "ArrowUp", 38); return true; }
                        if (keyCode == KeyEvent.KEYCODE_DPAD_DOWN) { emitKey(webView, "ArrowDown", 40); return true; }
                        if (keyCode == KeyEvent.KEYCODE_DPAD_LEFT) { emitKey(webView, "ArrowLeft", 37); return true; }
                        if (keyCode == KeyEvent.KEYCODE_DPAD_RIGHT) { emitKey(webView, "ArrowRight", 39); return true; }
                        if (keyCode == KeyEvent.KEYCODE_DPAD_CENTER || keyCode == KeyEvent.KEYCODE_ENTER) {
                            emitKey(webView, "Enter", 13);
                            return true;
                        }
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
