import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createKeypadController, evaluateExpression } from '../js/keypad.js';

test('keypad.js 不再使用 eval 或 new Function', () => {
    const source = fs.readFileSync(new URL('../js/keypad.js', import.meta.url), 'utf8');
    // 排除注释后检查代码体
    const codeOnly = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    assert.equal(/\bnew\s+Function\b/.test(codeOnly), false);
    assert.equal(/\beval\s*\(/.test(codeOnly), false);
});

test('evaluateExpression 支持优先级、小数与一元负号', () => {
    assert.equal(evaluateExpression('10+2*3'), 16);
    assert.equal(evaluateExpression('10-3*2+1.5'), 5.5);
    assert.equal(evaluateExpression('-5+8'), 3);
    assert.equal(evaluateExpression('-5-10'), -15);
    assert.equal(evaluateExpression('10+'), 10);
    assert.equal(evaluateExpression('10.+5'), 15);
    assert.equal(evaluateExpression('0.1+0.2').toFixed(2), '0.30');
    assert.equal(evaluateExpression('alert(1)'), 0);
});

test('createKeypadController 基本输入、两位小数限制与乘号转换', () => {
    const kp = createKeypadController();
    kp.handleNumKey('1');
    kp.handleNumKey('2');
    kp.handleNumKey('.');
    kp.handleNumKey('3');
    kp.handleNumKey('4');
    kp.handleNumKey('5'); // 超出两位小数被忽略
    assert.equal(kp.getCurrentAmount(), '12.34');

    kp.handleOperator('×');
    assert.equal(kp.getCurrentAmount(), '12.34*');
    assert.equal(kp.getDisplayAmount(), '12.34×');
    assert.equal(kp.hasOperator(), true);

    kp.handleNumKey('2');
    kp.evaluateMath();
    assert.equal(kp.getCurrentAmount(), '24.68');
    assert.equal(kp.hasOperator(), false);
});

test('运算符后直接输入小数点自动补零', () => {
    const kp = createKeypadController();
    kp.handleNumKey('1');
    kp.handleNumKey('0');
    kp.handleOperator('+');
    kp.handleNumKey('.');
    kp.handleNumKey('5');
    assert.equal(kp.getCurrentAmount(), '10+0.5');
    kp.evaluateMath();
    assert.equal(kp.getCurrentAmount(), '10.5');
});

test('负数结果继续输入运算符和数字不出错', () => {
    const kp = createKeypadController();
    kp.handleNumKey('5');
    kp.handleOperator('-');
    kp.handleNumKey('1');
    kp.handleNumKey('0');
    kp.evaluateMath();
    assert.equal(kp.getCurrentAmount(), '-5');
    assert.equal(kp.hasOperator(), false);

    kp.handleOperator('+');
    assert.equal(kp.getCurrentAmount(), '-5+');
    kp.handleNumKey('8');
    kp.evaluateMath();
    assert.equal(kp.getCurrentAmount(), '3');

    // 负数再接退格清理孤立负号
    kp.setAmount('-5');
    kp.handleDelete();
    assert.equal(kp.getCurrentAmount(), '0');
});

test('多运算符表达式保留完整算式并按乘优先于加减结算', () => {
    const kp = createKeypadController();
    kp.handleNumKey('1');
    kp.handleNumKey('0');
    kp.handleOperator('+');
    kp.handleNumKey('2');
    kp.handleOperator('×');
    kp.handleNumKey('3');
    assert.equal(kp.getCurrentAmount(), '10+2*3');
    assert.equal(kp.getDisplayAmount(), '10+2×3');
    kp.evaluateMath();
    assert.equal(kp.getCurrentAmount(), '16');
});

test('替换连续运算符与清空操作', () => {
    const kp = createKeypadController();
    kp.handleNumKey('8');
    kp.handleOperator('+');
    kp.handleOperator('-');
    assert.equal(kp.getCurrentAmount(), '8-');
    kp.handleNumKey('8');
    kp.evaluateMath();
    assert.equal(kp.getCurrentAmount(), '0');
    kp.handleNumKey('9');
    kp.handleClear();
    assert.equal(kp.getCurrentAmount(), '0');
});
