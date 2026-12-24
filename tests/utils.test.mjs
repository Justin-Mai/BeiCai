import test from 'node:test';
import assert from 'node:assert/strict';
import {
    escapeHtml,
    parseLocalDate,
    formatLocalDate,
    formatLocalYearMonth,
    getLocalDateCompact,
    getISOWeekInfo,
    renderIconHtml
} from '../js/utils.js';

test('escapeHtml 转义全部 HTML 危险字符', () => {
    assert.equal(escapeHtml(''), '');
    assert.equal(escapeHtml(null), '');
    assert.equal(escapeHtml(undefined), '');
    assert.equal(
        escapeHtml(`<script>alert("x'&")</script>`),
        '&lt;script&gt;alert(&quot;x&#39;&amp;&quot;)&lt;/script&gt;'
    );
});

test('parseLocalDate 严格校验日期并按本地时区构建', () => {
    const d = parseLocalDate('2026-12-24');
    assert.ok(d instanceof Date);
    assert.equal(d.getFullYear(), 2026);
    assert.equal(d.getMonth(), 11);
    assert.equal(d.getDate(), 24);
    assert.equal(d.getHours(), 0);

    // 溢出日期与非法格式应返回 null
    assert.equal(parseLocalDate('2026-02-30'), null);
    assert.equal(parseLocalDate('2026-13-01'), null);
    assert.equal(parseLocalDate('2026-1-1'), null);
    assert.equal(parseLocalDate('invalid'), null);
    assert.equal(parseLocalDate(null), null);
});

test('本地日期格式化函数', () => {
    const d = new Date(2026, 0, 5, 0, 30, 0); // 2026-01-05 00:30 本地时间
    assert.equal(formatLocalDate(d), '2026-01-05');
    assert.equal(formatLocalYearMonth(d), '2026-01');
    assert.equal(getLocalDateCompact(d), '20260105');
});

test('getISOWeekInfo 正确处理跨年周数与 ISO 年份', () => {
    // 2025-12-29 (周一) 所属 ISO 周为 2026 年第 1 周
    assert.deepEqual(getISOWeekInfo(parseLocalDate('2025-12-29')), { year: 2026, week: 1 });
    // 2026-01-01 (周四) 所属 ISO 周为 2026 年第 1 周
    assert.deepEqual(getISOWeekInfo(parseLocalDate('2026-01-01')), { year: 2026, week: 1 });
    // 2024-12-30 (周一) 所属 ISO 周为 2025 年第 1 周
    assert.deepEqual(getISOWeekInfo(parseLocalDate('2024-12-30')), { year: 2025, week: 1 });
    // 2020-12-31 (周四) 所属 ISO 周为 2020 年第 53 周
    assert.deepEqual(getISOWeekInfo(parseLocalDate('2020-12-31')), { year: 2020, week: 53 });
});

test('renderIconHtml 区分本地品牌 SVG 图片与 Ionicons 并转义属性', () => {
    assert.equal(
        renderIconHtml('picture/icons/cmb.svg'),
        '<img class="asset-brand-icon" src="picture/icons/cmb.svg" alt="" draggable="false">'
    );
    assert.equal(
        renderIconHtml('picture/icons/icbc.svg', 'card-outline', 'mini'),
        '<img class="asset-brand-icon mini" src="picture/icons/icbc.svg" alt="" draggable="false">'
    );
    assert.equal(
        renderIconHtml('wallet-outline'),
        '<ion-icon name="wallet-outline"></ion-icon>'
    );
    assert.equal(
        renderIconHtml('', 'card-outline'),
        '<ion-icon name="card-outline"></ion-icon>'
    );
    assert.equal(
        renderIconHtml('bad"name'),
        '<ion-icon name="bad&quot;name"></ion-icon>'
    );
});
