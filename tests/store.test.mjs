import test from 'node:test';
import assert from 'node:assert/strict';

// 模拟浏览器 localStorage（无 IndexedDB，走 store.js 回退模式验证核心业务一致性）
const memoryStorage = new Map();
globalThis.window = {};
globalThis.localStorage = {
    get length() { return memoryStorage.size; },
    key(i) { return Array.from(memoryStorage.keys())[i] ?? null; },
    getItem(k) { return memoryStorage.has(k) ? memoryStorage.get(k) : null; },
    setItem(k, v) { memoryStorage.set(String(k), String(v)); },
    removeItem(k) { memoryStorage.delete(k); },
    clear() { memoryStorage.clear(); }
};

const store = await import('../js/store.js');

async function resetStore() {
    memoryStorage.clear();
    await store.initStore();
    store.migrateLedgerData();
}

test('getDayOfWeek 使用本地日期解析不因时区偏移', async () => {
    await resetStore();
    assert.equal(store.getDayOfWeek('2026-12-24'), '星期四');
    assert.equal(store.getDayOfWeek('2026-02-30'), '未知');
    assert.equal(store.getDayOfWeek('invalid'), '未知');
});

test('merge 导入对重复交易多集去重，同时保留同日同金额多笔真实记录', async () => {
    await resetStore();
    store.saveTransaction({ id: 1, bookId: 'book_default', type: 'expense', title: '餐饮', icon: 'restaurant-outline', amount: '20.00', date: '2026-12-20', note: '午饭' });
    store.saveTransaction({ id: 2, bookId: 'book_default', type: 'expense', title: '餐饮', icon: 'restaurant-outline', amount: '20.00', date: '2026-12-20', note: '午饭' });

    const backup = {
        transactions: [
            { id: 101, bookId: 'book_default', type: 'expense', title: '餐饮', icon: 'restaurant-outline', amount: '20.00', date: '2026-12-20', note: '午饭' },
            { id: 102, bookId: 'book_default', type: 'expense', title: '餐饮', icon: 'restaurant-outline', amount: '20.00', date: '2026-12-20', note: '午饭' },
            { id: 103, bookId: 'book_default', type: 'expense', title: '交通', icon: 'bus-outline', amount: '5.00', date: '2026-12-21', note: '地铁' }
        ],
        accounts: [],
        ledgers: [{ id: 'book_default', name: '默认账本', icon: 'book-outline', isDefault: true }],
        customCategories: { expense: [{ id: 'custom_1', name: '咖啡', icon: 'cafe-outline' }], income: [] }
    };

    const res1 = await store.importAllData(backup, 'merge');
    assert.equal(res1.addedTransactions, 1);
    assert.equal(res1.skippedDuplicates, 2);
    assert.equal(store.loadAllTransactions('book_default').length, 3);
    assert.equal(store.getCustomCategories().expense.length, 1);

    // 再次合并导入同一份备份：应全部跳过，不翻倍，自定义分类也不重复
    const res2 = await store.importAllData(backup, 'merge');
    assert.equal(res2.addedTransactions, 0);
    assert.equal(res2.skippedDuplicates, 3);
    assert.equal(store.loadAllTransactions('book_default').length, 3);
    assert.equal(store.getCustomCategories().expense.length, 1);
});

test('overwrite 导入空交易数组时正确清空目标账本交易而不影响其他账本', async () => {
    await resetStore();
    store.saveLedger({ id: 'book_b', name: '旅行账本', icon: 'airplane-outline', isDefault: false });
    store.saveTransaction({ id: 10, bookId: 'book_default', type: 'expense', title: '餐饮', icon: 'restaurant-outline', amount: '10.00', date: '2026-12-01', note: '' });
    store.saveTransaction({ id: 11, bookId: 'book_b', type: 'expense', title: '交通', icon: 'bus-outline', amount: '50.00', date: '2026-12-01', note: '' });

    await store.importAllData({
        transactions: [],
        overwriteBookIds: ['book_default'],
        customCategories: { expense: [{ id: 'custom_2', name: '奶茶', icon: 'cafe-outline' }], income: [] }
    }, 'overwrite');

    assert.equal(store.loadAllTransactions('book_default').length, 0);
    assert.equal(store.loadAllTransactions('book_b').length, 1);
    assert.deepEqual(store.getCustomCategories().expense.map(c => c.name), ['奶茶']);
});

test('deleteAccount 清理孤儿余额调整记录，deleteTransactionsByBookId 保留资产调整记录', async () => {
    await resetStore();
    store.saveAccount({ id: 'acc_1', name: '招行', type: 'bank', balance: 100, currency: 'CNY', icon: 'card-outline' });
    store.saveTransaction({ id: 20, bookId: 'book_default', type: 'expense', title: '餐饮', icon: 'restaurant-outline', amount: '15.00', date: '2026-12-02', note: '' });
    store.saveTransaction({ id: 21, bookId: 'book_default', type: 'income', title: '余额调整', icon: 'swap-vertical-outline', amount: '100.00', date: '2026-12-02', accountId: 'acc_1', isAdjustment: true });

    // 删除账本交易应跳过余额调整记录
    store.deleteTransactionsByBookId('book_default');
    assert.equal(store.loadAllTransactions('book_default', false).length, 0);
    assert.equal(store.loadAllTransactions(null, true).filter(t => t.isAdjustment).length, 1);

    // 删除账户应同步清理关联调整记录
    store.deleteAccount('acc_1');
    assert.equal(store.loadAllTransactions(null, true).filter(t => t.isAdjustment).length, 0);
});

test('checkStorageHealth 不包含全量序列化且统计正确', async () => {
    await resetStore();
    store.saveTransaction({ id: 30, bookId: 'book_default', type: 'expense', title: '日用', icon: 'cube-outline', amount: '9.90', date: '2026-12-03', note: '' });
    const health = store.checkStorageHealth();
    assert.equal(health.txCount, 1);
    assert.equal(health.ledCount, 1);
    assert.equal(health.warning, null);
    assert.equal('estimatedBytes' in health, false);
});

test('支出/收入关联资产账户自动联动余额（新增、编辑改金额/改账户、负债、删除回滚）', async () => {
    await resetStore();
    store.saveAccount({ id: 'acc_cmb', name: '招商银行', type: 'bank', balance: 1000, currency: 'CNY', icon: 'picture/icons/cmb.svg' });
    store.saveAccount({ id: 'acc_alipay', name: '支付宝', type: 'virtual', balance: 500, currency: 'CNY', icon: 'picture/icons/alipay.svg' });
    store.saveAccount({ id: 'acc_credit', name: '信用卡', type: 'credit', balance: -200, currency: 'CNY', icon: 'card-outline' });

    // 1. 新增支出扣减
    await store.saveTransaction({ id: 100, bookId: 'book_default', type: 'expense', title: '餐饮', icon: 'restaurant-outline', amount: '120.50', date: '2026-12-24', accountId: 'acc_cmb' });
    assert.equal(store.getAccountById('acc_cmb').balance, 879.5);

    // 2. 编辑修改金额（自动回滚旧120.50再扣150.00）
    await store.saveTransaction({ id: 100, bookId: 'book_default', type: 'expense', title: '餐饮', icon: 'restaurant-outline', amount: '150.00', date: '2026-12-24', accountId: 'acc_cmb' });
    assert.equal(store.getAccountById('acc_cmb').balance, 850);

    // 3. 编辑切换账户（招行回滚+150，支付宝扣减-150）
    await store.saveTransaction({ id: 100, bookId: 'book_default', type: 'expense', title: '餐饮', icon: 'restaurant-outline', amount: '150.00', date: '2026-12-24', accountId: 'acc_alipay' });
    assert.equal(store.getAccountById('acc_cmb').balance, 1000);
    assert.equal(store.getAccountById('acc_alipay').balance, 350);

    // 4. 收入增加余额
    await store.saveTransaction({ id: 101, bookId: 'book_default', type: 'income', title: '工资', icon: 'wallet-outline', amount: '3000.00', date: '2026-12-24', accountId: 'acc_cmb' });
    assert.equal(store.getAccountById('acc_cmb').balance, 4000);

    // 5. 负债账户支出（-200 - 80 = -280）
    await store.saveTransaction({ id: 102, bookId: 'book_default', type: 'expense', title: '购物', icon: 'cart-outline', amount: '80.00', date: '2026-12-24', accountId: 'acc_credit' });
    assert.equal(store.getAccountById('acc_credit').balance, -280);

    // 6. 删除交易自动回滚余额
    await store.deleteTransaction(100);
    assert.equal(store.getAccountById('acc_alipay').balance, 500);
    await store.deleteTransaction(102);
    assert.equal(store.getAccountById('acc_credit').balance, -200);
});

test('转账功能联动双账户余额、支持跨币种/还信用卡/编辑与删除回滚，且不计入月收支', async () => {
    await resetStore();
    store.saveAccount({ id: 'acc_cmb', name: '招商银行', type: 'bank', balance: 2000, currency: 'CNY', icon: 'picture/icons/cmb.svg' });
    store.saveAccount({ id: 'acc_alipay', name: '支付宝', type: 'virtual', balance: 500, currency: 'CNY', icon: 'picture/icons/alipay.svg' });
    store.saveAccount({ id: 'acc_usd', name: '港美股', type: 'foreign_exchange', balance: 100, currency: 'USD', icon: 'globe-outline' });
    store.saveAccount({ id: 'acc_cc', name: '信用卡', type: 'credit', balance: -600, currency: 'CNY', icon: 'card-outline' });

    // 普通支出 100
    await store.saveTransaction({ id: 200, bookId: 'book_default', type: 'expense', title: '餐饮', icon: 'restaurant-outline', amount: '100.00', date: '2026-12-24', accountId: 'acc_cmb' });
    // 同币种转账 300: 招行 -> 支付宝
    await store.saveTransaction({
        id: 201, bookId: 'book_default', type: 'transfer', title: '转账', icon: 'swap-horizontal-outline',
        amount: '300.00', toAmount: '300.00', fromAccountId: 'acc_cmb', toAccountId: 'acc_alipay', date: '2026-12-24'
    });
    assert.equal(store.getAccountById('acc_cmb').balance, 1600);
    assert.equal(store.getAccountById('acc_alipay').balance, 800);

    // 跨币种转账 720 CNY -> 100 USD
    await store.saveTransaction({
        id: 202, bookId: 'book_default', type: 'transfer', title: '转账', icon: 'swap-horizontal-outline',
        amount: '720.00', toAmount: '100.00', fromAccountId: 'acc_cmb', toAccountId: 'acc_usd', date: '2026-12-24'
    });
    assert.equal(store.getAccountById('acc_cmb').balance, 880);
    assert.equal(store.getAccountById('acc_usd').balance, 200);

    // 还信用卡 200: 支付宝 -> 信用卡（-600 + 200 = -400）
    await store.saveTransaction({
        id: 203, bookId: 'book_default', type: 'transfer', title: '转账', icon: 'swap-horizontal-outline',
        amount: '200.00', toAmount: '200.00', fromAccountId: 'acc_alipay', toAccountId: 'acc_cc', date: '2026-12-24'
    });
    assert.equal(store.getAccountById('acc_alipay').balance, 600);
    assert.equal(store.getAccountById('acc_cc').balance, -400);

    // 验证月度汇总中转账不计入收入或支出
    const summary = store.loadTransactions('2026-12', null, 'book_default');
    assert.equal(summary.monthIncome, 0);
    assert.equal(summary.monthExpense, 100);

    // 验证按账户过滤能同时查到转出和转入
    const alipayLogs = store.loadTransactions('2026-12', 'acc_alipay', 'book_default');
    assert.equal(alipayLogs.groupedData[0].transactions.length, 2);

    // 删除跨币种转账应双边精确回滚
    await store.deleteTransaction(202);
    assert.equal(store.getAccountById('acc_cmb').balance, 1600);
    assert.equal(store.getAccountById('acc_usd').balance, 100);
});

test('单账本覆盖导入时若未传入 ledgers 则不产生空幽灵账本', async () => {
    await resetStore();
    await store.importAllData({
        transactions: [
            { id: 300, bookId: 'book_default', type: 'expense', title: '餐饮', icon: 'restaurant-outline', amount: '25.00', date: '2026-12-24' }
        ],
        ledgers: undefined,
        overwriteBookIds: ['book_default']
    }, 'overwrite');
    assert.equal(store.loadLedgers().length, 1);
    assert.equal(store.loadLedgers()[0].id, 'book_default');
    assert.equal(store.loadAllTransactions('book_default').length, 1);
});
