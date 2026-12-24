package com.beicai.app;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Base64;
import android.util.Log;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 自动记账插件 - Capacitor 桥接层
 * 统一提供：三路线自动记账、端侧 Gemma 模型管理、云端多模态测试、选图 AI 识账
 */
@CapacitorPlugin(name = "AutoBook")
public class AutoBookPlugin extends Plugin {

    private static final String TAG = "AutoBookPlugin";
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final ExecutorService modelExecutor = Executors.newSingleThreadExecutor();
    private final AtomicBoolean downloadCancelFlag = new AtomicBoolean(false);
    private OcrService ocrService;

    @Override
    public void load() {
        super.load();
        ocrService = new OcrService();
    }

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        downloadCancelFlag.set(true);
        if (ocrService != null) {
            ocrService.close();
            ocrService = null;
        }
        executor.shutdown();
        modelExecutor.shutdown();
    }

    /**
     * 主方法：执行当前屏幕三路线自动记账
     */
    @PluginMethod()
    public void autoBook(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            JSObject ret = new JSObject();
            ret.put("success", false);
            ret.put("error", "api_level");
            ret.put("message", "自动记账需要 Android 11 或更高版本");
            call.resolve(ret);
            return;
        }

        if (!AutoBookAccessibilityService.isRunning()) {
            JSObject ret = new JSObject();
            ret.put("success", false);
            ret.put("needAccessibility", true);
            ret.put("message", "需要开启无障碍权限才能使用自动记账");
            call.resolve(ret);
            return;
        }

        call.setKeepAlive(true);
        executor.execute(() -> {
            try {
                AutoBookPipeline.PipelineOutcome outcome = AutoBookPipeline.executeFromScreen(getContext(), ocrService);
                if (outcome == null || outcome.result == null) {
                    JSObject ret = new JSObject();
                    ret.put("success", false);
                    ret.put("error", "recognition_failed");
                    ret.put("message", "识别失败。请先打开支付页面，再从通知栏点击「自动记」。");
                    call.resolve(ret);
                    return;
                }

                JSObject data = buildJsData(outcome);
                JSObject ret = new JSObject();
                ret.put("success", true);
                ret.put("data", data);
                if (outcome.warning != null) {
                    ret.put("warning", outcome.warning);
                }
                call.resolve(ret);
            } catch (Exception e) {
                Log.e(TAG, "自动记账失败", e);
                JSObject ret = new JSObject();
                ret.put("success", false);
                ret.put("error", "unknown");
                ret.put("message", "自动记账失败: " + e.getMessage());
                call.resolve(ret);
            }
        });
    }

    /**
     * 从用户选取的图片 Base64 执行完整三路线识别
     */
    @PluginMethod()
    public void recognizeImage(PluginCall call) {
        String base64 = call.getString("imageBase64", "");
        if (base64 == null || base64.trim().isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("success", false);
            ret.put("message", "图片数据为空");
            call.resolve(ret);
            return;
        }
        call.setKeepAlive(true);
        executor.execute(() -> {
            Bitmap bitmap = null;
            try {
                String pure = base64.contains(",") ? base64.substring(base64.indexOf(',') + 1) : base64;
                byte[] bytes = Base64.decode(pure, Base64.DEFAULT);
                bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
                if (bitmap == null) {
                    JSObject ret = new JSObject();
                    ret.put("success", false);
                    ret.put("message", "无法解码图片");
                    call.resolve(ret);
                    return;
                }
                AutoBookPipeline.PipelineOutcome outcome = AutoBookPipeline.executeFromBitmap(getContext(), bitmap, ocrService);
                JSObject ret = new JSObject();
                ret.put("success", true);
                ret.put("data", buildJsData(outcome));
                if (outcome.warning != null) {
                    ret.put("warning", outcome.warning);
                }
                call.resolve(ret);
            } catch (Exception e) {
                Log.e(TAG, "图片识别失败", e);
                JSObject ret = new JSObject();
                ret.put("success", false);
                ret.put("message", "图片识别失败: " + e.getMessage());
                call.resolve(ret);
            } finally {
                if (bitmap != null && !bitmap.isRecycled()) {
                    bitmap.recycle();
                }
            }
        });
    }

    private JSObject buildJsData(AutoBookPipeline.PipelineOutcome outcome) {
        TransactionParser.ParseResult parsed = outcome.result;
        JSObject data = new JSObject();
        data.put("amount", parsed.amount != null ? parsed.amount : "");
        data.put("type", parsed.type != null ? parsed.type : "expense");
        data.put("category", parsed.category != null ? parsed.category : "其他");
        data.put("icon", parsed.icon != null ? parsed.icon : "ellipsis-horizontal-outline");
        data.put("merchant", parsed.merchant != null ? parsed.merchant : "");
        data.put("paymentMethod", parsed.paymentMethod != null ? parsed.paymentMethod : "");
        data.put("note", parsed.note != null ? parsed.note : "");
        data.put("date", parsed.date != null ? parsed.date : "");
        data.put("confidence", parsed.confidence);
        data.put("source", parsed.source != null ? parsed.source : "ocr");
        String raw = outcome.rawText != null ? outcome.rawText : "";
        data.put("rawText", raw.length() > 500 ? raw.substring(0, 500) : raw);
        return data;
    }

    // ==================== 配置同步 ====================

    @PluginMethod()
    public void getAiConfig(PluginCall call) {
        try {
            AiBookConfig cfg = AiBookConfig.fromPrefs(getContext());
            JSObject ret = new JSObject(cfg.toJson().toString());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("读取 AI 配置失败: " + e.getMessage(), e);
        }
    }

    @PluginMethod()
    public void saveAiConfig(PluginCall call) {
        try {
            JSObject configObj = call.getObject("config");
            if (configObj == null) {
                configObj = call.getData();
            }
            AiBookConfig cfg = AiBookConfig.fromJson(new JSONObject(configObj.toString()));
            cfg.saveToPrefs(getContext());
            JSObject ret = new JSObject();
            ret.put("success", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("保存 AI 配置失败: " + e.getMessage(), e);
        }
    }

    // ==================== 路线 2：端侧 Gemma 模型管理 ====================

    @PluginMethod()
    public void getLocalModelStatus(PluginCall call) {
        LocalLlmService.ModelStatus status = LocalLlmService.getModelStatus(getContext());
        call.resolve(modelStatusToJs(status));
    }

    @PluginMethod()
    public void importLocalModel(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        call.setKeepAlive(true);
        startActivityForResult(call, intent, "handleModelPickResult");
    }

    @ActivityCallback
    private void handleModelPickResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            JSObject ret = new JSObject();
            ret.put("success", false);
            ret.put("cancelled", true);
            call.resolve(ret);
            return;
        }
        Uri uri = result.getData().getData();
        modelExecutor.execute(() -> {
            try {
                LocalLlmService.ModelStatus status = LocalLlmService.importModelFromUri(
                    getContext(),
                    uri,
                    (copied, total, pct) -> {
                        JSObject evt = new JSObject();
                        evt.put("phase", "import");
                        evt.put("loaded", copied);
                        evt.put("total", total);
                        evt.put("percent", pct);
                        notifyListeners("modelDownloadProgress", evt);
                    }
                );
                JSObject ret = modelStatusToJs(status);
                ret.put("success", true);
                call.resolve(ret);
            } catch (Exception e) {
                JSObject ret = new JSObject();
                ret.put("success", false);
                ret.put("message", "导入失败: " + e.getMessage());
                call.resolve(ret);
            }
        });
    }

    @PluginMethod()
    public void downloadLocalModel(PluginCall call) {
        String url = call.getString("url", "");
        String fileName = call.getString("fileName", "");
        downloadCancelFlag.set(false);
        call.setKeepAlive(true);
        modelExecutor.execute(() -> {
            try {
                LocalLlmService.ModelStatus status = LocalLlmService.downloadModel(
                    getContext(),
                    url,
                    fileName,
                    (downloaded, total, pct) -> {
                        JSObject evt = new JSObject();
                        evt.put("phase", "download");
                        evt.put("loaded", downloaded);
                        evt.put("total", total);
                        evt.put("percent", pct);
                        notifyListeners("modelDownloadProgress", evt);
                    },
                    downloadCancelFlag
                );
                JSObject ret = modelStatusToJs(status);
                ret.put("success", true);
                call.resolve(ret);
            } catch (Exception e) {
                JSObject ret = new JSObject();
                ret.put("success", false);
                ret.put("message", e.getMessage() != null ? e.getMessage() : "下载失败");
                call.resolve(ret);
            }
        });
    }

    @PluginMethod()
    public void cancelModelDownload(PluginCall call) {
        downloadCancelFlag.set(true);
        JSObject ret = new JSObject();
        ret.put("success", true);
        call.resolve(ret);
    }

    @PluginMethod()
    public void deleteLocalModel(PluginCall call) {
        boolean ok = LocalLlmService.deleteModel(getContext());
        JSObject ret = modelStatusToJs(LocalLlmService.getModelStatus(getContext()));
        ret.put("success", ok);
        call.resolve(ret);
    }

    @PluginMethod()
    public void testLocalModel(PluginCall call) {
        call.setKeepAlive(true);
        modelExecutor.execute(() -> {
            long start = System.currentTimeMillis();
            try {
                AiBookConfig cfg = AiBookConfig.fromPrefs(getContext());
                String sample = "支付成功 瑞幸咖啡(国贸店) 实付¥19.90 优惠立减¥5.00 付款方式：花呗 2026-12-24";
                String out = LocalLlmService.parseTransaction(getContext(), sample, null, cfg);
                long latency = System.currentTimeMillis() - start;
                TransactionParser.ParseResult parsed = TransactionParser.mergeAiJson(
                    TransactionParser.parse(sample), out, "local_gemma"
                );
                JSObject ret = new JSObject();
                ret.put("success", true);
                ret.put("latencyMs", latency);
                ret.put("rawOutput", out);
                ret.put("parsed", new JSObject(AutoBookPipeline.toJsonObject(parsed).toString()));
                call.resolve(ret);
            } catch (Exception e) {
                JSObject ret = new JSObject();
                ret.put("success", false);
                ret.put("message", "本地模型测试失败: " + e.getMessage());
                call.resolve(ret);
            }
        });
    }

    // ==================== 路线 3：云端连接测试 ====================

    @PluginMethod()
    public void testCloudConnection(PluginCall call) {
        call.setKeepAlive(true);
        executor.execute(() -> {
            try {
                JSObject configObj = call.getObject("config");
                AiBookConfig cfg = configObj != null
                    ? AiBookConfig.fromJson(new JSONObject(configObj.toString()))
                    : AiBookConfig.fromPrefs(getContext());
                CloudLlmService.TestResult tr = CloudLlmService.testConnection(cfg);
                JSObject ret = new JSObject();
                ret.put("ok", tr.ok);
                ret.put("latencyMs", tr.latencyMs);
                ret.put("message", tr.message);
                call.resolve(ret);
            } catch (Exception e) {
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("latencyMs", 0);
                ret.put("message", "测试异常: " + e.getMessage());
                call.resolve(ret);
            }
        });
    }

    private JSObject modelStatusToJs(LocalLlmService.ModelStatus status) {
        JSObject ret = new JSObject();
        ret.put("installed", status.installed);
        ret.put("fileName", status.fileName);
        ret.put("filePath", status.filePath);
        ret.put("sizeBytes", status.sizeBytes);
        ret.put("supportsVisionHint", status.supportsVisionHint);
        return ret;
    }

    // ==================== 权限与冷启动结果 ====================

    @PluginMethod()
    public void checkAccessibility(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("enabled", AutoBookAccessibilityService.isRunning());
        call.resolve(ret);
    }

    @PluginMethod()
    public void openAccessibilitySettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("success", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("无法打开设置页: " + e.getMessage(), e);
        }
    }

    @PluginMethod()
    public void openAppSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("success", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("无法打开应用设置: " + e.getMessage(), e);
        }
    }

    @PluginMethod()
    public void getPendingAction(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(
            MainActivity.PREF_NAME, android.content.Context.MODE_PRIVATE
        );
        String action = prefs.getString(MainActivity.KEY_ACTION, null);
        if (action != null) {
            prefs.edit().remove(MainActivity.KEY_ACTION).apply();
        }
        JSObject ret = new JSObject();
        ret.put("action", action);
        call.resolve(ret);
    }

    @PluginMethod()
    public void getPendingAutoBookResult(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(
            MainActivity.PREF_NAME, android.content.Context.MODE_PRIVATE
        );
        String resultJson = prefs.getString("auto_book_result", null);
        String action = prefs.getString(MainActivity.KEY_ACTION, null);

        if ("auto-book-result".equals(action) && resultJson != null) {
            prefs.edit()
                .remove(MainActivity.KEY_ACTION)
                .remove("auto_book_result")
                .apply();
            JSObject ret = new JSObject();
            ret.put("hasResult", true);
            ret.put("result", resultJson);
            call.resolve(ret);
        } else {
            JSObject ret = new JSObject();
            ret.put("hasResult", false);
            call.resolve(ret);
        }
    }
}
