import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = {};
globalThis.localStorage = {
    get length() { return 0; },
    key() { return null; },
    getItem() { return null; },
    setItem() {},
    removeItem() {},
    clear() {}
};

const { buildPieData } = await import('../js/charts.js');

test('buildPieData 按数值降序汇总并过滤收支类型', () => {
    const txs = [
        { type: 'expense', title: '餐饮', amount: '20.50' },
        { type: 'expense', title: '交通', amount: '100.00' },
        { type: 'expense', title: '餐饮', amount: '10.00' },
        { type: 'expense', title: '购物', amount: '9.99' },
        { type: 'income', title: '工资', amount: '5000.00' }
    ];

    const expenseData = buildPieData(txs, 'expense');
    assert.deepEqual(expenseData, [
        { name: '交通', value: '100.00' },
        { name: '餐饮', value: '30.50' },
        { name: '购物', value: '9.99' }
    ]);

    const incomeData = buildPieData(txs, 'income');
    assert.deepEqual(incomeData, [
        { name: '工资', value: '5000.00' }
    ]);
});

test('buildPieData 空列表与零金额返回规范结构', () => {
    assert.deepEqual(buildPieData([], 'expense'), []);
    const zeroData = buildPieData([{ type: 'expense', title: '其他', amount: '0' }], 'expense');
    assert.equal(parseFloat(zeroData[0].value), 0);
});

test('buildPieData 忽略转账记录', () => {
    const txs = [
        { type: 'expense', title: '餐饮', amount: '50.00' },
        { type: 'transfer', title: '转账', amount: '1000.00' },
        { type: 'income', title: '工资', amount: '5000.00' }
    ];
    assert.deepEqual(buildPieData(txs, 'expense'), [{ name: '餐饮', value: '50.00' }]);
    assert.deepEqual(buildPieData(txs, 'income'), [{ name: '工资', value: '5000.00' }]);
});
