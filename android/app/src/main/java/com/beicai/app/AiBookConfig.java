package com.beicai.app;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * 三路线 AI 自动记账统一配置模型（存储在原生 SharedPreferences 中，供后台 AutoBookReceiver 直接读取）
 * 严格默认关闭云端 API（Route 3），保障默认 100% 离线隐私
 */
public class AiBookConfig {

    public static final String PREF_NAME = "beicai_ai_config";
    public static final String KEY_CONFIG_JSON = "config_json";

    public static final String ENGINE_HYBRID = "hybrid";
    public static final String ENGINE_RULE = "rule";
    public static final String ENGINE_LOCAL_GEMMA = "local_gemma";
    public static final String ENGINE_CLOUD = "cloud";

    public static final String DEFAULT_GEMINI_BASE = "https://generativelanguage.googleapis.com";
    public static final String DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";

    public String engineMode = ENGINE_HYBRID;
    public double confidenceThreshold = 0.75;

    // 路线 2：端侧离线 Gemma
    public boolean localGemmaEnabled = false;
    public String localBackend = "gpu"; // "gpu" | "cpu"
    public boolean localVisionEnabled = false;
    public String localModelUrl = "";

    // 路线 3：可选 BYOK 云端多模态 / 文本 API（默认关闭）
    public boolean cloudEnabled = false;
    public String cloudProvider = "gemini"; // "gemini" | "openai"
    public String cloudBaseUrl = DEFAULT_GEMINI_BASE;
    public String cloudApiKey = "";
    public String cloudModel = DEFAULT_GEMINI_MODEL;
    public boolean cloudSendImage = true;

    public static AiBookConfig fromPrefs(Context context) {
        AiBookConfig cfg = new AiBookConfig();
        if (context == null) return cfg;
        SharedPreferences prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
        String raw = prefs.getString(KEY_CONFIG_JSON, null);
        if (raw == null || raw.trim().isEmpty()) {
            return cfg;
        }
        try {
            return fromJson(new JSONObject(raw));
        } catch (JSONException e) {
            return cfg;
        }
    }

    public void saveToPrefs(Context context) {
        if (context == null) return;
        SharedPreferences prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
        prefs.edit().putString(KEY_CONFIG_JSON, toJson().toString()).apply();
    }

    public JSONObject toJson() {
        JSONObject root = new JSONObject();
        try {
            root.put("engineMode", engineMode != null ? engineMode : ENGINE_HYBRID);
            root.put("confidenceThreshold", confidenceThreshold);

            JSONObject local = new JSONObject();
            local.put("enabled", localGemmaEnabled);
            local.put("backend", "cpu".equalsIgnoreCase(localBackend) ? "cpu" : "gpu");
            local.put("visionEnabled", localVisionEnabled);
            local.put("modelUrl", localModelUrl != null ? localModelUrl : "");
            root.put("local", local);

            JSONObject cloud = new JSONObject();
            cloud.put("enabled", cloudEnabled);
            cloud.put("provider", "openai".equalsIgnoreCase(cloudProvider) ? "openai" : "gemini");
            cloud.put("baseUrl", cloudBaseUrl != null ? cloudBaseUrl : DEFAULT_GEMINI_BASE);
            cloud.put("apiKey", cloudApiKey != null ? cloudApiKey : "");
            cloud.put("model", cloudModel != null ? cloudModel : DEFAULT_GEMINI_MODEL);
            cloud.put("sendImage", cloudSendImage);
            root.put("cloud", cloud);
        } catch (JSONException ignored) {}
        return root;
    }

    public static AiBookConfig fromJson(JSONObject obj) {
        AiBookConfig cfg = new AiBookConfig();
        if (obj == null) return cfg;

        String mode = obj.optString("engineMode", ENGINE_HYBRID);
        if (ENGINE_RULE.equals(mode) || ENGINE_LOCAL_GEMMA.equals(mode)
            || ENGINE_CLOUD.equals(mode) || ENGINE_HYBRID.equals(mode)) {
            cfg.engineMode = mode;
        }

        double threshold = obj.optDouble("confidenceThreshold", 0.75);
        if (Double.isFinite(threshold) && threshold >= 0.1 && threshold <= 1.0) {
            cfg.confidenceThreshold = threshold;
        }

        JSONObject local = obj.optJSONObject("local");
        if (local != null) {
            cfg.localGemmaEnabled = local.optBoolean("enabled", false);
            cfg.localBackend = "cpu".equalsIgnoreCase(local.optString("backend", "gpu")) ? "cpu" : "gpu";
            cfg.localVisionEnabled = local.optBoolean("visionEnabled", false);
            cfg.localModelUrl = local.optString("modelUrl", "").trim();
        } else {
            cfg.localGemmaEnabled = obj.optBoolean("localGemmaEnabled", false);
            cfg.localBackend = "cpu".equalsIgnoreCase(obj.optString("localBackend", "gpu")) ? "cpu" : "gpu";
            cfg.localVisionEnabled = obj.optBoolean("localVisionEnabled", false);
            cfg.localModelUrl = obj.optString("localModelUrl", "").trim();
        }

        JSONObject cloud = obj.optJSONObject("cloud");
        if (cloud != null) {
            cfg.cloudEnabled = cloud.optBoolean("enabled", false);
            cfg.cloudProvider = "openai".equalsIgnoreCase(cloud.optString("provider", "gemini")) ? "openai" : "gemini";
            cfg.cloudBaseUrl = cloud.optString("baseUrl", DEFAULT_GEMINI_BASE).trim();
            cfg.cloudApiKey = cloud.optString("apiKey", "").trim();
            cfg.cloudModel = cloud.optString("model", DEFAULT_GEMINI_MODEL).trim();
            cfg.cloudSendImage = cloud.optBoolean("sendImage", true);
        } else {
            cfg.cloudEnabled = obj.optBoolean("cloudEnabled", false);
            cfg.cloudProvider = "openai".equalsIgnoreCase(obj.optString("cloudProvider", "gemini")) ? "openai" : "gemini";
            cfg.cloudBaseUrl = obj.optString("cloudBaseUrl", DEFAULT_GEMINI_BASE).trim();
            cfg.cloudApiKey = obj.optString("cloudApiKey", "").trim();
            cfg.cloudModel = obj.optString("cloudModel", DEFAULT_GEMINI_MODEL).trim();
            cfg.cloudSendImage = obj.optBoolean("cloudSendImage", true);
        }

        return cfg;
    }

    public boolean isCloudConfigured() {
        return cloudEnabled && cloudApiKey != null && !cloudApiKey.trim().isEmpty();
    }
}
