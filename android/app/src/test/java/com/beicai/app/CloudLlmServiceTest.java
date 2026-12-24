package com.beicai.app;

import org.json.JSONObject;
import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class CloudLlmServiceTest {

    @Test
    public void buildsNormalizedEndpoints() {
        assertEquals(
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
            CloudLlmService.buildGeminiEndpoint("https://generativelanguage.googleapis.com/", "gemini-2.5-flash")
        );
        assertEquals(
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
            CloudLlmService.buildGeminiEndpoint("https://generativelanguage.googleapis.com/v1beta", "models/gemini-2.5-flash")
        );
        assertEquals(
            "https://api.deepseek.com/v1/chat/completions",
            CloudLlmService.buildOpenAiEndpoint("https://api.deepseek.com")
        );
        assertEquals(
            "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions",
            CloudLlmService.buildOpenAiEndpoint("https://dashscope.aliyuncs.com/compatible-mode/v1/")
        );
    }

    @Test
    public void buildsGeminiAndOpenAiPayloadsWithAndWithoutImage() throws Exception {
        String geminiJson = CloudLlmService.buildGeminiPayloadJson("测试提示", "QUJD");
        JSONObject gObj = new JSONObject(geminiJson);
        assertTrue(gObj.getJSONArray("contents").getJSONObject(0).getJSONArray("parts").length() == 2);
        assertEquals(
            "QUJD",
            gObj.getJSONArray("contents").getJSONObject(0).getJSONArray("parts")
                .getJSONObject(1).getJSONObject("inlineData").getString("data")
        );

        String openAiJson = CloudLlmService.buildOpenAiPayloadJson("qwen-vl-plus", "测试提示", "QUJD");
        JSONObject oObj = new JSONObject(openAiJson);
        assertEquals("qwen-vl-plus", oObj.getString("model"));
        assertEquals(
            "image_url",
            oObj.getJSONArray("messages").getJSONObject(0).getJSONArray("content")
                .getJSONObject(1).getString("type")
        );

        String textOnly = CloudLlmService.buildOpenAiPayloadJson("deepseek-chat", "hello", null);
        JSONObject tObj = new JSONObject(textOnly);
        assertEquals("hello", tObj.getJSONArray("messages").getJSONObject(0).getString("content"));
    }

    @Test
    public void extractsTextFromGeminiAndOpenAiResponses() throws Exception {
        String geminiResp = "{\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"{\\\"amount\\\":\\\"20.00\\\"}\"}]}}]}";
        assertEquals("{\"amount\":\"20.00\"}", CloudLlmService.extractTextFromGeminiResponse(geminiResp));

        String openAiResp = "{\"choices\":[{\"message\":{\"content\":\"{\\\"amount\\\":\\\"35.00\\\"}\"}}]}";
        assertEquals("{\"amount\":\"35.00\"}", CloudLlmService.extractTextFromOpenAiResponse(openAiResp));

        AiBookConfig defaultCfg = new AiBookConfig();
        assertFalse(defaultCfg.cloudEnabled);
        assertFalse(defaultCfg.isCloudConfigured());
    }
}
