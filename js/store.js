/**
 * 数据存储层
 * 底层使用 IndexedDB，通过内存缓存提供同步读取接口
 * 写入时同步更新内存缓存 + 异步持久化到 IndexedDB
 */

import { openDB, dbGet, dbPutKV, dbDeleteKV, dbGetAll, dbPut, dbDelete, dbBatchPut, dbClear, dbClearAndBatchPut, STORES, isIndexedDBAvailable } from './db.js';
import { parseLocalDate } from './utils.js';

// ==================== 常量 ====================

const STORAGE_KEY = 'beicai_transactions';
const ACCOUNTS_KEY = 'beicai_accounts';
const LEDGERS_KEY = 'beicai_ledgers';
const ACTIVE_BOOK_KEY = 'beicai_active_book';
const USER_PROFILE_KEY = 'beicai_user_profile';
const AI_ENABLED_KEY = 'beicai_ai_enabled';
const AI_BOOK_CONFIG_KEY = 'beicai_ai_book_config';
const FG_SERVICE_KEY = 'beicai_fg_service_disabled';
const INSTALL_DATE_KEY = 'beicai_install_date';
const CUSTOM_CATEGORIES_KEY = 'beicai_custom_categories';
const EXCHANGE_RATES_KEY = 'beicai_exchange_rates';
const MIGRATION_KEY = 'beicai_migration_to_idb_done';

const DEFAULT_PROFILE = { avatar: '😊', name: '极简达人', slogan: '简单记账，掌控生活' };
const DEFAULT_EXCHANGE_RATES = { 'CNY': 1, 'USD': 7.20, 'HKD': 0.92 };

// ==================== 内存缓存 ====================

let flatTransactions = [];
let accounts = [];
let ledgers = [];
let settingsCache = {}; // KV 存储的内存缓存
let initialized = false;
let useIndexedDB = false;
const pendingWrites = new Set();

// ==================== 异步持久化辅助 ====================

/**
 * 追踪在途 IndexedDB 写入 Promise，供退出前 flush 使用
 */
function trackWrite(promise) {
    pendingWrites.add(promise);
    promise.finally(() => pendingWrites.delete(promise));
    return promise;
}

/**
 * 等待所有在途持久化写入落盘
 * @returns {Promise<void>}
 */
export async function flushPendingWrites() {
    if (pendingWrites.size === 0) return;
    await Promise.allSettled([...pendingWrites]);
}

/**
 * localStorage 回退模式下将指定集合同步写入 localStorage
 */
function syncStoreToLocalStorage(storeName) {
    if (storeName === STORES.TRANSACTIONS) {
        safeSetItem(STORAGE_KEY, JSON.stringify(flatTransactions));
    } else if (storeName === STORES.ACCOUNTS) {
        safeSetItem(ACCOUNTS_KEY, JSON.stringify(accounts));
    } else if (storeName === STORES.LEDGERS) {
        safeSetItem(LEDGERS_KEY, JSON.stringify(ledgers));
    }
}

/**
 * 异步持久化到 IndexedDB（返回 Promise 供关键路径 await，未 await 时不阻塞调用方）
 * 回退模式下自动写入 localStorage
 */
function persistToDB(storeName, value) {
    if (!useIndexedDB) {
        syncStoreToLocalStorage(storeName);
        return Promise.resolve();
    }
    return trackWrite(
        dbPut(storeName, value).catch(e => {
            console.error(`[store] IndexedDB 写入失败 (${storeName}):`, e);
        })
    );
}

/**
 * 异步持久化 KV 数据
 */
function persistKV(key, value) {
    if (!useIndexedDB) {
        if (typeof value === 'string') {
            safeSetItem(key, value);
        } else if (typeof value === 'boolean') {
            safeSetItem(key, value ? 'true' : 'false');
        } else {
            safeSetItem(key, JSON.stringify(value));
        }
        return Promise.resolve();
    }
    return trackWrite(
        dbPutKV(key, value).catch(e => {
            console.error(`[store] IndexedDB KV 写入失败 (${key}):`, e);
        })
    );
}

/**
 * 异步删除 KV 数据
 */
function persistDeleteKV(key) {
    if (!useIndexedDB) {
        try { localStorage.removeItem(key); } catch (e) {}
        return Promise.resolve();
    }
    return trackWrite(
        dbDeleteKV(key).catch(e => {
            console.error(`[store] IndexedDB KV 删除失败 (${key}):`, e);
        })
    );
}

/**
 * 批量持久化整个 Object Store
 */
function persistAll(storeName, data) {
    if (!useIndexedDB) {
        syncStoreToLocalStorage(storeName);
        return Promise.resolve();
    }
    return trackWrite(
        dbClearAndBatchPut(storeName, data).catch(e => {
            console.error(`[store] IndexedDB 批量写入失败 (${storeName}):`, e);
        })
    );
}

// ==================== 初始化 ====================

/**
 * 初始化存储层：打开 IndexedDB，执行数据迁移，加载内存缓存
 * 必须在其他 store 函数调用之前完成
 * @returns {Promise<void>}
 */
export async function initStore() {
    // 检测 IndexedDB 可用性
    if (!isIndexedDBAvailable()) {
        console.warn('[store] IndexedDB 不可用，回退到 localStorage 模式');
        useIndexedDB = false;
        loadFromLocalStorage();
        initialized = true;
        return;
    }

    try {
        await openDB();
        useIndexedDB = true;
    } catch (e) {
        console.warn('[store] IndexedDB 打开失败，回退到 localStorage:', e);
        useIndexedDB = false;
        loadFromLocalStorage();
        initialized = true;
        return;
    }

    // 检查是否已完成迁移
    const migrated = await dbGet(MIGRATION_KEY);
    if (!migrated) {
        await migrateFromLocalStorage();
    }

    // 从 IndexedDB 加载数据到内存
    await loadFromIndexedDB();
    initialized = true;
}

/**
 * 从 localStorage 加载所有数据到内存缓存
 */
function loadFromLocalStorage() {
    flatTransactions = safeParseLocal(STORAGE_KEY) || [];
    accounts = safeParseLocal(ACCOUNTS_KEY) || [];
    ledgers = safeParseLocal(LEDGERS_KEY) || [];

    settingsCache = {
        [ACTIVE_BOOK_KEY]: localStorage.getItem(ACTIVE_BOOK_KEY) || 'book_default',
        [EXCHANGE_RATES_KEY]: safeParseLocal(EXCHANGE_RATES_KEY) || { ...DEFAULT_EXCHANGE_RATES },
        [USER_PROFILE_KEY]: safeParseLocal(USER_PROFILE_KEY) || { ...DEFAULT_PROFILE },
        [AI_ENABLED_KEY]: localStorage.getItem(AI_ENABLED_KEY) === 'true',
        [AI_BOOK_CONFIG_KEY]: safeParseLocal(AI_BOOK_CONFIG_KEY) || null,
        [FG_SERVICE_KEY]: localStorage.getItem(FG_SERVICE_KEY) === 'true',
        [INSTALL_DATE_KEY]: localStorage.getItem(INSTALL_DATE_KEY) || '',
        [CUSTOM_CATEGORIES_KEY]: safeParseLocal(CUSTOM_CATEGORIES_KEY) || { expense: [], income: [] },
    };

    sortTransactions();
}

/**
 * 从 IndexedDB 加载所有数据到内存缓存
 */
async function loadFromIndexedDB() {
    flatTransactions = await dbGetAll(STORES.TRANSACTIONS);
    accounts = await dbGetAll(STORES.ACCOUNTS);
    ledgers = await dbGetAll(STORES.LEDGERS);

    // 加载 KV 数据
    const kvKeys = [ACTIVE_BOOK_KEY, EXCHANGE_RATES_KEY, USER_PROFILE_KEY,
                    AI_ENABLED_KEY, AI_BOOK_CONFIG_KEY, FG_SERVICE_KEY, INSTALL_DATE_KEY, CUSTOM_CATEGORIES_KEY];
    const kvValues = await Promise.all(kvKeys.map(k => dbGet(k)));

    settingsCache = {};
    kvKeys.forEach((key, i) => {
        settingsCache[key] = kvValues[i];
    });

    // 设置默认值
    if (!settingsCache[ACTIVE_BOOK_KEY]) settingsCache[ACTIVE_BOOK_KEY] = 'book_default';
    if (!settingsCache[EXCHANGE_RATES_KEY]) settingsCache[EXCHANGE_RATES_KEY] = { ...DEFAULT_EXCHANGE_RATES };
    if (!settingsCache[USER_PROFILE_KEY]) settingsCache[USER_PROFILE_KEY] = { ...DEFAULT_PROFILE };
    if (!settingsCache[CUSTOM_CATEGORIES_KEY]) settingsCache[CUSTOM_CATEGORIES_KEY] = { expense: [], income: [] };

    sortTransactions();
}

/**
 * 从 localStorage 迁移数据到 IndexedDB
 */
async function migrateFromLocalStorage() {
    console.log('[store] 开始从 localStorage 迁移数据到 IndexedDB...');

    // 读取 localStorage 中的所有数据
    const txs = safeParseLocal(STORAGE_KEY) || [];
    const accs = safeParseLocal(ACCOUNTS_KEY) || [];
    const leds = safeParseLocal(LEDGERS_KEY) || [];
    const rates = safeParseLocal(EXCHANGE_RATES_KEY) || { ...DEFAULT_EXCHANGE_RATES };
    const profile = safeParseLocal(USER_PROFILE_KEY) || { ...DEFAULT_PROFILE };
    const customCats = safeParseLocal(CUSTOM_CATEGORIES_KEY) || { expense: [], income: [] };
    const activeBook = localStorage.getItem(ACTIVE_BOOK_KEY) || 'book_default';
    const aiEnabled = localStorage.getItem(AI_ENABLED_KEY) === 'true';
    const aiBookConfig = safeParseLocal(AI_BOOK_CONFIG_KEY);
    const fgDisabled = localStorage.getItem(FG_SERVICE_KEY) === 'true';
    const installDate = localStorage.getItem(INSTALL_DATE_KEY) || '';

    try {
        // 批量写入 Object Stores
        if (txs.length > 0) await dbBatchPut(STORES.TRANSACTIONS, txs);
        if (accs.length > 0) await dbBatchPut(STORES.ACCOUNTS, accs);
        if (leds.length > 0) await dbBatchPut(STORES.LEDGERS, leds);

        // 写入 KV 数据
        await Promise.all([
            dbPutKV(EXCHANGE_RATES_KEY, rates),
            dbPutKV(USER_PROFILE_KEY, profile),
            dbPutKV(CUSTOM_CATEGORIES_KEY, customCats),
            dbPutKV(ACTIVE_BOOK_KEY, activeBook),
            dbPutKV(AI_ENABLED_KEY, aiEnabled),
            aiBookConfig ? dbPutKV(AI_BOOK_CONFIG_KEY, aiBookConfig) : Promise.resolve(),
            dbPutKV(FG_SERVICE_KEY, fgDisabled),
            dbPutKV(INSTALL_DATE_KEY, installDate),
        ]);

        // 设置迁移完成标记
        await dbPutKV(MIGRATION_KEY, true);
        console.log('[store] 数据迁移完成');
    } catch (e) {
        console.error('[store] 数据迁移失败:', e);
        // 迁移失败不设标记，下次启动重试
    }
}

// ==================== localStorage 兼容层 ====================

/**
 * 安全读取 localStorage 并解析 JSON
 */
function safeParseLocal(key) {
    try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : null;
    } catch (e) {
        console.error(`[store] localStorage 解析失败 (${key}):`, e.message);
        return null;
    }
}

/**
 * 安全写入 localStorage，捕获 QuotaExceededError
 * @returns {boolean} 是否写入成功
 */
export function safeSetItem(key, value) {
    try {
        localStorage.setItem(key, value);
        return true;
    } catch (e) {
        if (e.name === 'QuotaExceededError' || e.code === 22 || e.code === 1014) {
            console.error('[store] 存储空间已满，无法保存数据');
            return false;
        }
        throw e;
    }
}

// ==================== 存储健康检查 ====================

/**
 * 获取当前 localStorage 已用字节数（仅 beicai_ 前缀）
 */
export function getStorageUsedBytes() {
    let total = 0;
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith('beicai_')) {
            total += (key.length + localStorage.getItem(key).length) * 2; // UTF-16
        }
    }
    return total;
}

/**
 * 检查存储健康状态
 */
export function checkStorageHealth() {
    const txCount = flatTransactions.length;
    const accCount = accounts.length;
    const ledCount = ledgers.length;

    return {
        txCount,
        accCount,
        ledCount,
        // IndexedDB 无硬性上限，warning 基于记录数
        warning: txCount > 50000 ? '交易记录较多（超过5万条），可能影响查询性能' : null
    };
}

// ==================== 工具函数 ====================

/**
 * 获取星期几
 */
export function getDayOfWeek(dateString) {
    const days = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
    const d = parseLocalDate(dateString);
    if (!d) return "未知";
    return days[d.getDay()];
}

/**
 * 对 flatTransactions 按日期降序、id 降序排序（YYYY-MM-DD 直接字符串比较避免 Date 创建开销）
 */
function sortTransactions() {
    flatTransactions.sort((a, b) => {
        const dateA = a.date || '';
        const dateB = b.date || '';
        if (dateA !== dateB) {
            return dateA < dateB ? 1 : -1;
        }
        return (Number(b.id) || 0) - (Number(a.id) || 0);
    });
}

// ==================== 交易管理 ====================

/**
 * 加载交易数据并按月份分组
 * @param {string} currentSelectedMonth - 当前选择的月份 YYYY-MM
 * @param {string} filterAccountId - 可选：按账户 ID 过滤
 * @param {string} filterBookId - 可选：按账本 ID 过滤
 * @returns {{ flatTransactions: Array, groupedData: Array, monthIncome: number, monthExpense: number }}
 */
export function loadTransactions(currentSelectedMonth, filterAccountId = null, filterBookId = null) {
    // 按日期分组，并计算月度汇总
    const grouped = {};
    let monthIncome = 0;
    let monthExpense = 0;

    // 兜底当前月份（传入 'all' 表示不按月份过滤，返回全部历史记录）
    const isAllMonths = currentSelectedMonth === 'all';
    if (!currentSelectedMonth) {
        const today = new Date();
        const yyyy = today.getFullYear();
        const mm = String(today.getMonth() + 1).padStart(2, '0');
        currentSelectedMonth = `${yyyy}-${mm}`;
    }

    flatTransactions.forEach(t => {
        // 过滤账本
        if (filterBookId && t.bookId !== filterBookId) return;

        // 过滤账户（支持普通交易 accountId 与转账交易 fromAccountId / toAccountId）
        if (filterAccountId) {
            const matchAccount = t.accountId === filterAccountId
                || t.fromAccountId === filterAccountId
                || t.toAccountId === filterAccountId;
            if (!matchAccount) return;
        }

        // 如果没有明确指定账户，说明是在总账明细页，此时过滤掉"余额调整"记录，使其不影响主页明细
        if (!filterAccountId && t.isAdjustment) return;

        // 过滤月份 (如果提供了月份且非 'all')
        if (!isAllMonths && currentSelectedMonth && !t.date.startsWith(currentSelectedMonth)) return;

        if (!grouped[t.date]) {
            grouped[t.date] = {
                date: t.date,
                day: getDayOfWeek(t.date),
                income: 0,
                expense: 0,
                transactions: []
            };
        }

        grouped[t.date].transactions.push(t);

        const amt = parseFloat(t.amount) || 0;
        if (t.type === 'income') {
            monthIncome += amt;
            grouped[t.date].income += amt;
        } else if (t.type === 'expense') {
            monthExpense += amt;
            grouped[t.date].expense += amt;
        }
        // 转账（t.type === 'transfer'）仅展示记录与联动余额，不计入月度/日度收支汇总
    });

    // 格式化并转为数组
    const groupedData = [];
    for (const date in grouped) {
        grouped[date].income = grouped[date].income.toFixed(2);
        grouped[date].expense = grouped[date].expense.toFixed(2);
        groupedData.push(grouped[date]);
    }

    return { flatTransactions: [...flatTransactions], groupedData, monthIncome, monthExpense };
}

/**
 * 加载全部交易数据（不分月过滤，供图表使用）
 * @param {string} filterBookId - 可选：按账本 ID 过滤
 * @param {boolean} includeAdjustments - 是否包含余额调整记录，默认为 false
 */
export function loadAllTransactions(filterBookId = null, includeAdjustments = false) {
    // flatTransactions 已排序，filter 保持相对顺序
    let txs = flatTransactions;
    if (filterBookId) {
        txs = txs.filter(t => t.bookId === filterBookId);
    }
    if (!includeAdjustments) {
        txs = txs.filter(t => !t.isAdjustment);
    }
    return [...txs];
}

/**
 * 对金额四舍五入保留两位小数，消除浮点误差
 */
function roundMoney(val) {
    return Math.round((Number(val) || 0) * 100) / 100;
}

/**
 * 将单笔交易对资产余额的影响应用（direction=1）或回滚（direction=-1）
 * 余额调整记录（isAdjustment）由资产页直接维护余额，此处跳过避免重复变动
 * @returns {Array<Promise<void>>} 账户持久化 Promise 列表
 */
function applyTransactionBalanceDelta(tx, direction) {
    if (!tx || tx.isAdjustment || (direction !== 1 && direction !== -1)) {
        return [];
    }
    const writes = [];
    const amount = parseFloat(tx.amount) || 0;

    if (tx.type === 'transfer') {
        const toAmount = tx.toAmount !== undefined && tx.toAmount !== null && tx.toAmount !== ''
            ? (parseFloat(tx.toAmount) || 0)
            : amount;
        if (tx.fromAccountId && amount > 0) {
            const fromAcc = accounts.find(a => a.id === tx.fromAccountId);
            if (fromAcc) {
                fromAcc.balance = roundMoney((fromAcc.balance || 0) - direction * amount);
                writes.push(persistToDB(STORES.ACCOUNTS, fromAcc));
            }
        }
        if (tx.toAccountId && toAmount > 0) {
            const toAcc = accounts.find(a => a.id === tx.toAccountId);
            if (toAcc) {
                toAcc.balance = roundMoney((toAcc.balance || 0) + direction * toAmount);
                writes.push(persistToDB(STORES.ACCOUNTS, toAcc));
            }
        }
        return writes;
    }

    if (!tx.accountId || amount === 0) return [];
    const acc = accounts.find(a => a.id === tx.accountId);
    if (!acc) return [];

    if (tx.type === 'income') {
        acc.balance = roundMoney((acc.balance || 0) + direction * amount);
        writes.push(persistToDB(STORES.ACCOUNTS, acc));
    } else if (tx.type === 'expense') {
        acc.balance = roundMoney((acc.balance || 0) - direction * amount);
        writes.push(persistToDB(STORES.ACCOUNTS, acc));
    }
    return writes;
}

/**
 * 保存（新增/更新）一条交易，默认自动同步关联资产账户余额
 * @param {Object} tx
 * @param {{ syncBalance?: boolean }} [options]
 */
export function saveTransaction(tx, { syncBalance = true } = {}) {
    // 自动为新交易添加 bookId（如果没有）
    if (!tx.bookId) {
        tx.bookId = getActiveBookId() || 'book_default';
    }

    const existingIndex = flatTransactions.findIndex(t => t.id === tx.id);
    const oldTx = existingIndex !== -1 ? flatTransactions[existingIndex] : null;
    if (existingIndex !== -1) {
        flatTransactions[existingIndex] = tx;
    } else {
        flatTransactions.push(tx);
    }
    sortTransactions();

    const writes = [persistToDB(STORES.TRANSACTIONS, tx)];
    if (syncBalance && !tx.isAdjustment) {
        if (oldTx && !oldTx.isAdjustment) {
            writes.push(...applyTransactionBalanceDelta(oldTx, -1));
        }
        writes.push(...applyTransactionBalanceDelta(tx, 1));
    }
    return Promise.all(writes);
}

/**
 * 删除一条交易，默认自动回滚关联资产账户余额
 * @param {number|string} id
 * @param {{ syncBalance?: boolean }} [options]
 */
export function deleteTransaction(id, { syncBalance = true } = {}) {
    const oldTx = flatTransactions.find(t => t.id === id);
    flatTransactions = flatTransactions.filter(t => t.id !== id);

    const writes = [persistDeleteDB(STORES.TRANSACTIONS, id)];
    if (oldTx && syncBalance && !oldTx.isAdjustment) {
        writes.push(...applyTransactionBalanceDelta(oldTx, -1));
    }
    return Promise.all(writes);
}

/**
 * 根据 id 查找交易
 */
export function findTransaction(id) {
    return flatTransactions.find(t => t.id === parseInt(id, 10));
}

/**
 * 按账本 ID 删除所有关联普通交易（跳过全局资产的余额调整记录）
 * @param {string} bookId
 * @returns {number} 删除后剩余的交易数
 */
export function deleteTransactionsByBookId(bookId) {
    const toDelete = flatTransactions.filter(t => t.bookId === bookId && !t.isAdjustment);
    flatTransactions = flatTransactions.filter(t => !(t.bookId === bookId && !t.isAdjustment));

    // 异步删除 IndexedDB 中的记录（或回退同步 localStorage）
    if (useIndexedDB) {
        trackWrite(
            Promise.all(toDelete.map(t => dbDelete(STORES.TRANSACTIONS, t.id))).catch(e => {
                console.error('[store] 批量删除交易失败:', e);
            })
        );
    } else {
        syncStoreToLocalStorage(STORES.TRANSACTIONS);
    }

    return flatTransactions.length;
}

/**
 * 异步删除 IndexedDB 中的单条记录
 */
function persistDeleteDB(storeName, key) {
    if (!useIndexedDB) {
        syncStoreToLocalStorage(storeName);
        return Promise.resolve();
    }
    return trackWrite(
        dbDelete(storeName, key).catch(e => {
            console.error(`[store] IndexedDB 删除失败 (${storeName}):`, e);
        })
    );
}

// ==================== 账户管理 ====================

/**
 * 加载账户数据
 */
export function loadAccounts() {
    return [...accounts];
}

/**
 * 根据 ID 查找账户
 * @param {string} id
 * @returns {Object|null}
 */
export function getAccountById(id) {
    if (!id) return null;
    return accounts.find(a => a.id === id) || null;
}

/**
 * 获取资产汇总
 */
export function getAssetsSummary() {
    let totalAssets = 0;
    let totalLiabilities = 0;

    const rates = getExchangeRates();

    accounts.forEach(acc => {
        const rate = acc.currency ? (rates[acc.currency] || 1) : 1;
        const convertedBalance = (acc.balance || 0) * rate;

        if (convertedBalance >= 0) {
            totalAssets += convertedBalance;
        } else {
            totalLiabilities += Math.abs(convertedBalance);
        }
    });

    return {
        totalAssets: totalAssets.toFixed(2),
        totalLiabilities: totalLiabilities.toFixed(2),
        netAssets: (totalAssets - totalLiabilities).toFixed(2)
    };
}

/**
 * 保存（新增/更新）一个账户
 */
export function saveAccount(acc) {
    const existingIndex = accounts.findIndex(a => a.id === acc.id);
    if (existingIndex !== -1) {
        accounts[existingIndex] = acc;
    } else {
        accounts.push(acc);
    }
    return persistToDB(STORES.ACCOUNTS, acc);
}

/**
 * 删除一个账户，并同步清理该账户关联的余额调整记录（避免孤儿记录）
 */
export function deleteAccount(id) {
    accounts = accounts.filter(a => a.id !== id);
    const orphanAdjs = flatTransactions.filter(t => t.isAdjustment && t.accountId === id);
    if (orphanAdjs.length > 0) {
        flatTransactions = flatTransactions.filter(t => !(t.isAdjustment && t.accountId === id));
        if (useIndexedDB) {
            trackWrite(
                Promise.all(orphanAdjs.map(t => dbDelete(STORES.TRANSACTIONS, t.id))).catch(e => {
                    console.error('[store] 清理孤儿调整记录失败:', e);
                })
            );
        } else {
            syncStoreToLocalStorage(STORES.TRANSACTIONS);
        }
    }
    return persistDeleteDB(STORES.ACCOUNTS, id);
}

// ==================== 统计 ====================

/**
 * 获取"我的"页面统计信息（记账天数）
 */
export function getUsageStats() {
    const uniqueDates = new Set(flatTransactions.filter(t => !t.isAdjustment).map(t => t.date));
    const accountingDays = uniqueDates.size;
    return { accountingDays };
}

// ==================== 外汇汇率 ====================

/**
 * 获取外汇参考汇率
 */
export function getExchangeRates() {
    const saved = settingsCache[EXCHANGE_RATES_KEY];
    return { ...DEFAULT_EXCHANGE_RATES, ...(saved || {}) };
}

/**
 * 保存外汇参考汇率
 */
export function saveExchangeRates(rates) {
    settingsCache[EXCHANGE_RATES_KEY] = rates;
    persistKV(EXCHANGE_RATES_KEY, rates);
}

// ==================== 账本管理 ====================

/**
 * 加载账本列表
 */
export function loadLedgers() {
    return [...ledgers];
}

/**
 * 保存（新增/更新）一个账本
 * @param {Object} ledger - 账本对象
 * @returns {boolean} 是否保存成功
 */
export function saveLedger(ledger) {
    // 验证名称
    if (!ledger.name || ledger.name.trim() === '') {
        return false;
    }

    // 检查名称重复（忽略大小写）
    const duplicate = ledgers.find(l =>
        l.id !== ledger.id && l.name.toLowerCase() === ledger.name.trim().toLowerCase()
    );
    if (duplicate) {
        return false;
    }

    ledger.name = ledger.name.trim();

    const existingIndex = ledgers.findIndex(l => l.id === ledger.id);
    if (existingIndex !== -1) {
        ledgers[existingIndex] = { ...ledgers[existingIndex], ...ledger };
    } else {
        ledgers.push(ledger);
    }
    persistToDB(STORES.LEDGERS, ledgers.find(l => l.id === ledger.id));
    return true;
}

/**
 * 删除一个账本
 * @param {string} bookId - 账本 ID
 * @returns {boolean} 是否删除成功
 */
export function deleteLedger(bookId) {
    // 至少保留一个账本
    if (ledgers.length <= 1) {
        return false;
    }

    // 找到要删除的账本
    const ledger = ledgers.find(l => l.id === bookId);
    if (!ledger) {
        return false;
    }

    // 如果是默认账本，需要先转移默认状态
    if (ledger.isDefault) {
        const anotherLedger = ledgers.find(l => l.id !== bookId);
        if (anotherLedger) {
            anotherLedger.isDefault = true;
            persistToDB(STORES.LEDGERS, anotherLedger);
        }
    }

    ledgers = ledgers.filter(l => l.id !== bookId);
    persistDeleteDB(STORES.LEDGERS, bookId);

    // 如果删除的是当前活跃账本，切换到默认账本
    if (getActiveBookId() === bookId) {
        const defaultLedger = ledgers.find(l => l.isDefault);
        if (defaultLedger) {
            setActiveBookId(defaultLedger.id);
        } else if (ledgers.length > 0) {
            setActiveBookId(ledgers[0].id);
        }
    }

    return true;
}

/**
 * 设置默认账本
 * @param {string} bookId - 账本 ID
 */
export function setDefaultBook(bookId) {
    ledgers.forEach(l => {
        l.isDefault = (l.id === bookId);
        persistToDB(STORES.LEDGERS, l);
    });
}

/**
 * 获取当前活跃账本 ID
 * @returns {string} 账本 ID
 */
export function getActiveBookId() {
    return settingsCache[ACTIVE_BOOK_KEY] || 'book_default';
}

/**
 * 设置当前活跃账本
 * @param {string} bookId - 账本 ID
 */
export function setActiveBookId(bookId) {
    settingsCache[ACTIVE_BOOK_KEY] = bookId;
    persistKV(ACTIVE_BOOK_KEY, bookId);
}

/**
 * 根据 ID 获取账本
 * @param {string} bookId - 账本 ID
 * @returns {Object|null} 账本对象
 */
export function getLedgerById(bookId) {
    return ledgers.find(l => l.id === bookId) || null;
}

/**
 * 获取账本统计信息
 * @param {string} bookId - 账本 ID
 * @returns {{ txCount: number }} 统计信息
 */
export function getLedgerStats(bookId) {
    const txCount = flatTransactions.filter(t => t.bookId === bookId && !t.isAdjustment).length;
    return { txCount };
}

/**
 * 迁移交易记录从一个账本到另一个账本
 * @param {string} fromBookId - 源账本 ID
 * @param {string} toBookId - 目标账本 ID
 * @returns {number} 迁移的记录数
 */
export function migrateTransactions(fromBookId, toBookId) {
    let migratedCount = 0;
    flatTransactions.forEach(t => {
        if (t.bookId === fromBookId) {
            t.bookId = toBookId;
            migratedCount++;
        }
    });

    if (migratedCount > 0) {
        // 批量持久化所有交易
        persistAll(STORES.TRANSACTIONS, flatTransactions);
    }

    return migratedCount;
}

/**
 * 迁移旧数据：为没有 bookId 的交易添加默认账本
 * 并创建默认账本（如果不存在）
 */
export function migrateLedgerData() {
    // 1. 如果没有账本数据，创建默认账本
    if (ledgers.length === 0) {
        const defaultLedger = {
            id: 'book_default',
            name: '默认账本',
            icon: 'book-outline',
            isDefault: true,
            createdAt: new Date().toISOString()
        };
        saveLedger(defaultLedger);
        setActiveBookId('book_default');
    }

    // 2. 确保有默认账本
    const hasDefault = ledgers.some(l => l.isDefault);
    if (!hasDefault && ledgers.length > 0) {
        ledgers[0].isDefault = true;
        persistToDB(STORES.LEDGERS, ledgers[0]);
    }

    // 3. 为现有交易添加 bookId（如果没有）
    let needSave = false;
    flatTransactions.forEach(t => {
        if (!t.bookId) {
            t.bookId = 'book_default';
            needSave = true;
        }
    });

    if (needSave) {
        persistAll(STORES.TRANSACTIONS, flatTransactions);
    }

    // 4. 确保有活跃账本
    if (!getActiveBookId() || !ledgers.find(l => l.id === getActiveBookId())) {
        const defaultLedger = ledgers.find(l => l.isDefault);
        if (defaultLedger) {
            setActiveBookId(defaultLedger.id);
        } else if (ledgers.length > 0) {
            setActiveBookId(ledgers[0].id);
        }
    }
}

/**
 * 获取当前活跃账本对象
 * @returns {Object|null} 活跃账本对象
 */
export function getActiveBook() {
    const activeId = getActiveBookId();
    return getLedgerById(activeId);
}

// ==================== 用户资料 ====================

/**
 * 获取用户资料
 */
export function getUserProfile() {
    const raw = settingsCache[USER_PROFILE_KEY];
    return raw ? { ...DEFAULT_PROFILE, ...raw } : { ...DEFAULT_PROFILE };
}

/**
 * 保存用户资料
 * @returns {boolean} 是否保存成功
 */
export function saveUserProfile(profile) {
    settingsCache[USER_PROFILE_KEY] = profile;
    persistKV(USER_PROFILE_KEY, profile);
    return true;
}

// ==================== AI 记开关 ====================

/**
 * AI 记功能是否开启
 */
export function isAiEnabled() {
    return settingsCache[AI_ENABLED_KEY] === true;
}

/**
 * 设置 AI 记功能开关
 * @param {boolean} enabled
 */
export function setAiEnabled(enabled) {
    settingsCache[AI_ENABLED_KEY] = enabled;
    if (enabled) {
        persistKV(AI_ENABLED_KEY, true);
    } else {
        persistDeleteKV(AI_ENABLED_KEY);
    }
}

// ==================== 前台服务开关 ====================

/**
 * 前台服务是否被禁用
 */
export function isFgServiceDisabled() {
    return settingsCache[FG_SERVICE_KEY] === true;
}

/**
 * 设置前台服务禁用状态
 * @param {boolean} disabled
 */
export function setFgServiceDisabled(disabled) {
    settingsCache[FG_SERVICE_KEY] = disabled;
    if (disabled) {
        persistKV(FG_SERVICE_KEY, true);
    } else {
        persistDeleteKV(FG_SERVICE_KEY);
    }
}

// ==================== 安装日期 ====================

/**
 * 获取安装日期
 */
export function getInstallDate() {
    return settingsCache[INSTALL_DATE_KEY] || '';
}

/**
 * 设置安装日期
 * @param {string} dateStr
 */
export function setInstallDate(dateStr) {
    settingsCache[INSTALL_DATE_KEY] = dateStr;
    persistKV(INSTALL_DATE_KEY, dateStr);
}

// ==================== 自定义分类 ====================

/**
 * 获取用户自定义分类
 */
export function getCustomCategories() {
    return settingsCache[CUSTOM_CATEGORIES_KEY] || { expense: [], income: [] };
}

/**
 * 保存自定义分类
 * @returns {boolean} 是否保存成功
 */
export function saveCustomCategories(cats) {
    settingsCache[CUSTOM_CATEGORIES_KEY] = cats;
    persistKV(CUSTOM_CATEGORIES_KEY, cats);
    return true;
}

// ==================== 批量导入 ====================

/**
 * 生成用于合并导入去重的交易指纹
 */
export function buildTransactionFingerprint(tx) {
    const amountNum = parseFloat(tx.amount);
    const normalizedAmount = Number.isFinite(amountNum) ? amountNum.toFixed(2) : '0.00';
    const toAmountNum = tx.toAmount !== undefined && tx.toAmount !== null && tx.toAmount !== ''
        ? parseFloat(tx.toAmount)
        : NaN;
    const normalizedToAmount = Number.isFinite(toAmountNum) ? toAmountNum.toFixed(2) : '';
    // 余额调整记录归属全局资产账户，去重指纹不绑定 bookId，避免跨账本合并导入重复
    const normalizedBookId = tx.isAdjustment ? '' : (tx.bookId || '');
    return [
        normalizedBookId,
        tx.date || '',
        tx.type || 'expense',
        tx.title || '',
        normalizedAmount,
        normalizedToAmount,
        tx.note || '',
        tx.accountId || '',
        tx.fromAccountId || '',
        tx.toAccountId || '',
        tx.isAdjustment ? '1' : '0'
    ].join('|');
}

/**
 * 批量导入数据（覆盖或合并模式）
 * @param {Object} data - { transactions, accounts, ledgers, exchangeRates, installDate, customCategories, overwriteBookIds }
 * @param {'overwrite'|'merge'} mode
 * @returns {Promise<{ addedTransactions: number, skippedDuplicates: number }>}
 */
export async function importAllData(data, mode) {
    const writes = [];
    let addedTransactions = 0;
    let skippedDuplicates = 0;

    if (mode === 'overwrite') {
        if (Array.isArray(data.accounts)) {
            accounts = data.accounts;
            writes.push(persistAll(STORES.ACCOUNTS, accounts));
        }
        if (Array.isArray(data.transactions)) {
            const importedNormalBookIds = new Set(
                Array.isArray(data.overwriteBookIds)
                    ? data.overwriteBookIds
                    : data.transactions.filter(t => !t.isAdjustment).map(t => t.bookId).filter(Boolean)
            );
            const hasImportedAdjustments = data.transactions.some(t => t.isAdjustment);
            const replaceAdjustments = hasImportedAdjustments || Array.isArray(data.accounts);

            flatTransactions = flatTransactions.filter(t => {
                if (t.isAdjustment) {
                    return !replaceAdjustments;
                }
                return !importedNormalBookIds.has(t.bookId);
            });
            flatTransactions.push(...data.transactions);
            addedTransactions = data.transactions.length;
            sortTransactions();
            writes.push(persistAll(STORES.TRANSACTIONS, flatTransactions));
        }
        if (Array.isArray(data.ledgers) && data.ledgers.length > 0) {
            // 智能覆盖：更新匹配账本，新增未匹配账本，保留已有但未导入的账本
            data.ledgers.forEach(newLedger => {
                const idx = ledgers.findIndex(l => l.id === newLedger.id);
                if (idx !== -1) {
                    ledgers[idx] = newLedger;
                } else {
                    ledgers.push(newLedger);
                }
            });
            writes.push(persistAll(STORES.LEDGERS, ledgers));
        }
        if (data.exchangeRates) {
            settingsCache[EXCHANGE_RATES_KEY] = data.exchangeRates;
            writes.push(persistKV(EXCHANGE_RATES_KEY, data.exchangeRates));
        }
        if (data.installDate) {
            settingsCache[INSTALL_DATE_KEY] = data.installDate;
            writes.push(persistKV(INSTALL_DATE_KEY, data.installDate));
        }
        if (data.customCategories && typeof data.customCategories === 'object') {
            const normalizedCats = {
                expense: Array.isArray(data.customCategories.expense) ? data.customCategories.expense : [],
                income: Array.isArray(data.customCategories.income) ? data.customCategories.income : []
            };
            settingsCache[CUSTOM_CATEGORIES_KEY] = normalizedCats;
            writes.push(persistKV(CUSTOM_CATEGORIES_KEY, normalizedCats));
        }
        if (data.userProfile && typeof data.userProfile === 'object') {
            const mergedProfile = { ...DEFAULT_PROFILE, ...data.userProfile };
            settingsCache[USER_PROFILE_KEY] = mergedProfile;
            writes.push(persistKV(USER_PROFILE_KEY, mergedProfile));
        }
    } else {
        // 合并模式：账本、账户、自定义分类及交易均智能去重合并
        if (Array.isArray(data.ledgers) && data.ledgers.length > 0) {
            const existingIds = new Set(ledgers.map(l => l.id));
            const newLeds = data.ledgers.filter(l => !existingIds.has(l.id));
            ledgers.push(...newLeds);
            if (newLeds.length > 0) {
                if (useIndexedDB) {
                    writes.push(trackWrite(
                        dbBatchPut(STORES.LEDGERS, newLeds).catch(e => {
                            console.error('[store] 合并账本写入失败:', e);
                        })
                    ));
                } else {
                    syncStoreToLocalStorage(STORES.LEDGERS);
                }
            }
        }

        const accountIdRemap = {};
        if (Array.isArray(data.accounts) && data.accounts.length > 0) {
            const changedAccs = [];
            data.accounts.forEach(impAcc => {
                const existIdx = accounts.findIndex(a =>
                    a.id === impAcc.id || (a.name === impAcc.name && a.type === impAcc.type)
                );
                if (existIdx !== -1) {
                    const targetId = accounts[existIdx].id;
                    if (impAcc.id && impAcc.id !== targetId) {
                        accountIdRemap[impAcc.id] = targetId;
                    }
                    accounts[existIdx] = { ...accounts[existIdx], ...impAcc, id: targetId };
                    changedAccs.push(accounts[existIdx]);
                } else {
                    accounts.push(impAcc);
                    changedAccs.push(impAcc);
                }
            });
            if (changedAccs.length > 0) {
                if (useIndexedDB) {
                    writes.push(trackWrite(
                        dbBatchPut(STORES.ACCOUNTS, changedAccs).catch(e => {
                            console.error('[store] 合并账户写入失败:', e);
                        })
                    ));
                } else {
                    syncStoreToLocalStorage(STORES.ACCOUNTS);
                }
            }
        }

        if (Array.isArray(data.transactions) && data.transactions.length > 0) {
            // 构建现有交易指纹计数（多集去重：防重复导入翻倍，保留同日同金额多笔真实记录）
            const existingCounts = new Map();
            flatTransactions.forEach(tx => {
                const fp = buildTransactionFingerprint(tx);
                existingCounts.set(fp, (existingCounts.get(fp) || 0) + 1);
            });

            const uniqueNewTxs = [];
            data.transactions.forEach(tx => {
                if (tx.accountId && accountIdRemap[tx.accountId]) {
                    tx.accountId = accountIdRemap[tx.accountId];
                }
                if (tx.fromAccountId && accountIdRemap[tx.fromAccountId]) {
                    tx.fromAccountId = accountIdRemap[tx.fromAccountId];
                }
                if (tx.toAccountId && accountIdRemap[tx.toAccountId]) {
                    tx.toAccountId = accountIdRemap[tx.toAccountId];
                }
                const fp = buildTransactionFingerprint(tx);
                const remain = existingCounts.get(fp) || 0;
                if (remain > 0) {
                    existingCounts.set(fp, remain - 1);
                    skippedDuplicates++;
                } else {
                    uniqueNewTxs.push(tx);
                }
            });

            if (uniqueNewTxs.length > 0) {
                flatTransactions.push(...uniqueNewTxs);
                addedTransactions = uniqueNewTxs.length;
                sortTransactions();
                if (useIndexedDB) {
                    writes.push(trackWrite(
                        dbBatchPut(STORES.TRANSACTIONS, uniqueNewTxs).catch(e => {
                            console.error('[store] 合并交易写入失败:', e);
                        })
                    ));
                } else {
                    syncStoreToLocalStorage(STORES.TRANSACTIONS);
                }
            }
        }

        if (data.exchangeRates) {
            settingsCache[EXCHANGE_RATES_KEY] = { ...getExchangeRates(), ...data.exchangeRates };
            writes.push(persistKV(EXCHANGE_RATES_KEY, settingsCache[EXCHANGE_RATES_KEY]));
        }
        if (data.installDate) {
            settingsCache[INSTALL_DATE_KEY] = data.installDate;
            writes.push(persistKV(INSTALL_DATE_KEY, data.installDate));
        }
        if (data.customCategories && typeof data.customCategories === 'object') {
            const currentCats = getCustomCategories();
            const mergedCats = {
                expense: [...(currentCats.expense || [])],
                income: [...(currentCats.income || [])]
            };
            ['expense', 'income'].forEach(type => {
                const incoming = Array.isArray(data.customCategories[type]) ? data.customCategories[type] : [];
                const existingNames = new Set(mergedCats[type].map(c => c.name));
                incoming.forEach(cat => {
                    if (cat && cat.name && !existingNames.has(cat.name)) {
                        mergedCats[type].push(cat);
                        existingNames.add(cat.name);
                    }
                });
            });
            settingsCache[CUSTOM_CATEGORIES_KEY] = mergedCats;
            writes.push(persistKV(CUSTOM_CATEGORIES_KEY, mergedCats));
        }
        if (data.userProfile && typeof data.userProfile === 'object') {
            const current = getUserProfile();
            const isLocalDefault = current.name === DEFAULT_PROFILE.name
                && current.slogan === DEFAULT_PROFILE.slogan
                && current.avatar === DEFAULT_PROFILE.avatar;
            if (isLocalDefault) {
                const mergedProfile = { ...DEFAULT_PROFILE, ...data.userProfile };
                settingsCache[USER_PROFILE_KEY] = mergedProfile;
                writes.push(persistKV(USER_PROFILE_KEY, mergedProfile));
            }
        }
    }

    // 兜底确保默认账本和活跃账本有效
    migrateLedgerData();

    // 仅在 localStorage 回退模式下同步写入 localStorage（避免 IndexedDB 模式下触发 5MB 配额溢出）
    if (!useIndexedDB) {
        safeSetItem(STORAGE_KEY, JSON.stringify(flatTransactions));
        safeSetItem(ACCOUNTS_KEY, JSON.stringify(accounts));
        safeSetItem(LEDGERS_KEY, JSON.stringify(ledgers));
        safeSetItem(EXCHANGE_RATES_KEY, JSON.stringify(settingsCache[EXCHANGE_RATES_KEY]));
        safeSetItem(INSTALL_DATE_KEY, settingsCache[INSTALL_DATE_KEY] || '');
        safeSetItem(CUSTOM_CATEGORIES_KEY, JSON.stringify(settingsCache[CUSTOM_CATEGORIES_KEY]));
    }

    await Promise.allSettled(writes);
    return { addedTransactions, skippedDuplicates };
    // 导入/导出时绝对不写入或读取 AI_BOOK_CONFIG_KEY（API Key 仅保留本地）
}

// ==================== AI 自动记账三路线配置 ====================

const DEFAULT_AI_BOOK_CONFIG = {
    engineMode: 'hybrid', // 'hybrid' | 'rule' | 'local_gemma' | 'cloud'
    confidenceThreshold: 0.75,
    local: {
        enabled: false,
        backend: 'gpu',
        visionEnabled: false,
        modelUrl: ''
    },
    cloud: {
        enabled: false, // 严格默认关闭
        provider: 'gemini', // 'gemini' | 'openai'
        baseUrl: 'https://generativelanguage.googleapis.com',
        apiKey: '',
        model: 'gemini-2.5-flash',
        sendImage: true
    }
};

/**
 * 读取三路线 AI 自动记账配置（API Key 仅保存在本地，绝不进入导出备份）
 */
export function getAiBookConfig() {
    const saved = settingsCache[AI_BOOK_CONFIG_KEY] || {};
    return {
        engineMode: saved.engineMode || DEFAULT_AI_BOOK_CONFIG.engineMode,
        confidenceThreshold: typeof saved.confidenceThreshold === 'number'
            ? saved.confidenceThreshold
            : DEFAULT_AI_BOOK_CONFIG.confidenceThreshold,
        local: {
            ...DEFAULT_AI_BOOK_CONFIG.local,
            ...(saved.local || {})
        },
        cloud: {
            ...DEFAULT_AI_BOOK_CONFIG.cloud,
            ...(saved.cloud || {})
        }
    };
}

/**
 * 保存三路线 AI 自动记账配置
 */
export function saveAiBookConfig(config) {
    const merged = {
        engineMode: config?.engineMode || DEFAULT_AI_BOOK_CONFIG.engineMode,
        confidenceThreshold: typeof config?.confidenceThreshold === 'number'
            ? config.confidenceThreshold
            : DEFAULT_AI_BOOK_CONFIG.confidenceThreshold,
        local: {
            ...DEFAULT_AI_BOOK_CONFIG.local,
            ...(config?.local || {})
        },
        cloud: {
            ...DEFAULT_AI_BOOK_CONFIG.cloud,
            ...(config?.cloud || {})
        }
    };
    settingsCache[AI_BOOK_CONFIG_KEY] = merged;
    return persistKV(AI_BOOK_CONFIG_KEY, merged);
}
