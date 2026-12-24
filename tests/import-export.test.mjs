import test from 'node:test';
import assert from 'node:assert/strict';

const memoryStorage = new Map();
globalThis.window = {};
globalThis.document = {
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({ getContext: () => null, addEventListener: () => {} }),
    body: { appendChild: () => {}, removeChild: () => {} }
};
globalThis.localStorage = {
    get length() { return memoryStorage.size; },
    key(i) { return Array.from(memoryStorage.keys())[i] ?? null; },
    getItem(k) { return memoryStorage.has(k) ? memoryStorage.get(k) : null; },
    setItem(k, v) { memoryStorage.set(String(k), String(v)); },
    removeItem(k) { memoryStorage.delete(k); },
    clear() { memoryStorage.clear(); }
};

const store = await import('../js/store.js');
const mine = await import('../js/mine.js');

async function resetStore() {
    memoryStorage.clear();
    await store.initStore();
    store.migrateLedgerData();
}

test('跨币种转账经 buildExportRows -> parseTabularRows 往返无损且合并去重不翻倍', async () => {
    await resetStore();
    store.saveAccount({ id: 'acc_cmb', name: '招商银行', type: 'bank', balance: 1000, currency: 'CNY', icon: 'picture/icons/cmb.svg' });
    store.saveAccount({ id: 'acc_usd', name: '港美股', type: 'foreign_exchange', balance: 100, currency: 'USD', icon: 'globe-outline' });
    await store.saveTransaction({
        id: 1, bookId: 'book_default', type: 'transfer', title: '转账', icon: 'swap-horizontal-outline',
        amount: '720.00', toAmount: '100.00',
        fromAccountId: 'acc_cmb', toAccountId: 'acc_usd',
        fromAccountName: '招商银行', toAccountName: '港美股',
        fromCurrency: 'CNY', toCurrency: 'USD',
        date: '2026-12-24', note: '换汇'
    }, { syncBalance: false });
    await store.saveTransaction({
        id: 2, bookId: 'book_default', type: 'expense', title: '餐饮', icon: 'restaurant-outline',
        amount: '35.00', accountId: 'acc_cmb', accountName: '招商银行',
        date: '2026-12-24', note: '午饭'
    }, { syncBalance: false });

    const exportRows = mine.buildExportRows('book_default', false);
    assert.equal(exportRows.length, 2);
    const transferRow = exportRows.find(r => r['类型'] === '转账');
    assert.equal(transferRow['金额'], 720);
    assert.equal(transferRow['转入金额'], 100);
    assert.equal(transferRow['账户'], '招商银行 -> 港美股');

    // 解析回导入对象
    const parsed = mine.parseTabularRows(exportRows);
    assert.equal(parsed.count, 2);
    const parsedTransfer = parsed.transactions.find(t => t.type === 'transfer');
    assert.equal(parsedTransfer.amount, '720.00');
    assert.equal(parsedTransfer.toAmount, '100.00');
    assert.equal(parsedTransfer.fromCurrency, 'CNY');
    assert.equal(parsedTransfer.toCurrency, 'USD');

    const parsedExpense = parsed.transactions.find(t => t.type === 'expense');
    assert.equal(parsedExpense.accountName, '招商银行');
    assert.equal(parsedExpense.accountId, 'acc_cmb');

    // 合并导入自身：应全部识别为重复并跳过
    const mergeRes = await store.importAllData({ transactions: parsed.transactions }, 'merge');
    assert.equal(mergeRes.addedTransactions, 0);
    assert.equal(mergeRes.skippedDuplicates, 2);
});

test('余额调整记录跨账本合并导入去重不翻倍', async () => {
    await resetStore();
    store.saveAccount({ id: 'acc_cmb', name: '招商银行', type: 'bank', balance: 500, currency: 'CNY', icon: 'picture/icons/cmb.svg' });
    store.saveLedger({ id: 'book_b', name: '旅行', icon: 'airplane-outline', isDefault: false });
    await store.saveTransaction({
        id: 10, bookId: 'book_default', type: 'income', title: '余额调整', icon: 'swap-vertical-outline',
        amount: '500.00', date: '2026-12-20', note: '由 0.00 变更为 500.00',
        accountId: 'acc_cmb', isAdjustment: true
    }, { syncBalance: false });

    // 切换活跃账本后解析 Excel 余额调整表（bookId 会是 book_b）
    store.setActiveBookId('book_b');
    const adjParsed = mine.parseAdjustmentSheetRows([
        { '日期': '2026-12-20', '类型': '调增', '标题': '余额调整', '金额': 500, '账户': '招商银行', '备注': '由 0.00 变更为 500.00' }
    ], { '招商银行': 'acc_cmb' });

    const mergeRes = await store.importAllData({ transactions: adjParsed }, 'merge');
    assert.equal(mergeRes.addedTransactions, 0);
    assert.equal(mergeRes.skippedDuplicates, 1);
});

test('parseAssetSheetRows 自动识别品牌图标并将手工正数负债转负', () => {
    const { accounts, nameCurrencyMap } = mine.parseAssetSheetRows([
        { '资产名称': '招行信用卡', '资产类型': '负债', '当前余额': '500', '币种': 'CNY' },
        { '资产名称': '美团月付', '资产类型': '负债', '当前余额': -200, '币种': 'CNY' },
        { '资产名称': '港美股', '资产类型': '跨境资产', '当前余额': '100', '币种': 'USD' }
    ]);
    assert.equal(accounts.length, 3);
    assert.equal(accounts[0].balance, -500);
    assert.equal(accounts[0].icon, 'picture/icons/cmb.svg');
    assert.equal(accounts[1].balance, -200);
    assert.equal(accounts[1].icon, 'picture/icons/meituan.svg');
    assert.equal(nameCurrencyMap['港美股'], 'USD');
});

test('importAllData 正确导入与合并 userProfile 且不破坏非默认本地资料', async () => {
    await resetStore();
    await store.importAllData({
        userProfile: { avatar: '🚀', name: '云端用户', slogan: '记账快乐' }
    }, 'merge');
    assert.equal(store.getUserProfile().name, '云端用户');

    // 本地已非默认资料时 merge 不覆盖
    await store.importAllData({
        userProfile: { avatar: '🐱', name: '另一个用户', slogan: 'xxx' }
    }, 'merge');
    assert.equal(store.getUserProfile().name, '云端用户');

    // overwrite 模式强制替换
    await store.importAllData({
        userProfile: { avatar: '🐱', name: '覆盖用户', slogan: '新签名' }
    }, 'overwrite');
    assert.equal(store.getUserProfile().name, '覆盖用户');
});

test('parseCsvLine 正确处理带引号、转义引号与 0 值字段', () => {
    assert.deepEqual(
        mine.parseCsvLine('2026-12-24,支出,餐饮,0,"备注,""含逗号""",招商银行'),
        ['2026-12-24', '支出', '餐饮', '0', '备注,"含逗号"', '招商银行']
    );
});
