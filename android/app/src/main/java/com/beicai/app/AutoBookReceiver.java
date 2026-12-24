package com.beicai.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.widget.Toast;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * 透明Activity - 接收"自动记"按钮点击，延迟截图后打开贝才
 */
public class AutoBookReceiver extends Activity {

    private static final String TAG = "AutoBookReceiver";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // 窗口尽量小且透明，不遮挡前一个App
        getWindow().setLayout(1, 1);

        Log.d(TAG, "AutoBookReceiver Activity 启动");

        // 延迟1秒截图，让通知栏收起、前一个App界面显示
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            // 在后台线程执行截图+OCR，避免主线程死锁
            new Thread(this::doCapture).start();
        }, 1000);
    }

    private void doCapture() {
        Log.d(TAG, "开始截图");

        // 检查无障碍服务
        if (!AutoBookAccessibilityService.isRunning()) {
            Log.e(TAG, "无障碍服务未运行");
            runOnUiThread(() -> Toast.makeText(this, "请先开启无障碍服务", Toast.LENGTH_SHORT).show());
            openMainActivity(null);
            return;
        }

        // 截图
        Bitmap screenshot = AutoBookAccessibilityService.takeScreenshotSync(10);

        // 裁剪状态栏
        if (screenshot != null) {
            int statusBarHeight = screenshot.getHeight() / 20;
            if (statusBarHeight > 0 && statusBarHeight < screenshot.getHeight()) {
                Bitmap cropped = Bitmap.createBitmap(
                    screenshot, 0, statusBarHeight,
                    screenshot.getWidth(), screenshot.getHeight() - statusBarHeight
                );
                screenshot.recycle();
                screenshot = cropped;
            }
        }

        if (screenshot == null) {
            Log.e(TAG, "截图失败");
            runOnUiThread(() -> Toast.makeText(this, "截图失败，请重试", Toast.LENGTH_SHORT).show());
            openMainActivity(null);
            return;
        }

        Log.d(TAG, "截图成功，开始OCR");

        // OCR识别
        OcrService ocrService = new OcrService();
        final Bitmap finalScreenshot = screenshot;
        ocrService.recognize(finalScreenshot, new OcrService.OcrCallback() {
            @Override
            public void onSuccess(String text) {
                try {
                    Log.d(TAG, "OCR成功");
                    TransactionParser.ParseResult parsed = TransactionParser.parse(text);

                    JSONObject obj = new JSONObject();
                    obj.put("amount", parsed.amount != null ? parsed.amount : "");
                    obj.put("type", parsed.type != null ? parsed.type : "expense");
                    obj.put("category", parsed.category != null ? parsed.category : "其他");
                    obj.put("icon", parsed.icon != null ? parsed.icon : "ellipsis-horizontal-outline");
                    obj.put("merchant", parsed.merchant != null ? parsed.merchant : "");
                    obj.put("note", parsed.note != null ? parsed.note : "");
                    obj.put("date", parsed.date != null ? parsed.date : "");
                    obj.put("confidence", parsed.confidence);

                    String resultJson = obj.toString();
                    Log.d(TAG, "解析结果: " + resultJson);
                    saveResultAndOpen(resultJson);
                } catch (JSONException e) {
                    Log.e(TAG, "构建解析结果JSON失败", e);
                    runOnUiThread(() -> Toast.makeText(AutoBookReceiver.this, "解析失败，请重试", Toast.LENGTH_SHORT).show());
                    openMainActivity(null);
                } finally {
                    if (!finalScreenshot.isRecycled()) {
                        finalScreenshot.recycle();
                    }
                    ocrService.close();
                }
            }

            @Override
            public void onError(String error) {
                try {
                    Log.e(TAG, "OCR失败: " + error);
                    runOnUiThread(() -> Toast.makeText(AutoBookReceiver.this, "识别失败，请重试", Toast.LENGTH_SHORT).show());
                    openMainActivity(null);
                } finally {
                    if (!finalScreenshot.isRecycled()) {
                        finalScreenshot.recycle();
                    }
                    ocrService.close();
                }
            }
        });
    }

    /** 将结果存入 SharedPreferences，再打开 MainActivity */
    private void saveResultAndOpen(String resultJson) {
        SharedPreferences prefs = getSharedPreferences(MainActivity.PREF_NAME, MODE_PRIVATE);
        prefs.edit()
            .putString("auto_book_result", resultJson)
            .putString(MainActivity.KEY_ACTION, "auto-book-result")
            .apply();
        Log.d(TAG, "结果已存入 SharedPreferences");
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
