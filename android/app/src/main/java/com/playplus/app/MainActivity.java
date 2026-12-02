package com.playplus.app;

import android.app.UiModeManager;
import android.content.Context;
import android.content.res.Configuration;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.FrameLayout;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private volatile boolean tvCursorMode = false;
    private volatile boolean tvNavigation = false;

    private TvCursorView cursorView;
    private float cursorX = 0f;
    private float cursorY = 0f;
    private boolean cursorInitialized = false;
    private final Handler uiHandler = new Handler(Looper.getMainLooper());
    private final Runnable hideCursorRunnable = () -> {
        if (cursorView != null) cursorView.setCursorVisible(false);
    };

    private static class TvCursorView extends View {
        private float x = -100f;
        private float y = -100f;
        private boolean visible = false;
        private final Paint outerShadow = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint ringPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint dotPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final float density;

        TvCursorView(Context ctx) {
            super(ctx);
            density = ctx.getResources().getDisplayMetrics().density;
            setClickable(false);
            setFocusable(false);
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);

            outerShadow.setStyle(Paint.Style.STROKE);
            outerShadow.setColor(Color.argb(170, 0, 0, 0));
            outerShadow.setStrokeWidth(5f * density);

            ringPaint.setStyle(Paint.Style.STROKE);
            ringPaint.setColor(Color.WHITE);
            ringPaint.setStrokeWidth(2.5f * density);

            dotPaint.setStyle(Paint.Style.FILL);
            dotPaint.setColor(Color.WHITE);
        }

        void moveTo(float nx, float ny) {
            x = nx;
            y = ny;
            visible = true;
            invalidate();
        }

        void setCursorVisible(boolean show) {
            if (visible != show) {
                visible = show;
                invalidate();
            }
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            if (!visible) return;
            float r = 12f * density;
            canvas.drawCircle(x, y, r, outerShadow);
            canvas.drawCircle(x, y, r, ringPaint);
            canvas.drawCircle(x, y, 3f * density, dotPaint);
        }
    }

    public class TvBridge {
        @JavascriptInterface
        public void setEmbedMode(boolean active) {
            setTvCursorMode(active);
        }

        @JavascriptInterface
        public void setTvCursorMode(boolean active) {
            tvCursorMode = active;
            uiHandler.post(() -> {
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (!active) {
                    uiHandler.removeCallbacks(hideCursorRunnable);
                    if (cursorView != null) cursorView.setCursorVisible(false);
                    cursorInitialized = false;
                    return;
                }
                if (webView != null && webView.getWidth() > 0 && webView.getHeight() > 0) {
                    // Place cursor near the provider's bottom-left Play/Pause bar
                    cursorX = webView.getWidth() * 0.12f;
                    cursorY = webView.getHeight() * 0.90f;
                    cursorInitialized = true;
                    if (cursorView != null) cursorView.moveTo(cursorX, cursorY);
                    dispatchHover(webView, cursorX, cursorY);
                    scheduleCursorHide();
                }
            });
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

    private void scheduleCursorHide() {
        uiHandler.removeCallbacks(hideCursorRunnable);
        uiHandler.postDelayed(hideCursorRunnable, 4000);
    }

    private void dispatchHover(WebView webView, float x, float y) {
        long now = SystemClock.uptimeMillis();
        MotionEvent.PointerProperties[] props = new MotionEvent.PointerProperties[1];
        props[0] = new MotionEvent.PointerProperties();
        props[0].id = 0;
        props[0].toolType = MotionEvent.TOOL_TYPE_MOUSE;
        MotionEvent.PointerCoords[] coords = new MotionEvent.PointerCoords[1];
        coords[0] = new MotionEvent.PointerCoords();
        coords[0].x = x;
        coords[0].y = y;
        MotionEvent hover = MotionEvent.obtain(
            now, now, MotionEvent.ACTION_HOVER_MOVE,
            1, props, coords, 0, 0, 1f, 1f, 0, 0,
            InputDevice.SOURCE_MOUSE, 0
        );
        webView.dispatchGenericMotionEvent(hover);
        hover.recycle();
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

    private void moveCursor(WebView webView, float dx, float dy) {
        int w = webView.getWidth();
        int h = webView.getHeight();
        if (w <= 0 || h <= 0) return;
        if (!cursorInitialized) {
            cursorX = w * 0.12f;
            cursorY = h * 0.90f;
            cursorInitialized = true;
        }
        cursorX = Math.max(8f, Math.min(w - 8f, cursorX + dx));
        cursorY = Math.max(8f, Math.min(h - 8f, cursorY + dy));
        if (cursorView != null) cursorView.moveTo(cursorX, cursorY);
        dispatchHover(webView, cursorX, cursorY);
        scheduleCursorHide();

        // Notify Play+ top bar only when pointer moves near the top edge
        final boolean nearTop = cursorY < (h * 0.14f);
        webView.evaluateJavascript(
            "window.dispatchEvent(new CustomEvent('playplus:cursor-edge',{detail:{nearTop:" + nearTop + "}}));",
            null
        );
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

        ViewGroup root = findViewById(android.R.id.content);
        if (root != null) {
            cursorView = new TvCursorView(this);
            root.addView(
                cursorView,
                new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                )
            );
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
            // Always intercept media playback keys first so iframes/WebView never swallow them
            if (keyCode == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE || keyCode == KeyEvent.KEYCODE_MEDIA_PLAY || keyCode == KeyEvent.KEYCODE_MEDIA_PAUSE) {
                if (event.getAction() == KeyEvent.ACTION_DOWN) emitKey(webView, "MediaPlayPause", 85);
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
                    if (event.getAction() == KeyEvent.ACTION_DOWN) {
                        tvCursorMode = false;
                        uiHandler.removeCallbacks(hideCursorRunnable);
                        if (cursorView != null) cursorView.setCursorVisible(false);
                        emitKey(webView, "Escape", 27);
                    }
                    return true;
                }
                if (keyCode == KeyEvent.KEYCODE_MENU) {
                    if (event.getAction() == KeyEvent.ACTION_DOWN) {
                        tvCursorMode = false;
                        uiHandler.removeCallbacks(hideCursorRunnable);
                        if (cursorView != null) cursorView.setCursorVisible(false);
                        emitKey(webView, "ContextMenu", 93);
                    }
                    return true;
                }

                // Inside fullscreen embedded movie player: D-pad drives the virtual TV pointer over the provider's original controls
                if (tvCursorMode) {
                    float step = Math.min(68f, 26f + event.getRepeatCount() * 6f);
                    if (keyCode == KeyEvent.KEYCODE_DPAD_UP) {
                        if (event.getAction() == KeyEvent.ACTION_DOWN) moveCursor(webView, 0f, -step);
                        return true;
                    }
                    if (keyCode == KeyEvent.KEYCODE_DPAD_DOWN) {
                        if (event.getAction() == KeyEvent.ACTION_DOWN) moveCursor(webView, 0f, step);
                        return true;
                    }
                    if (keyCode == KeyEvent.KEYCODE_DPAD_LEFT) {
                        if (event.getAction() == KeyEvent.ACTION_DOWN) moveCursor(webView, -step, 0f);
                        return true;
                    }
                    if (keyCode == KeyEvent.KEYCODE_DPAD_RIGHT) {
                        if (event.getAction() == KeyEvent.ACTION_DOWN) moveCursor(webView, step, 0f);
                        return true;
                    }
                    if (keyCode == KeyEvent.KEYCODE_DPAD_CENTER || keyCode == KeyEvent.KEYCODE_ENTER) {
                        if (event.getAction() == KeyEvent.ACTION_DOWN) {
                            if (!cursorInitialized && webView.getWidth() > 0 && webView.getHeight() > 0) {
                                cursorX = webView.getWidth() / 2f;
                                cursorY = webView.getHeight() / 2f;
                                cursorInitialized = true;
                            }
                            if (cursorView != null) cursorView.moveTo(cursorX, cursorY);
                            dispatchTap(webView, cursorX, cursorY);
                            scheduleCursorHide();
                        }
                        return true;
                    }
                }

                if (keyCode == KeyEvent.KEYCODE_DPAD_UP) {
                    if (event.getAction() == KeyEvent.ACTION_DOWN) emitKey(webView, "ArrowUp", 38);
                    return true;
                }
                if (keyCode == KeyEvent.KEYCODE_DPAD_DOWN) {
                    if (event.getAction() == KeyEvent.ACTION_DOWN) emitKey(webView, "ArrowDown", 40);
                    return true;
                }
                if (keyCode == KeyEvent.KEYCODE_DPAD_LEFT) {
                    if (event.getAction() == KeyEvent.ACTION_DOWN) emitKey(webView, "ArrowLeft", 37);
                    return true;
                }
                if (keyCode == KeyEvent.KEYCODE_DPAD_RIGHT) {
                    if (event.getAction() == KeyEvent.ACTION_DOWN) emitKey(webView, "ArrowRight", 39);
                    return true;
                }
                if (keyCode == KeyEvent.KEYCODE_DPAD_CENTER || keyCode == KeyEvent.KEYCODE_ENTER) {
                    if (event.getAction() == KeyEvent.ACTION_DOWN) emitKey(webView, "Enter", 13);
                    return true;
                }
            }
        }
        return super.dispatchKeyEvent(event);
    }
}
