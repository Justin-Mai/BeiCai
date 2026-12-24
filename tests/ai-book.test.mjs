import test from 'node:test';
import assert from 'node:assert/strict';

const storeMap = new Map();
globalThis.localStorage = {
    getItem(k) { return storeMap.has(k) ? storeMap.get(k) : null; },
    setItem(k, v) { storeMap.set(k, String(v)); },
    removeItem(k) { storeMap.delete(k); },
    clear() { storeMap.clear(); }
};
globalThis.window = { localStorage: globalThis.localStorage };

const { matchAccountByPaymentMethod, parseAiTransactionJson, sanitizeDisplayText, LOCAL_MODEL_PRESETS } = await import('../js/ai-book.js');
const { initStore, getAiBookConfig, saveAiBookConfig } = await import('../js/store.js');

test('matchAccountByPaymentMethod 精确匹配与银行简称/卡种消歧', () => {
    const accounts = [
        { id: '1', name: '招商银行', type: 'bank' },
        { id: '2', name: '招行信用卡(8848)', type: 'credit' },
        { id: '3', name: '微信零钱', type: 'virtual' },
        { id: '4', name: '花呗', type: 'credit' },
        { id: '5', name: '京东白条', type: 'credit' },
        { id: '6', name: '支付宝余额', type: 'virtual' }
    ];

    assert.equal(matchAccountByPaymentMethod('招商银行信用卡(8848)', accounts)?.id, '2');
    assert.equal(matchAccountByPaymentMethod('招商银行信用卡', accounts)?.id, '2');
    assert.equal(matchAccountByPaymentMethod('招商银行储蓄卡', accounts)?.id, '1');
    assert.equal(matchAccountByPaymentMethod('零钱', accounts)?.id, '3');
    assert.equal(matchAccountByPaymentMethod('微信零钱', accounts)?.id, '3');
    assert.equal(matchAccountByPaymentMethod('蚂蚁花呗', accounts)?.id, '4');
    assert.equal(matchAccountByPaymentMethod('白条', accounts)?.id, '5');
    assert.equal(matchAccountByPaymentMethod('余额', accounts)?.id, '6');
    assert.equal(matchAccountByPaymentMethod('神秘未知卡', accounts), null);
});

test('parseAiTransactionJson 兼容 Markdown 代码块、千分位、非法日期与未知分类兜底', () => {
    const raw = '识别结果如下：\n```json\n{"amount":"¥1,280.50","type":"expense","category":"购物","merchant":"京东","paymentMethod":"京东白条","date":"2026-12-20","note":"买耳机"}\n```';
    const parsed = parseAiTransactionJson(raw, '2026-12-24');
    assert.equal(parsed.amount, '1280.50');
    assert.equal(parsed.type, 'expense');
    assert.equal(parsed.category, '购物');
    assert.equal(parsed.icon, 'cart-outline');
    assert.equal(parsed.merchant, '京东');
    assert.equal(parsed.paymentMethod, '京东白条');
    assert.equal(parsed.date, '2026-12-20');
    assert.equal(parsed.note, '买耳机');

    const fallback = parseAiTransactionJson('{"amount":"50","type":"income","category":"火星分类","date":"2026-99-99"}', '2026-12-24');
    assert.equal(fallback.amount, '50.00');
    assert.equal(fallback.type, 'income');
    assert.equal(fallback.category, '其他');
    assert.equal(fallback.date, '2026-12-24');

    assert.equal(parseAiTransactionJson('完全不是JSON的文本', '2026-12-24'), null);
});

test('AI 自动记账配置默认关闭云端且独立持久化', async () => {
    storeMap.clear();
    await initStore();
    const def = getAiBookConfig();
    assert.equal(def.engineMode, 'hybrid');
    assert.equal(def.cloud.enabled, false);
    assert.equal(def.cloud.apiKey, '');

    await saveAiBookConfig({
        ...def,
        engineMode: 'cloud',
        cloud: {
            ...def.cloud,
            enabled: true,
            provider: 'openai',
            baseUrl: 'https://api.deepseek.com/v1',
            apiKey: 'sk-test-secret-12345',
            model: 'deepseek-chat',
            sendImage: false
        }
    });

    const loaded = getAiBookConfig();
    assert.equal(loaded.engineMode, 'cloud');
    assert.equal(loaded.cloud.enabled, true);
    assert.equal(loaded.cloud.apiKey, 'sk-test-secret-12345');
    assert.equal(loaded.cloud.model, 'deepseek-chat');

    // 模拟刷新页面后重新初始化存储层，验证持久化恢复
    await initStore();
    const reloaded = getAiBookConfig();
    assert.equal(reloaded.engineMode, 'cloud');
    assert.equal(reloaded.cloud.enabled, true);
    assert.equal(reloaded.cloud.apiKey, 'sk-test-secret-12345');
    assert.equal(reloaded.cloud.model, 'deepseek-chat');
});

test('sanitizeDisplayText 清洗首尾装饰标点并拒绝纯标点', () => {
    assert.equal(sanitizeDisplayText('  ：星巴克咖啡 >  '), '星巴克咖啡');
    assert.equal(sanitizeDisplayText('花呗 ›'), '花呗');
    assert.equal(sanitizeDisplayText('---'), '');
    assert.equal(sanitizeDisplayText('··· >>'), '');
    assert.equal(sanitizeDisplayText('7-11便利店'), '7-11便利店');
    assert.equal(sanitizeDisplayText('招商银行信用卡(8848)'), '招商银行信用卡(8848)');

    const parsed = parseAiTransactionJson(
        '{"amount":"非法!!","type":"expense","category":"餐饮","merchant":"星巴克 >","paymentMethod":"花呗 ›","note":"---"}',
        '2026-12-24'
    );
    assert.equal(parsed.amount, '');
    assert.equal(parsed.merchant, '星巴克');
    assert.equal(parsed.paymentMethod, '花呗');
    assert.equal(parsed.note, '星巴克');
});

test('LOCAL_MODEL_PRESETS 均包含有效魔搭直链且仅 Gemma 3n 开启视觉', () => {
    const keys = Object.keys(LOCAL_MODEL_PRESETS);
    assert.deepEqual(keys, ['gemma3_270m', 'gemma3_1b', 'qwen25_15b', 'gemma3n_e2b']);
    for (const k of keys) {
        const p = LOCAL_MODEL_PRESETS[k];
        assert.ok(p.url.startsWith('https://modelscope.cn/'));
        assert.ok(p.fileName.endsWith('.task'));
        assert.equal(p.vision, k === 'gemma3n_e2b');
    }
});
