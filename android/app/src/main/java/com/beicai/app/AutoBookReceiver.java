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

        boolean dismissed = AutoBookAccessibilityService.dismissNotificationShade();
        long delayMs = dismissed ? 450 : 900;
        Log.d(TAG, "AutoBookReceiver Activity 启动, dismissShade=" + dismissed + ", delayMs=" + delayMs);

        // 等待通知栏收起后，在后台线程执行无障碍直读/空间OCR，避免主线程阻塞
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            new Thread(this::doCapture).start();
        }, delayMs);
    }

    private void doCapture() {
        Log.d(TAG, "开始采集交易界面");

        // 检查无障碍服务
        if (!AutoBookAccessibilityService.isRunning()) {
            Log.e(TAG, "无障碍服务未运行");
            runOnUiThread(() -> Toast.makeText(this, "请先开启无障碍服务", Toast.LENGTH_SHORT).show());
            openMainActivity(null);
            return;
        }

        // 1. 优先尝试无障碍节点树直读（零延迟、字符准确）
        TransactionParser.ParseResult bestResult = null;
        AutoBookAccessibilityService.WindowCaptureResult winCap =
            AutoBookAccessibilityService.captureWindowTextNodes();
        if (winCap != null && winCap.boxes != null && !winCap.boxes.isEmpty()) {
            bestResult = TransactionParser.parseBoxes(
                winCap.boxes,
                winCap.screenWidth,
                winCap.screenHeight,
                winCap.packageName,
                "accessibility"
            );
            Log.d(TAG, "无障碍直读完成: amount=" + bestResult.amount + ", conf=" + bestResult.confidence);
        }

        // 2. 若无障碍未提取到金额或置信度不足，回退到截图 + 空间 OCR
        if (bestResult == null || bestResult.amount == null || bestResult.confidence < 0.70) {
            Bitmap screenshot = AutoBookAccessibilityService.takeScreenshotSync(10);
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

            if (screenshot != null) {
                OcrService ocrService = new OcrService();
                try {
                    OcrService.SpatialOcrResult ocrRes = ocrService.recognizeWithBoxesSync(screenshot, 10);
                    if (ocrRes != null && !ocrRes.boxes.isEmpty()) {
                        String pkgHint = winCap != null ? winCap.packageName : null;
                        TransactionParser.ParseResult ocrParsed = TransactionParser.parseBoxes(
                            ocrRes.boxes, ocrRes.imageWidth, ocrRes.imageHeight, pkgHint, "ocr"
                        );
                        if (bestResult == null || ocrParsed.confidence >= bestResult.confidence) {
                            // 保留无障碍中已提取到但 OCR 缺失的字段
                            if (bestResult != null) {
                                if ((ocrParsed.paymentMethod == null || ocrParsed.paymentMethod.isEmpty())
                                    && bestResult.paymentMethod != null) {
                                    ocrParsed.paymentMethod = bestResult.paymentMethod;
                                }
                                if ((ocrParsed.merchant == null || ocrParsed.merchant.isEmpty())
                                    && bestResult.merchant != null) {
                                    ocrParsed.merchant = bestResult.merchant;
                                }
                            }
                            bestResult = ocrParsed;
                        }
                    }
                } finally {
                    if (!screenshot.isRecycled()) {
                        screenshot.recycle();
                    }
                    ocrService.close();
                }
            }
        }

        if (bestResult == null) {
            Log.e(TAG, "识别失败");
            runOnUiThread(() -> Toast.makeText(this, "识别失败，请重试", Toast.LENGTH_SHORT).show());
            openMainActivity(null);
            return;
        }

        try {
            JSONObject obj = new JSONObject();
            obj.put("amount", bestResult.amount != null ? bestResult.amount : "");
            obj.put("type", bestResult.type != null ? bestResult.type : "expense");
            obj.put("category", bestResult.category != null ? bestResult.category : "其他");
            obj.put("icon", bestResult.icon != null ? bestResult.icon : "ellipsis-horizontal-outline");
            obj.put("merchant", bestResult.merchant != null ? bestResult.merchant : "");
            obj.put("paymentMethod", bestResult.paymentMethod != null ? bestResult.paymentMethod : "");
            obj.put("note", bestResult.note != null ? bestResult.note : "");
            obj.put("date", bestResult.date != null ? bestResult.date : "");
            obj.put("confidence", bestResult.confidence);
            obj.put("source", bestResult.source != null ? bestResult.source : "ocr");

            String resultJson = obj.toString();
            Log.d(TAG, "解析结果: " + resultJson);
            saveResultAndOpen(resultJson);
        } catch (JSONException e) {
            Log.e(TAG, "构建解析结果JSON失败", e);
            runOnUiThread(() -> Toast.makeText(AutoBookReceiver.this, "解析失败，请重试", Toast.LENGTH_SHORT).show());
            openMainActivity(null);
        }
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
