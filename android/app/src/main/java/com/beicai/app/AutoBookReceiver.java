package com.beicai.app;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.widget.Toast;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * 透明Activity - 接收"自动记"按钮点击，主动收起通知栏后执行三路线识别管线并打开贝才
 */
public class AutoBookReceiver extends Activity {

    private static final String TAG = "AutoBookReceiver";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setLayout(1, 1);

        boolean dismissed = AutoBookAccessibilityService.dismissNotificationShade();
        long delayMs = dismissed ? 450 : 900;
        Log.d(TAG, "AutoBookReceiver Activity 启动, dismissShade=" + dismissed + ", delayMs=" + delayMs);

        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            new Thread(this::doCapture).start();
        }, delayMs);
    }

    private void doCapture() {
        Log.d(TAG, "开始三路线交易识别");

        if (!AutoBookAccessibilityService.isRunning()) {
            Log.e(TAG, "无障碍服务未运行");
            runOnUiThread(() -> Toast.makeText(this, "请先开启无障碍服务", Toast.LENGTH_SHORT).show());
            openMainActivity(null);
            return;
        }

        OcrService ocrService = new OcrService();
        try {
            AutoBookPipeline.PipelineOutcome outcome = AutoBookPipeline.executeFromScreen(this, ocrService);
            if (outcome == null || outcome.result == null) {
                runOnUiThread(() -> Toast.makeText(this, "识别失败，请重试", Toast.LENGTH_SHORT).show());
                openMainActivity(null);
                return;
            }
            if (outcome.warning != null && !outcome.warning.isEmpty()) {
                final String warn = outcome.warning;
                runOnUiThread(() -> Toast.makeText(this, warn, Toast.LENGTH_SHORT).show());
            }
            JSONObject obj = AutoBookPipeline.toJsonObject(outcome.result);
            String resultJson = obj.toString();
            Log.d(TAG, "解析结果: " + resultJson);
            saveResultAndOpen(resultJson);
        } catch (JSONException e) {
            Log.e(TAG, "构建解析结果JSON失败", e);
            runOnUiThread(() -> Toast.makeText(AutoBookReceiver.this, "解析失败，请重试", Toast.LENGTH_SHORT).show());
            openMainActivity(null);
        } finally {
            ocrService.close();
        }
    }

    /** 将结果存入 SharedPreferences，再打开 MainActivity */
    private void saveResultAndOpen(String resultJson) {
        SharedPreferences prefs = getSharedPreferences(MainActivity.PREF_NAME, MODE_PRIVATE);
        prefs.edit()
            .putString("auto_book_result", resultJson)
            .putString(MainActivity.KEY_ACTION, "auto-book-result")
            .apply();
        openMainActivity(resultJson);
    }

    private void openMainActivity(String resultJson) {
        Intent intent = new Intent(this, MainActivity.class);
        intent.setAction("com.beicai.app.AUTO_BOOK_RESULT");
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        startActivity(intent);
        finish();
    }
}
