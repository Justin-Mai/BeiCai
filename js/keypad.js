/**
 * 数字键盘逻辑
 * 封装金额输入的状态管理和数学运算，不直接操作 DOM
 *
 * 【重要】内部 currentAmount 只使用 ASCII 字符：+  -  *
 *        显示时由 getDisplayAmount() 将 * 转回 ×
 */

/**
 * 判断字符串是否包含二元运算符（忽略索引 0 处的一元负号）
 * @param {string} expr
 * @returns {boolean}
 */
function hasBinaryOperator(expr) {
    return expr.length > 1 && /[+\-*]/.test(expr.slice(1));
}

/**
 * 查找最后一个二元运算符的索引（忽略索引 0 处的一元负号）
 * @param {string} expr
 * @returns {number} 未找到返回 -1
 */
function findLastBinaryOperatorIndex(expr) {
    for (let i = expr.length - 1; i >= 1; i--) {
        const ch = expr[i];
        if (ch === '+' || ch === '-' || ch === '*') {
            return i;
        }
    }
    return -1;
}

/**
 * 安全计算仅含数字、小数点、一元负号以及 + - * 的算术表达式
 * 不使用 eval / new Function，遵循 * 优先于 + - 的运算顺序
 * @param {string} expr
 * @returns {number}
 */
export function evaluateExpression(expr) {
    if (!expr || typeof expr !== 'string') return 0;

    // 清理末尾悬空运算符和孤立小数点
    let cleaned = expr.replace(/\s+/g, '');
    cleaned = cleaned.replace(/[+\-*]+$/, '');
    cleaned = cleaned.replace(/\.([+\-*])/g, '$1');
    if (cleaned.endsWith('.')) {
        cleaned = cleaned.slice(0, -1);
    }
    if (!cleaned || cleaned === '-') return 0;

    // 词法解析：支持首字符一元负号
    const tokens = [];
    let i = 0;
    while (i < cleaned.length) {
        const ch = cleaned[i];
        const isUnaryMinus = ch === '-' && (i === 0 || (typeof tokens[tokens.length - 1] === 'string'));
        if (isUnaryMinus || (ch >= '0' && ch <= '9') || ch === '.') {
            let numStr = ch;
            i++;
            while (i < cleaned.length && ((cleaned[i] >= '0' && cleaned[i] <= '9') || cleaned[i] === '.')) {
                numStr += cleaned[i];
                i++;
            }
            const num = parseFloat(numStr);
            if (!Number.isFinite(num)) return 0;
            tokens.push(num);
        } else if (ch === '+' || ch === '-' || ch === '*') {
            tokens.push(ch);
            i++;
        } else {
            return 0;
        }
    }

    if (tokens.length === 0 || typeof tokens[0] !== 'number') return 0;

    // 第一遍：计算所有乘法 *
    const reduced = [tokens[0]];
    for (let j = 1; j < tokens.length; j += 2) {
        const op = tokens[j];
        const rhs = tokens[j + 1];
        if (typeof rhs !== 'number') break;
        if (op === '*') {
            reduced[reduced.length - 1] = reduced[reduced.length - 1] * rhs;
        } else {
            reduced.push(op, rhs);
        }
    }

    // 第二遍：从左到右计算 + 与 -
    let total = reduced[0];
    for (let j = 1; j < reduced.length; j += 2) {
        const op = reduced[j];
        const rhs = reduced[j + 1];
        if (typeof rhs !== 'number') break;
        if (op === '+') total += rhs;
        else if (op === '-') total -= rhs;
    }

    return Number.isFinite(total) ? total : 0;
}

export function createKeypadController() {
    let currentAmount = "0";

    return {
        /** 获取原始金额字符串（内部用，含 * ） */
        getCurrentAmount() {
            return currentAmount;
        },

        /** 获取用于界面展示的金额字符串（* → ×） */
        getDisplayAmount() {
            return currentAmount.replace(/\*/g, '×');
        },

        /** 设置金额（用于编辑模式） */
        setAmount(val) {
            currentAmount = val == null || val === '' ? "0" : String(val);
        },

        /** 重置为 0 */
        reset() {
            currentAmount = "0";
        },

        /**
         * 处理数字键（0-9 和 .）
         */
        handleNumKey(val) {
            if (currentAmount === "NaN" || currentAmount === "Infinity" || currentAmount === "-Infinity") {
                currentAmount = "0";
            }

            // 取当前正在输入的数字段（正确忽略首字符负号）
            const lastOpIdx = findLastBinaryOperatorIndex(currentAmount);
            const currentPart = lastOpIdx === -1 ? currentAmount : currentAmount.slice(lastOpIdx + 1);

            if (val === '.') {
                if (currentPart === '' || currentPart === '-') {
                    currentAmount += '0.';
                } else if (!currentPart.includes('.')) {
                    currentAmount += '.';
                }
            } else {
                if (currentAmount === "0") {
                    currentAmount = val;
                } else if (currentPart === "0") {
                    currentAmount = currentAmount.slice(0, -1) + val;
                } else {
                    const digitPart = currentPart.startsWith('-') ? currentPart.slice(1) : currentPart;
                    if (digitPart.length < 10) {
                        if (digitPart.includes('.')) {
                            const decimals = digitPart.split('.')[1];
                            if (decimals.length < 2) {
                                currentAmount += val;
                            }
                        } else {
                            currentAmount += val;
                        }
                    }
                }
            }
            return currentAmount;
        },

        /**
         * 处理运算符键（+ - × 等）
         * 入口处立刻将 × 转为 *，内部只存 ASCII
         */
        handleOperator(operator) {
            let op = operator;
            if (op === '×' || op === 'x' || op === 'X') {
                op = '*';
            }

            // 末尾已有二元运算符则替换
            const lastOpIdx = findLastBinaryOperatorIndex(currentAmount);
            if (lastOpIdx !== -1 && lastOpIdx === currentAmount.length - 1) {
                currentAmount = currentAmount.slice(0, -1);
            } else if (hasBinaryOperator(currentAmount)) {
                // 式子里已有二元运算符（如 10+5 或 -5+2），先结算
                this.evaluateMath();
            }

            // 若当前仅剩孤立负号，避免拼出 "-+"
            if (currentAmount === '-') {
                currentAmount = '0';
            }
            currentAmount += op;
            return currentAmount;
        },

        /** 删除最后一个字符 */
        handleDelete() {
            if (currentAmount.length > 1) {
                currentAmount = currentAmount.slice(0, -1);
                if (currentAmount === '-') currentAmount = "0";
            } else {
                currentAmount = "0";
            }
            return currentAmount;
        },

        /** 清空 */
        handleClear() {
            currentAmount = "0";
            return currentAmount;
        },

        /**
         * 安全计算数学表达式
         */
        evaluateMath() {
            const result = evaluateExpression(currentAmount);
            const rounded = Math.round(result * 100) / 100;
            // 消除 -0
            currentAmount = (Object.is(rounded, -0) ? 0 : rounded).toString();
            return currentAmount;
        },

        /**
         * 当前金额是否包含二元运算符（负数本身不算运算符）
         */
        hasOperator() {
            return hasBinaryOperator(currentAmount);
        }
    };
}
