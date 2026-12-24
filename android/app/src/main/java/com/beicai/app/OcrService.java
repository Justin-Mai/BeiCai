package com.beicai.app;

import android.graphics.Bitmap;
import android.graphics.Rect;

import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * OCR服务 - 使用 Google ML Kit 中文文字识别
 * 完全离线运行，捆绑模型，无需网络；支持返回带坐标的空间文本盒
 */
public class OcrService {

    private final TextRecognizer recognizer;

    /** 空间 OCR 识别结果 */
    public static class SpatialOcrResult {
        public final String rawText;
        public final List<TransactionParser.TextBox> boxes;
        public final int imageWidth;
        public final int imageHeight;

        public SpatialOcrResult(
            String rawText,
            List<TransactionParser.TextBox> boxes,
            int imageWidth,
            int imageHeight
        ) {
            this.rawText = rawText;
            this.boxes = boxes;
            this.imageWidth = imageWidth;
            this.imageHeight = imageHeight;
        }
    }

    public OcrService() {
        recognizer = TextRecognition.getClient(new ChineseTextRecognizerOptions.Builder().build());
    }

    /**
     * 识别图片中的文字（纯文本回调，向后兼容）
     */
    public void recognize(Bitmap bitmap, OcrCallback callback) {
        if (bitmap == null) {
            callback.onError("截图为空");
            return;
        }

        InputImage image = InputImage.fromBitmap(bitmap, 0);
        recognizer.process(image)
            .addOnSuccessListener(text -> {
                String resultText = text.getText();
                if (resultText.isEmpty()) {
                    callback.onError("未识别到文字");
                } else {
                    callback.onSuccess(resultText);
                }
            })
            .addOnFailureListener(e -> callback.onError("文字识别失败: " + e.getMessage()));
    }

    /**
     * 识别图片中的文字并保留每个 Line 的 BoundingBox 空间坐标
     */
    public void recognizeWithBoxes(Bitmap bitmap, SpatialOcrCallback callback) {
        if (bitmap == null) {
            callback.onError("截图为空");
            return;
        }

        final int width = bitmap.getWidth();
        final int height = bitmap.getHeight();
        InputImage image = InputImage.fromBitmap(bitmap, 0);

        recognizer.process(image)
            .addOnSuccessListener(text -> {
                List<TransactionParser.TextBox> boxes = new ArrayList<>();
                for (Text.TextBlock block : text.getTextBlocks()) {
                    for (Text.Line line : block.getLines()) {
                        String lineText = line.getText();
                        Rect box = line.getBoundingBox();
                        if (lineText == null || lineText.trim().isEmpty() || box == null) {
                            continue;
                        }
                        boxes.add(new TransactionParser.TextBox(
                            lineText.trim(),
                            box.left,
                            box.top,
                            box.right,
                            box.bottom
                        ));
                    }
                }
                String rawText = text.getText();
                if ((rawText == null || rawText.trim().isEmpty()) && boxes.isEmpty()) {
                    callback.onError("未识别到文字");
                } else {
                    callback.onSuccess(new SpatialOcrResult(
                        rawText != null ? rawText : "",
                        boxes,
                        width,
                        height
                    ));
                }
            })
            .addOnFailureListener(e -> callback.onError("文字识别失败: " + e.getMessage()));
    }

    /**
     * 同步空间 OCR（在后台线程调用）
     */
    public SpatialOcrResult recognizeWithBoxesSync(Bitmap bitmap, int timeoutSeconds) {
        if (bitmap == null) return null;
        AtomicReference<SpatialOcrResult> resultRef = new AtomicReference<>(null);
        CountDownLatch latch = new CountDownLatch(1);
        recognizeWithBoxes(bitmap, new SpatialOcrCallback() {
            @Override
            public void onSuccess(SpatialOcrResult result) {
                resultRef.set(result);
                latch.countDown();
            }

            @Override
            public void onError(String error) {
                latch.countDown();
            }
        });
        try {
            latch.await(timeoutSeconds, TimeUnit.SECONDS);
        } catch (InterruptedException ignored) {
            return null;
        }
        return resultRef.get();
    }

    /** 释放资源 */
    public void close() {
        recognizer.close();
    }

    /** OCR纯文本回调接口 */
    public interface OcrCallback {
        void onSuccess(String text);
        void onError(String error);
    }

    /** 空间 OCR 回调接口 */
    public interface SpatialOcrCallback {
        void onSuccess(SpatialOcrResult result);
        void onError(String error);
    }
}
