package com.beicai.app;

import android.graphics.Bitmap;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * 路线 3：可选 BYOK 云端多模态 / 文本 LLM 服务
 * 支持 Gemini generateContent API 与 OpenAI 兼容 /v1/chat/completions API
 * 默认关闭；仅当用户主动开启并填入自己的 API Key 时调用
 */
public class CloudLlmService {

    private static final int MAX_CLOUD_IMAGE_EDGE = 1024;
    private static final int JPEG_QUALITY = 75;
    private static final int CONNECT_TIMEOUT_MS = 15000;
    private static final int READ_TIMEOUT_MS = 30000;

    public static class TestResult {
        public final boolean ok;
        public final long latencyMs;
        public final String message;

        public TestResult(boolean ok, long latencyMs, String message) {
            this.ok = ok;
            this.latencyMs = latencyMs;
            this.message = message;
        }
    }

    /** 构造 Gemini REST Endpoint（不包含 API Key，改用请求头 x-goog-api-key） */
    public static String buildGeminiEndpoint(String baseUrl, String model) {
        String base = (baseUrl == null || baseUrl.trim().isEmpty())
            ? AiBookConfig.DEFAULT_GEMINI_BASE
            : baseUrl.trim().replaceAll("/+$", "");
        String m = (model == null || model.trim().isEmpty())
            ? AiBookConfig.DEFAULT_GEMINI_MODEL
            : model.trim().replaceAll("^models/", "");
        if (base.endsWith("/v1beta")) {
            return base + "/models/" + m + ":generateContent";
        }
        return base + "/v1beta/models/" + m + ":generateContent";
    }

    /** 构造 OpenAI 兼容 Endpoint */
    public static String buildOpenAiEndpoint(String baseUrl) {
        String base = (baseUrl == null || baseUrl.trim().isEmpty())
            ? "https://api.openai.com/v1"
            : baseUrl.trim().replaceAll("/+$", "");
        if (base.endsWith("/chat/completions")) {
            return base;
        }
        if (base.endsWith("/v1")) {
            return base + "/chat/completions";
        }
        return base + "/v1/chat/completions";
    }

    /** 构造 Gemini 请求体 JSON */
    public static String buildGeminiPayloadJson(String prompt, String base64JpegOrNull) throws JSONException {
        JSONObject root = new JSONObject();
        JSONArray parts = new JSONArray();
        parts.put(new JSONObject().put("text", prompt));
        if (base64JpegOrNull != null && !base64JpegOrNull.isEmpty()) {
            JSONObject inlineData = new JSONObject();
            inlineData.put("mimeType", "image/jpeg");
            inlineData.put("data", base64JpegOrNull);
            parts.put(new JSONObject().put("inlineData", inlineData));
        }
        JSONObject content = new JSONObject();
        content.put("role", "user");
        content.put("parts", parts);
        root.put("contents", new JSONArray().put(content));

        JSONObject genConfig = new JSONObject();
        genConfig.put("temperature", 0.1);
        genConfig.put("maxOutputTokens", 512);
        root.put("generationConfig", genConfig);
        return root.toString();
    }

    /** 构造 OpenAI 兼容请求体 JSON */
    public static String buildOpenAiPayloadJson(String model, String prompt, String base64JpegOrNull) throws JSONException {
        JSONObject root = new JSONObject();
        root.put("model", (model == null || model.trim().isEmpty()) ? "gpt-4o-mini" : model.trim());
        root.put("temperature", 0.1);
        root.put("max_tokens", 512);

        JSONObject message = new JSONObject();
        message.put("role", "user");
        if (base64JpegOrNull != null && !base64JpegOrNull.isEmpty()) {
            JSONArray contentArr = new JSONArray();
            contentArr.put(new JSONObject().put("type", "text").put("text", prompt));
            JSONObject imgObj = new JSONObject()
                .put("url", "data:image/jpeg;base64," + base64JpegOrNull);
            contentArr.put(new JSONObject()
                .put("type", "image_url")
                .put("image_url", imgObj));
            message.put("content", contentArr);
        } else {
            message.put("content", prompt);
        }
        root.put("messages", new JSONArray().put(message));
        return root.toString();
    }

    /** 从 Gemini 响应提取模型文本 */
    public static String extractTextFromGeminiResponse(String responseBody) throws JSONException {
        JSONObject root = new JSONObject(responseBody);
        JSONArray candidates = root.optJSONArray("candidates");
        if (candidates == null || candidates.length() == 0) return "";
        JSONObject content = candidates.getJSONObject(0).optJSONObject("content");
        if (content == null) return "";
        JSONArray parts = content.optJSONArray("parts");
        if (parts == null || parts.length() == 0) return "";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < parts.length(); i++) {
            String t = parts.getJSONObject(i).optString("text", "");
            if (!t.isEmpty()) sb.append(t);
        }
        return sb.toString();
    }

    /** 从 OpenAI 兼容响应提取模型文本 */
    public static String extractTextFromOpenAiResponse(String responseBody) throws JSONException {
        JSONObject root = new JSONObject(responseBody);
        JSONArray choices = root.optJSONArray("choices");
        if (choices == null || choices.length() == 0) return "";
        JSONObject msg = choices.getJSONObject(0).optJSONObject("message");
        if (msg == null) return "";
        Object content = msg.opt("content");
        if (content instanceof String) {
            return (String) content;
        }
        if (content instanceof JSONArray) {
            JSONArray arr = (JSONArray) content;
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < arr.length(); i++) {
                JSONObject item = arr.optJSONObject(i);
                if (item != null && "text".equals(item.optString("type"))) {
                    sb.append(item.optString("text", ""));
                }
            }
            return sb.toString();
        }
        return "";
    }

    /** 调用云端 API 解析交易（支持截图多模态或纯文字） */
    public static String parseTransaction(String rawText, Bitmap screenshotOrNull, AiBookConfig config) throws Exception {
        if (config == null || !config.isCloudConfigured()) {
            throw new IllegalStateException("云端 AI API 未开启或未填写 API Key");
        }

        String base64Img = null;
        if (config.cloudSendImage && screenshotOrNull != null) {
            base64Img = encodeBitmapToBase64Jpeg(screenshotOrNull);
        }
        String prompt = LocalLlmService.buildBookkeepingPrompt(rawText, base64Img != null);

        boolean isOpenAi = "openai".equalsIgnoreCase(config.cloudProvider);
        String endpoint = isOpenAi
            ? buildOpenAiEndpoint(config.cloudBaseUrl)
            : buildGeminiEndpoint(config.cloudBaseUrl, config.cloudModel);
        String payload = isOpenAi
            ? buildOpenAiPayloadJson(config.cloudModel, prompt, base64Img)
            : buildGeminiPayloadJson(prompt, base64Img);

        String resp = postJson(endpoint, payload, isOpenAi, config.cloudApiKey);
        return isOpenAi
            ? extractTextFromOpenAiResponse(resp)
            : extractTextFromGeminiResponse(resp);
    }

    /** 测试云端 API 连通性 */
    public static TestResult testConnection(AiBookConfig config) {
        if (config == null || config.cloudApiKey == null || config.cloudApiKey.trim().isEmpty()) {
            return new TestResult(false, 0, "请先填写 API Key");
        }
        long start = System.currentTimeMillis();
        try {
            boolean isOpenAi = "openai".equalsIgnoreCase(config.cloudProvider);
            String endpoint = isOpenAi
                ? buildOpenAiEndpoint(config.cloudBaseUrl)
                : buildGeminiEndpoint(config.cloudBaseUrl, config.cloudModel);
            String testPrompt = "请仅回复 OK";
            String payload = isOpenAi
                ? buildOpenAiPayloadJson(config.cloudModel, testPrompt, null)
                : buildGeminiPayloadJson(testPrompt, null);
            String resp = postJson(endpoint, payload, isOpenAi, config.cloudApiKey.trim());
            String text = isOpenAi
                ? extractTextFromOpenAiResponse(resp)
                : extractTextFromGeminiResponse(resp);
            long latency = System.currentTimeMillis() - start;
            if (text == null || text.trim().isEmpty()) {
                return new TestResult(false, latency, "连接成功但返回为空");
            }
            return new TestResult(true, latency, "连接成功（" + latency + "ms）");
        } catch (Exception e) {
            long latency = System.currentTimeMillis() - start;
            String msg = e.getMessage() != null ? e.getMessage() : "未知错误";
            if (msg.length() > 140) msg = msg.substring(0, 140);
            return new TestResult(false, latency, "连接失败：" + msg);
        }
    }

    private static String postJson(String endpoint, String jsonBody, boolean isOpenAi, String apiKey) throws IOException {
        HttpURLConnection conn = (HttpURLConnection) new URL(endpoint).openConnection();
        conn.setRequestMethod("POST");
        conn.setDoOutput(true);
        conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
        conn.setReadTimeout(READ_TIMEOUT_MS);
        conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
        if (isOpenAi) {
            conn.setRequestProperty("Authorization", "Bearer " + apiKey);
        } else {
            conn.setRequestProperty("x-goog-api-key", apiKey);
        }

        byte[] bodyBytes = jsonBody.getBytes(StandardCharsets.UTF_8);
        try (OutputStream out = conn.getOutputStream()) {
            out.write(bodyBytes);
            out.flush();
        }

        int status = conn.getResponseCode();
        InputStream stream = (status >= 200 && status < 300) ? conn.getInputStream() : conn.getErrorStream();
        String responseText = readStream(stream);
        conn.disconnect();

        if (status < 200 || status >= 300) {
            throw new IOException("HTTP " + status + " " + extractErrorBrief(responseText));
        }
        return responseText;
    }

    private static String readStream(InputStream in) throws IOException {
        if (in == null) return "";
        StringBuilder sb = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                sb.append(line).append('\n');
            }
        }
        return sb.toString();
    }

    private static String extractErrorBrief(String body) {
        if (body == null || body.trim().isEmpty()) return "";
        try {
            JSONObject obj = new JSONObject(body);
            JSONObject err = obj.optJSONObject("error");
            if (err != null) {
                return err.optString("message", body.trim());
            }
        } catch (Exception ignored) {}
        String flat = body.replaceAll("\\s+", " ").trim();
        return flat.length() > 100 ? flat.substring(0, 100) : flat;
    }

    private static String encodeBitmapToBase64Jpeg(Bitmap src) {
        Bitmap scaled = src;
        int max = Math.max(src.getWidth(), src.getHeight());
        if (max > MAX_CLOUD_IMAGE_EDGE && max > 0) {
            float scale = (float) MAX_CLOUD_IMAGE_EDGE / (float) max;
            int nw = Math.max(1, Math.round(src.getWidth() * scale));
            int nh = Math.max(1, Math.round(src.getHeight() * scale));
            scaled = Bitmap.createScaledBitmap(src, nw, nh, true);
        }
        try {
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            scaled.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, baos);
            return Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
        } finally {
            if (scaled != src && !scaled.isRecycled()) {
                scaled.recycle();
            }
        }
    }
}
