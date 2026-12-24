package com.beicai.app;

import android.content.Context;
import android.graphics.Bitmap;
import android.util.Log;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * 统一三路线自动记账调度管线
 * 路线 1：无障碍节点树直读 -> ML Kit 空间 OCR（完全离线）
 * 路线 2：端侧离线 Gemma 模型（MediaPipe Tasks GenAI）
 * 路线 3：可选 BYOK 云端多模态 / 文本 API（默认关闭）
 */
public class AutoBookPipeline {

    private static final String TAG = "AutoBookPipeline";

    public static class PipelineOutcome {
        public final TransactionParser.ParseResult result;
        public final String rawText;
        public final String warning;

        public PipelineOutcome(TransactionParser.ParseResult result, String rawText, String warning) {
            this.result = result;
            this.rawText = rawText;
            this.warning = warning;
        }
    }

    /**
     * 从当前屏幕执行完整三路线识别（供 AutoBookReceiver 与 AutoBookPlugin.autoBook 共用）
     */
    public static PipelineOutcome executeFromScreen(Context context, OcrService ocrService) {
        AiBookConfig config = AiBookConfig.fromPrefs(context);
        String mode = config.engineMode;

        TransactionParser.ParseResult best = null;
        String rawText = "";
        String pkgHint = null;
        String warning = null;
        Bitmap screenshot = null;

        try {
            // Route 1a: 优先无障碍节点树直读
            AutoBookAccessibilityService.WindowCaptureResult winCap =
                AutoBookAccessibilityService.captureWindowTextNodes();
            if (winCap != null && winCap.boxes != null && !winCap.boxes.isEmpty()) {
                pkgHint = winCap.packageName;
                rawText = winCap.rawText != null ? winCap.rawText : "";
                best = TransactionParser.parseBoxes(
                    winCap.boxes,
                    winCap.screenWidth,
                    winCap.screenHeight,
                    pkgHint,
                    "accessibility"
                );
                Log.d(TAG, "Route 1a (Accessibility): amount=" + best.amount + ", conf=" + best.confidence);
            }

            boolean needScreenshotForVision =
                (AiBookConfig.ENGINE_LOCAL_GEMMA.equals(mode) && config.localGemmaEnabled && config.localVisionEnabled)
                || (AiBookConfig.ENGINE_CLOUD.equals(mode) && config.isCloudConfigured() && config.cloudSendImage)
                || (AiBookConfig.ENGINE_HYBRID.equals(mode)
                    && (best == null || best.amount == null || best.confidence < config.confidenceThreshold)
                    && ((config.localGemmaEnabled && config.localVisionEnabled) || (config.isCloudConfigured() && config.cloudSendImage)));

            boolean needOcrFallback = best == null || best.amount == null || best.confidence < config.confidenceThreshold;

            // Route 1b: 截图 + ML Kit 空间 OCR
            if (needOcrFallback || needScreenshotForVision) {
                screenshot = captureAndCropStatusBar();
                if (screenshot != null && ocrService != null && (needOcrFallback || rawText.isEmpty())) {
                    OcrService.SpatialOcrResult ocrRes = ocrService.recognizeWithBoxesSync(screenshot, 10);
                    if (ocrRes != null && !ocrRes.boxes.isEmpty()) {
                        if (rawText.isEmpty() || ocrRes.rawText.length() > rawText.length()) {
                            rawText = ocrRes.rawText != null ? ocrRes.rawText : rawText;
                        }
                        TransactionParser.ParseResult ocrParsed = TransactionParser.parseBoxes(
                            ocrRes.boxes, ocrRes.imageWidth, ocrRes.imageHeight, pkgHint, "ocr"
                        );
                        best = mergeRuleResults(best, ocrParsed);
                        Log.d(TAG, "Route 1b (Spatial OCR): amount=" + best.amount + ", conf=" + best.confidence);
                    }
                }
            }

            return runAiEnhancement(context, config, best, rawText, screenshot, warning);
        } finally {
            if (screenshot != null && !screenshot.isRecycled()) {
                screenshot.recycle();
            }
        }
    }

    /**
     * 从用户选取的图片执行完整管线（空间 OCR -> 路线 2 -> 路线 3）
     */
    public static PipelineOutcome executeFromBitmap(Context context, Bitmap bitmap, OcrService ocrService) {
        AiBookConfig config = AiBookConfig.fromPrefs(context);
        TransactionParser.ParseResult best = null;
        String rawText = "";
        String warning = null;

        if (bitmap != null && ocrService != null) {
            OcrService.SpatialOcrResult ocrRes = ocrService.recognizeWithBoxesSync(bitmap, 12);
            if (ocrRes != null && !ocrRes.boxes.isEmpty()) {
                rawText = ocrRes.rawText != null ? ocrRes.rawText : "";
                best = TransactionParser.parseBoxes(
                    ocrRes.boxes, ocrRes.imageWidth, ocrRes.imageHeight, null, "ocr"
                );
                Log.d(TAG, "Image OCR: amount=" + best.amount + ", conf=" + best.confidence);
            }
        }

        return runAiEnhancement(context, config, best, rawText, bitmap, warning);
    }

    private static PipelineOutcome runAiEnhancement(
        Context context,
        AiBookConfig config,
        TransactionParser.ParseResult best,
        String rawText,
        Bitmap bitmapOrNull,
        String warning
    ) {
        String mode = config.engineMode;
        boolean lowConfidence = (best == null || best.amount == null || best.confidence < config.confidenceThreshold);

        // Route 2: 端侧离线 Gemma
        boolean tryLocal = !AiBookConfig.ENGINE_RULE.equals(mode)
            && !AiBookConfig.ENGINE_CLOUD.equals(mode)
            && (AiBookConfig.ENGINE_LOCAL_GEMMA.equals(mode) || (config.localGemmaEnabled && lowConfidence));
        if (tryLocal && LocalLlmService.getModelStatus(context).installed) {
            try {
                String llmOutput = LocalLlmService.parseTransaction(context, rawText, bitmapOrNull, config);
                best = TransactionParser.mergeAiJson(best, llmOutput, "local_gemma");
                lowConfidence = (best.amount == null || best.confidence < config.confidenceThreshold);
                Log.d(TAG, "Route 2 (Local Gemma): amount=" + best.amount + ", conf=" + best.confidence);
            } catch (Exception e) {
                Log.w(TAG, "端侧 Gemma 推理失败: " + e.getMessage());
                warning = "端侧模型推理失败，已回退规则结果";
            }
        }

        // Route 3: 可选云端多模态 / 文本 API（严格遵守用户开关）
        boolean tryCloud = config.isCloudConfigured()
            && !AiBookConfig.ENGINE_RULE.equals(mode)
            && !AiBookConfig.ENGINE_LOCAL_GEMMA.equals(mode)
            && (AiBookConfig.ENGINE_CLOUD.equals(mode) || lowConfidence);
        if (tryCloud) {
            try {
                String cloudOutput = CloudLlmService.parseTransaction(rawText, bitmapOrNull, config);
                best = TransactionParser.mergeAiJson(best, cloudOutput, "cloud");
                Log.d(TAG, "Route 3 (Cloud API): amount=" + best.amount + ", conf=" + best.confidence);
            } catch (Exception e) {
                Log.w(TAG, "云端 API 识别失败: " + e.getMessage());
                warning = "云端识别失败：" + (e.getMessage() != null ? e.getMessage() : "网络异常");
            }
        }

        if (best == null) {
            best = TransactionParser.parse(rawText);
        }
        return new PipelineOutcome(best, rawText, warning);
    }

    private static TransactionParser.ParseResult mergeRuleResults(
        TransactionParser.ParseResult primary,
        TransactionParser.ParseResult secondary
    ) {
        if (primary == null) return secondary;
        if (secondary == null) return primary;

        TransactionParser.ParseResult winner = secondary.confidence >= primary.confidence ? secondary : primary;
        TransactionParser.ParseResult other = winner == secondary ? primary : secondary;

        if ((winner.amount == null || winner.amount.isEmpty()) && other.amount != null) {
            winner.amount = other.amount;
        }
        if ((winner.merchant == null || winner.merchant.isEmpty()) && other.merchant != null) {
            winner.merchant = other.merchant;
        }
        if ((winner.paymentMethod == null || winner.paymentMethod.isEmpty()) && other.paymentMethod != null) {
            winner.paymentMethod = other.paymentMethod;
        }
        if ("其他".equals(winner.category) && other.category != null && !"其他".equals(other.category)) {
            winner.category = other.category;
            winner.icon = other.icon;
        }
        if ((winner.note == null || winner.note.isEmpty()) && other.note != null) {
            winner.note = other.note;
        }
        return winner;
    }

    private static Bitmap captureAndCropStatusBar() {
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
        return screenshot;
    }

    public static JSONObject toJsonObject(TransactionParser.ParseResult res) throws JSONException {
        JSONObject obj = new JSONObject();
        obj.put("amount", res.amount != null ? res.amount : "");
        obj.put("type", res.type != null ? res.type : "expense");
        obj.put("category", res.category != null ? res.category : "其他");
        obj.put("icon", res.icon != null ? res.icon : "ellipsis-horizontal-outline");
        obj.put("merchant", res.merchant != null ? res.merchant : "");
        obj.put("paymentMethod", res.paymentMethod != null ? res.paymentMethod : "");
        obj.put("note", res.note != null ? res.note : "");
        obj.put("date", res.date != null ? res.date : "");
        obj.put("confidence", res.confidence);
        obj.put("source", res.source != null ? res.source : "ocr");
        return obj;
    }
}
