package com.beicai.app;

import android.content.Context;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.Log;

import com.google.mediapipe.framework.image.BitmapImageBuilder;
import com.google.mediapipe.framework.image.MPImage;
import com.google.mediapipe.tasks.genai.llminference.GraphOptions;
import com.google.mediapipe.tasks.genai.llminference.LlmInference;
import com.google.mediapipe.tasks.genai.llminference.LlmInferenceSession;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 路线 2：端侧离线 Gemma 模型推理与生命周期管理服务（基于 MediaPipe Tasks GenAI）
 * - 模型文件仅存储在应用 externalFilesDir/models，不打入 APK
 * - 每次推理后严格在 finally 中 close() 释放 Session 和 Engine，避免 LMK 杀进程
 */
public class LocalLlmService {

    private static final String TAG = "LocalLlmService";
    private static final String MODELS_DIR = "models";
    private static final int MAX_VISION_EDGE = 512;

    public static class ModelStatus {
        public final boolean installed;
        public final String fileName;
        public final String filePath;
        public final long sizeBytes;
        public final boolean supportsVisionHint;

        public ModelStatus(boolean installed, String fileName, String filePath, long sizeBytes, boolean supportsVisionHint) {
            this.installed = installed;
            this.fileName = fileName;
            this.filePath = filePath;
            this.sizeBytes = sizeBytes;
            this.supportsVisionHint = supportsVisionHint;
        }
    }

    public interface ProgressCallback {
        void onProgress(long downloadedBytes, long totalBytes, int percent);
    }

    public static File getModelsDir(Context context) {
        File base = context.getExternalFilesDir(null);
        if (base == null) {
            base = context.getFilesDir();
        }
        File dir = new File(base, MODELS_DIR);
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        return dir;
    }

    private static boolean isSupportedModelName(String name) {
        if (name == null) return false;
        String lower = name.toLowerCase(Locale.US);
        return lower.endsWith(".task") || lower.endsWith(".litertlm") || lower.endsWith(".bin");
    }

    private static boolean detectVisionHint(String name) {
        if (name == null) return false;
        String lower = name.toLowerCase(Locale.US);
        return lower.contains("3n") || lower.contains("vision") || lower.contains("vl") || lower.contains("e2b") || lower.contains("e4b");
    }

    public static ModelStatus getModelStatus(Context context) {
        File dir = getModelsDir(context);
        File[] files = dir.listFiles();
        if (files == null || files.length == 0) {
            return new ModelStatus(false, "", "", 0L, false);
        }
        File best = null;
        for (File f : files) {
            if (f.isFile() && isSupportedModelName(f.getName()) && f.length() > 1024 * 1024) {
                if (best == null || f.lastModified() > best.lastModified()) {
                    best = f;
                }
            }
        }
        if (best == null) {
            return new ModelStatus(false, "", "", 0L, false);
        }
        return new ModelStatus(
            true,
            best.getName(),
            best.getAbsolutePath(),
            best.length(),
            detectVisionHint(best.getName())
        );
    }

    /** 删除所有已安装的本地模型文件及临时文件 */
    public static boolean deleteModel(Context context) {
        File dir = getModelsDir(context);
        File[] files = dir.listFiles();
        if (files == null) return true;
        boolean allDeleted = true;
        for (File f : files) {
            if (f.isFile() && !f.delete()) {
                allDeleted = false;
            }
        }
        return allDeleted;
    }

    private static String sanitizeFileName(String name) {
        if (name == null || name.trim().isEmpty()) {
            return "gemma-model.task";
        }
        String cleaned = name.replaceAll("[^a-zA-Z0-9._-]", "_");
        if (!isSupportedModelName(cleaned)) {
            cleaned = cleaned + ".task";
        }
        return cleaned;
    }

    private static String queryDisplayName(Context context, Uri uri) {
        try (Cursor cursor = context.getContentResolver().query(uri, null, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) {
                    return cursor.getString(idx);
                }
            }
        } catch (Exception ignored) {}
        String last = uri.getLastPathSegment();
        return last != null ? last : "gemma-model.task";
    }

    /** 从系统文件选择器返回的 URI 导入本地模型文件 */
    public static ModelStatus importModelFromUri(Context context, Uri uri, ProgressCallback callback) throws IOException {
        if (uri == null) {
            throw new IOException("未选择文件");
        }
        String fileName = sanitizeFileName(queryDisplayName(context, uri));
        File dir = getModelsDir(context);
        File tempFile = new File(dir, fileName + ".importing");
        File targetFile = new File(dir, fileName);

        if (tempFile.exists()) {
            //noinspection ResultOfMethodCallIgnored
            tempFile.delete();
        }

        long totalBytes = -1L;
        try (Cursor cursor = context.getContentResolver().query(uri, null, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.SIZE);
                if (idx >= 0 && !cursor.isNull(idx)) {
                    totalBytes = cursor.getLong(idx);
                }
            }
        } catch (Exception ignored) {}

        long copied = 0L;
        int lastPercent = -1;
        try (InputStream in = context.getContentResolver().openInputStream(uri);
             FileOutputStream out = new FileOutputStream(tempFile)) {
            if (in == null) {
                throw new IOException("无法读取所选文件");
            }
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
                copied += n;
                if (callback != null && totalBytes > 0) {
                    int pct = (int) Math.min(100, (copied * 100L) / totalBytes);
                    if (pct != lastPercent) {
                        lastPercent = pct;
                        callback.onProgress(copied, totalBytes, pct);
                    }
                }
            }
            out.flush();
        } catch (IOException e) {
            //noinspection ResultOfMethodCallIgnored
            tempFile.delete();
            throw e;
        }

        if (copied < 1024 * 1024) {
            //noinspection ResultOfMethodCallIgnored
            tempFile.delete();
            throw new IOException("所选文件过小，不是有效的 Gemma 模型文件");
        }

        deleteOldModelsExcept(dir, tempFile);
        if (targetFile.exists()) {
            //noinspection ResultOfMethodCallIgnored
            targetFile.delete();
        }
        if (!tempFile.renameTo(targetFile)) {
            //noinspection ResultOfMethodCallIgnored
            tempFile.delete();
            throw new IOException("保存模型文件失败");
        }

        return getModelStatus(context);
    }

    /** 从用户指定的 HTTP(S) 链接下载模型文件（支持重定向与取消） */
    public static ModelStatus downloadModel(
        Context context,
        String urlStr,
        String preferredName,
        ProgressCallback callback,
        AtomicBoolean cancelFlag
    ) throws IOException {
        if (urlStr == null || !(urlStr.startsWith("https://") || urlStr.startsWith("http://"))) {
            throw new IOException("请输入有效的 http/https 模型下载链接");
        }

        String rawName = preferredName;
        if (rawName == null || rawName.trim().isEmpty()) {
            URL parsedUrl = new URL(urlStr);
            String query = parsedUrl.getQuery();
            if (query != null && query.contains("FilePath=")) {
                for (String pair : query.split("&")) {
                    if (pair.startsWith("FilePath=")) {
                        rawName = java.net.URLDecoder.decode(pair.substring("FilePath=".length()), "UTF-8");
                        int qs = rawName.lastIndexOf('/');
                        if (qs >= 0) rawName = rawName.substring(qs + 1);
                        break;
                    }
                }
            }
            if (rawName == null || rawName.trim().isEmpty()) {
                String path = parsedUrl.getPath();
                int slash = path.lastIndexOf('/');
                rawName = slash >= 0 ? path.substring(slash + 1) : "gemma-model.task";
            }
        }
        String fileName = sanitizeFileName(rawName);
        File dir = getModelsDir(context);
        File tempFile = new File(dir, fileName + ".downloading");
        File targetFile = new File(dir, fileName);

        if (tempFile.exists()) {
            //noinspection ResultOfMethodCallIgnored
            tempFile.delete();
        }

        HttpURLConnection conn = openWithRedirects(urlStr, 5);
        long totalBytes = conn.getContentLengthLong();
        long downloaded = 0L;
        int lastPercent = -1;

        try (InputStream in = new BufferedInputStream(conn.getInputStream());
             FileOutputStream out = new FileOutputStream(tempFile)) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) != -1) {
                if (cancelFlag != null && cancelFlag.get()) {
                    throw new IOException("下载已取消");
                }
                out.write(buf, 0, n);
                downloaded += n;
                if (callback != null) {
                    int pct = totalBytes > 0 ? (int) Math.min(100, (downloaded * 100L) / totalBytes) : -1;
                    if (pct != lastPercent || pct == -1 && downloaded % (2 * 1024 * 1024) < buf.length) {
                        lastPercent = pct;
                        callback.onProgress(downloaded, totalBytes, pct);
                    }
                }
            }
            out.flush();
        } catch (IOException e) {
            //noinspection ResultOfMethodCallIgnored
            tempFile.delete();
            throw e;
        } finally {
            conn.disconnect();
        }

        if (totalBytes > 0 && downloaded < totalBytes) {
            //noinspection ResultOfMethodCallIgnored
            tempFile.delete();
            throw new IOException("下载不完整，请重试");
        }
        if (downloaded < 1024 * 1024) {
            //noinspection ResultOfMethodCallIgnored
            tempFile.delete();
            throw new IOException("下载内容异常，不是有效的模型文件");
        }

        deleteOldModelsExcept(dir, tempFile);
        if (targetFile.exists()) {
            //noinspection ResultOfMethodCallIgnored
            targetFile.delete();
        }
        if (!tempFile.renameTo(targetFile)) {
            //noinspection ResultOfMethodCallIgnored
            tempFile.delete();
            throw new IOException("模型文件写入失败");
        }
        return getModelStatus(context);
    }

    private static HttpURLConnection openWithRedirects(String urlStr, int maxRedirects) throws IOException {
        String current = urlStr;
        for (int i = 0; i <= maxRedirects; i++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(60000);
            conn.setRequestProperty("User-Agent", "BeiCai-Android/3.2.0");
            int code = conn.getResponseCode();
            if (code == HttpURLConnection.HTTP_MOVED_PERM
                || code == HttpURLConnection.HTTP_MOVED_TEMP
                || code == HttpURLConnection.HTTP_SEE_OTHER
                || code == 307 || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.isEmpty()) {
                    throw new IOException("下载重定向地址为空");
                }
                current = new URL(new URL(current), loc).toString();
                continue;
            }
            if (code < 200 || code >= 300) {
                conn.disconnect();
                throw new IOException("下载失败，HTTP " + code);
            }
            return conn;
        }
        throw new IOException("下载重定向次数过多");
    }

    private static void deleteOldModelsExcept(File dir, File keep) {
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) {
            if (f.isFile() && !f.equals(keep)) {
                //noinspection ResultOfMethodCallIgnored
                f.delete();
            }
        }
    }

    /** 构建精简高效的中文记账 Prompt */
    public static String buildBookkeepingPrompt(String rawText, boolean withImage) {
        String today = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
        StringBuilder sb = new StringBuilder();
        sb.append("你是专业记账助手。请从")
            .append(withImage ? "图片和参考文字" : "以下交易文字")
            .append("中提取实际交易金额、收支类型、分类、商户、支付方式、日期和简短备注。")
            .append("忽略优惠券、满减、可用余额、广告、积分等干扰数字。")
            .append("今天日期是 ").append(today).append("。")
            .append("支出分类仅限：[餐饮,零食,外卖,交通,通讯,住房,居家,服饰,美妆,购物,运动,娱乐,社交,医疗,教育,书籍,孩子,宠物,数码,日用,礼金,理财亏损,长辈,其他]。")
            .append("收入分类仅限：[工资,副业,理财,礼金,报销,退款,医保,公积金,年金,其他]。")
            .append("只输出一行合法 JSON，不要任何解释或多余字符：")
            .append("{\"amount\":\"38.00\",\"type\":\"expense\",\"category\":\"餐饮\",\"merchant\":\"星巴克\",\"paymentMethod\":\"花呗\",\"date\":\"")
            .append(today)
            .append("\",\"note\":\"星巴克\"}");
        if (rawText != null && !rawText.trim().isEmpty()) {
            String trimmed = rawText.trim();
            if (trimmed.length() > 1200) trimmed = trimmed.substring(0, 1200);
            sb.append("\n参考文字：\n").append(trimmed);
        }
        return sb.toString();
    }

    /**
     * 使用端侧 Gemma 模型执行单次交易解析
     * 推理完成立即 close() 释放内存
     */
    public static String parseTransaction(
        Context context,
        String rawText,
        Bitmap screenshotOrNull,
        AiBookConfig config
    ) throws Exception {
        ModelStatus status = getModelStatus(context);
        if (!status.installed) {
            throw new IllegalStateException("未安装本地 Gemma 模型文件");
        }

        boolean useVision = config != null && config.localVisionEnabled && screenshotOrNull != null;
        String prompt = buildBookkeepingPrompt(rawText, useVision);
        boolean preferCpu = config != null && "cpu".equalsIgnoreCase(config.localBackend);

        Bitmap scaledBitmap = null;
        try {
            if (useVision) {
                scaledBitmap = scaleBitmapDown(screenshotOrNull, MAX_VISION_EDGE);
            }
            try {
                return runInferenceOnce(
                    context,
                    status.filePath,
                    prompt,
                    scaledBitmap,
                    preferCpu ? LlmInference.Backend.CPU : LlmInference.Backend.GPU
                );
            } catch (Exception gpuErr) {
                if (!preferCpu) {
                    Log.w(TAG, "GPU 后端推理失败，降级 CPU 重试: " + gpuErr.getMessage());
                    return runInferenceOnce(
                        context,
                        status.filePath,
                        prompt,
                        scaledBitmap,
                        LlmInference.Backend.CPU
                    );
                }
                throw gpuErr;
            }
        } finally {
            if (scaledBitmap != null && scaledBitmap != screenshotOrNull && !scaledBitmap.isRecycled()) {
                scaledBitmap.recycle();
            }
        }
    }

    private static String runInferenceOnce(
        Context context,
        String modelPath,
        String prompt,
        Bitmap imageOrNull,
        LlmInference.Backend backend
    ) {
        LlmInference llmInference = null;
        LlmInferenceSession session = null;
        try {
            LlmInference.LlmInferenceOptions.Builder optBuilder = LlmInference.LlmInferenceOptions.builder()
                .setModelPath(modelPath)
                .setMaxTokens(512)
                .setPreferredBackend(backend);
            if (imageOrNull != null) {
                optBuilder.setMaxNumImages(1);
            }
            llmInference = LlmInference.createFromOptions(context, optBuilder.build());

            LlmInferenceSession.LlmInferenceSessionOptions.Builder sessionOptBuilder =
                LlmInferenceSession.LlmInferenceSessionOptions.builder()
                    .setTopK(20)
                    .setTemperature(0.1f);
            if (imageOrNull != null) {
                sessionOptBuilder.setGraphOptions(
                    GraphOptions.builder()
                        .setEnableVisionModality(true)
                        .build()
                );
            }

            session = LlmInferenceSession.createFromOptions(llmInference, sessionOptBuilder.build());
            session.addQueryChunk(prompt);
            if (imageOrNull != null) {
                MPImage mpImage = new BitmapImageBuilder(imageOrNull).build();
                session.addImage(mpImage);
            }
            return session.generateResponse();
        } finally {
            if (session != null) {
                try {
                    session.close();
                } catch (Exception ignored) {}
            }
            if (llmInference != null) {
                try {
                    llmInference.close();
                } catch (Exception ignored) {}
            }
        }
    }

    private static Bitmap scaleBitmapDown(Bitmap src, int maxEdge) {
        int w = src.getWidth();
        int h = src.getHeight();
        int max = Math.max(w, h);
        if (max <= maxEdge || max <= 0) {
            return src;
        }
        float scale = (float) maxEdge / (float) max;
        int nw = Math.max(1, Math.round(w * scale));
        int nh = Math.max(1, Math.round(h * scale));
        return Bitmap.createScaledBitmap(src, nw, nh, true);
    }
}
