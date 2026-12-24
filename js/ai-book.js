/**
 * AI 自动记账与账户匹配模块（路线 1/2/3 前端共用）
 */

const BANK_ALIAS_GROUPS = [
    ['招商银行', '招行', 'cmb'],
    ['工商银行', '工行', 'icbc'],
    ['建设银行', '建行', 'ccb'],
    ['农业银行', '农行', 'abc'],
    ['中国银行', '中行', 'boc'],
    ['交通银行', '交行', 'bocom'],
    ['邮政储蓄银行', '邮政储蓄', '邮储银行', '邮储', 'psbc'],
    ['浦发银行', '浦发', 'spdb'],
    ['兴业银行', '兴业', 'cib'],
    ['民生银行', '民生', 'cmbc'],
    ['中信银行', '中信', 'citic'],
    ['光大银行', '光大', 'ceb'],
    ['华夏银行', '华夏', 'hxb'],
    ['平安银行', '平安', 'pab'],
    ['广发银行', '广发', 'cgb'],
    ['微信零钱', '微信支付', '零钱通', '微信', '零钱'],
    ['支付宝余额', '支付宝', '余额宝'],
    ['花呗', '蚂蚁花呗'],
    ['借呗', '蚂蚁借呗'],
    ['京东白条', '白条'],
    ['美团月付'],
    ['抖音月付'],
    ['云闪付', '银联'],
    ['数字人民币', 'e-cny']
];

function cleanPaymentText(raw) {
    return String(raw || '')
        .toLowerCase()
        .replace(/[（(][^）)]*[）)]/g, '')
        .replace(/快捷支付|自动扣款|免密支付|先用后付|扣款|支付成功/g, '')
        .replace(/\s+/g, '')
        .trim();
}

function detectCardKind(text) {
    if (/信用卡|贷记卡|白条|花呗|借呗|月付/.test(text)) return 'credit';
    if (/储蓄卡|借记卡/.test(text)) return 'debit';
    return 'unknown';
}

function findAliasGroup(text) {
    for (let i = 0; i < BANK_ALIAS_GROUPS.length; i++) {
        const group = BANK_ALIAS_GROUPS[i];
        if (group.some(alias => text.includes(alias.toLowerCase()))) {
            return i;
        }
    }
    return -1;
}

/**
 * 根据识别出的支付方式文本自动匹配用户的贝才资产账户
 * @param {string} paymentMethod - 如 "招商银行信用卡(8848)" / "微信零钱" / "花呗"
 * @param {Array<Object>} accounts - 用户当前账户列表
 * @returns {Object|null} 匹配到的账户对象或 null
 */
export function matchAccountByPaymentMethod(paymentMethod, accounts) {
    if (!paymentMethod || !Array.isArray(accounts) || accounts.length === 0) {
        return null;
    }
    const rawLower = String(paymentMethod).toLowerCase().trim();
    const cleaned = cleanPaymentText(paymentMethod);
    if (!cleaned) return null;

    // 1. 精确名称匹配（原始 / 清洗后）
    for (const acc of accounts) {
        const accName = String(acc.name || '').toLowerCase().trim();
        const accClean = cleanPaymentText(acc.name);
        if (accName === rawLower || (accClean && accClean === cleaned)) {
            return acc;
        }
    }

    const pmKind = detectCardKind(rawLower);
    const pmGroup = findAliasGroup(cleaned);

    // 2. 银行/品牌别名组 + 借记/信用卡消歧评分
    let bestAcc = null;
    let bestScore = 0;
    for (const acc of accounts) {
        const accLower = String(acc.name || '').toLowerCase();
        const accClean = cleanPaymentText(acc.name);
        if (!accClean) continue;

        let score = 0;
        const accGroup = findAliasGroup(accClean);
        const accIsCredit = acc.type === 'credit' || /信用卡|贷记卡|花呗|借呗|白条|月付/.test(accLower);

        if (pmGroup !== -1 && pmGroup === accGroup) {
            score += 60;
        } else if (accClean.includes(cleaned) || cleaned.includes(accClean)) {
            score += 50;
        } else {
            // 特殊：零钱 / 余额宝 等短词与长名交叉匹配
            if (cleaned === '零钱' && accClean.includes('微信')) score += 45;
            if (cleaned === '余额' && accClean.includes('支付宝')) score += 45;
        }

        if (score === 0) continue;

        // 卡种消歧：避免“招商银行信用卡”误匹配到“招商银行”储蓄卡
        if (pmKind === 'credit') {
            if (accIsCredit) score += 25;
            else score -= 15;
        } else if (pmKind === 'debit') {
            if (!accIsCredit) score += 20;
            else score -= 15;
        }

        // 若包含相同的 4 位卡尾号则大幅加分
        const tailMatch = rawLower.match(/\d{4}/);
        if (tailMatch && accLower.includes(tailMatch[0])) {
            score += 40;
        }

        if (score > bestScore) {
            bestScore = score;
            bestAcc = acc;
        }
    }

    return bestScore >= 40 ? bestAcc : null;
}
