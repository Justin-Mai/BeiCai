package com.beicai.app;

import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;

import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.BridgeActivity;

import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    static final String PREF_NAME = "beicai_pending";
    static final String KEY_ACTION = "pending_action";
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(FileExportPlugin.class);
        registerPlugin(ForegroundPlugin.class);
        registerPlugin(AutoBookPlugin.class);
        super.onCreate(savedInstanceState);

        setupBackPressedHandler();
        handleIntent(getIntent());
    }

    private void setupBackPressedHandler() {
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (getBridge() != null && getBridge().getWebView() != null) {
                    getBridge().getWebView().evaluateJavascript(
                        "(function() { return (typeof window.handleAppBack === 'function') ? window.handleAppBack() : true; })();",
                        value -> {
                            if ("true".equals(value)) {
                                flushWebWritesAndBackground();
                            }
                        }
                    );
                } else {
                    moveTaskToBack(true);
                }
            }
        });
    }

    /** 退到后台前尽力等待前端 IndexedDB 在途写入落盘（最多等待 300ms） */
    private void flushWebWritesAndBackground() {
        if (getBridge() == null || getBridge().getWebView() == null) {
            moveTaskToBack(true);
            return;
        }
        final boolean[] moved = { false };
        Runnable moveRunnable = () -> {
            if (!moved[0]) {
                moved[0] = true;
                moveTaskToBack(true);
            }
        };
        mainHandler.postDelayed(moveRunnable, 300);
        getBridge().getWebView().evaluateJavascript(
            "(function(){ if (typeof window.flushBeforeExit === 'function') { window.flushBeforeExit(); } return true; })();",
            ignored -> mainHandler.postDelayed(moveRunnable, 120)
        );
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
    }

    @Override
    public void onResume() {
        super.onResume();
        // 检查 SharedPreferences 中是否有待处理的自动记账结果或待办动作
        checkPendingAutoBookResult();
    }

    /** 若 JS 已就绪则立即安全派发结果；未就绪则保留在 SharedPreferences 由 JS 启动后主动消费 */
    private void checkPendingAutoBookResult() {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        getBridge().getWebView().evaluateJavascript(
            "(function(){ return window.__beicaiReady === true; })();",
            ready -> {
                if (!"true".equals(ready)) return;
                try {
                    SharedPreferences prefs = getSharedPreferences(PREF_NAME, MODE_PRIVATE);
                    String action = prefs.getString(KEY_ACTION, null);
                    String resultJson = prefs.getString("auto_book_result", null);

                    if ("auto-book-result".equals(action) && resultJson != null) {
                        prefs.edit()
                            .remove(KEY_ACTION)
                            .remove("auto_book_result")
                            .apply();

                        String js = "window.dispatchEvent(new CustomEvent('open-add-modal', {detail: JSON.parse("
                            + JSONObject.quote(resultJson) + ")}));";
                        getBridge().getWebView().evaluateJavascript(js, null);
                    } else if ("open-add-modal".equals(action)) {
                        prefs.edit().remove(KEY_ACTION).apply();
                        getBridge().getWebView().evaluateJavascript(
                            "window.dispatchEvent(new CustomEvent('open-add-modal'));",
                            null
                        );
                    } else if ("auto-book-resumed".equals(action)) {
                        prefs.edit().remove(KEY_ACTION).apply();
                        getBridge().getWebView().evaluateJavascript(
                            "window.dispatchEvent(new CustomEvent('auto-book-resumed'));",
                            null
                        );
                    }
                } catch (Exception ignored) {}
            }
        );
    }

    private void handleIntent(Intent intent) {
        if (intent == null) return;

        String action = intent.getAction();

        if (ForegroundService.ACTION_OPEN_ADD.equals(action)) {
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().evaluateJavascript(
                    "(function(){ return window.__beicaiReady === true; })();",
                    ready -> {
                        if ("true".equals(ready)) {
                            getBridge().getWebView().evaluateJavascript(
                                "window.dispatchEvent(new CustomEvent('open-add-modal'));",
                                null
                            );
                        } else {
                            savePendingAction("open-add-modal");
                        }
                    }
                );
            } else {
                savePendingAction("open-add-modal");
            }
        } else if (ForegroundService.ACTION_AUTO_ADD.equals(action)) {
            // 通知栏点击"自动记"，由 AutoBookReceiver 处理
        } else if ("com.beicai.app.AUTO_BOOK_RESULT".equals(action)) {
            // 结果已在 SharedPreferences 中，由 onResume 或 JS 初始化主动消费
        }
    }

    private void savePendingAction(String actionName) {
        getSharedPreferences(PREF_NAME, MODE_PRIVATE)
            .edit()
            .putString(KEY_ACTION, actionName)
            .apply();
    }
}
