import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

globalThis.window = {};
globalThis.localStorage = {
    get length() { return 0; },
    key() { return null; },
    getItem() { return null; },
    setItem() {},
    removeItem() {},
    clear() {}
};

const { ASSET_PRESETS, matchBrandIconByName, getDisplayAssetIcon } = await import('../js/assets.js');

test('所有引用本地 SVG 的资产预设文件均真实存在且包含 viewBox', () => {
    const allPresets = Object.values(ASSET_PRESETS).flat();
    assert.ok(allPresets.length >= 60, `预期预设总数>=60，实际=${allPresets.length}`);

    const svgPresets = allPresets.filter(p => p.icon.startsWith('picture/'));
    assert.ok(svgPresets.length >= 45);
    for (const p of svgPresets) {
        const fp = path.join(process.cwd(), p.icon);
        assert.ok(fs.existsSync(fp), `缺失 SVG 文件: ${p.icon} (${p.name})`);
        const content = fs.readFileSync(fp, 'utf8');
        assert.match(content, /^<svg\b[^>]*\bviewBox="/i, `SVG 缺少 viewBox: ${p.icon}`);
    }
});

test('负债预设包含花呗、借呗、京东白条、美团月付、抖音月付、微信分付及各银行信用卡', () => {
    const creditNames = ASSET_PRESETS.credit.map(p => p.name);
    for (const required of [
        '花呗', '借呗', '京东白条', '美团月付', '抖音月付', '微信分付',
        '招商银行信用卡', '工商银行信用卡', '建设银行信用卡', '农业银行信用卡',
        '中国银行信用卡', '交通银行信用卡', '中信银行信用卡', '广发银行信用卡'
    ]) {
        assert.ok(creditNames.includes(required), `负债预设缺少: ${required}`);
    }
});

test('matchBrandIconByName 与 getDisplayAssetIcon 正确匹配简称和老数据', () => {
    assert.equal(matchBrandIconByName('招行信用卡'), 'picture/icons/cmb.svg');
    assert.equal(matchBrandIconByName('工行白金卡'), 'picture/icons/icbc.svg');
    assert.equal(matchBrandIconByName('我的京东白条'), 'picture/icons/jdbaitiao.svg');
    assert.equal(matchBrandIconByName('美团月付'), 'picture/icons/meituan.svg');
    assert.equal(matchBrandIconByName('抖音月付'), 'picture/icons/douyin.svg');
    assert.equal(matchBrandIconByName('数字人民币钱包'), 'picture/icons/ecny.svg');
    assert.equal(getDisplayAssetIcon({ name: '招商银行信用卡', type: 'credit', icon: 'card-outline' }), 'picture/icons/cmb.svg');
    assert.equal(getDisplayAssetIcon({ name: '花呗', type: 'credit', icon: 'flower-outline' }), 'picture/icons/huabei.svg');
    assert.equal(getDisplayAssetIcon({ name: '自定义无品牌账户', type: 'cash', icon: 'wallet-outline' }), 'wallet-outline');
});
