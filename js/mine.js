import {
    getUsageStats, getExchangeRates, saveExchangeRates, checkStorageHealth,
    loadLedgers, saveLedger, deleteLedger, setDefaultBook,
    getActiveBookId, setActiveBookId, getLedgerById, getLedgerStats,
    migrateTransactions, getActiveBook, migrateLedgerData,
    getUserProfile, saveUserProfile,
    isAiEnabled, setAiEnabled,
    getAiBookConfig, saveAiBookConfig,
    isFgServiceDisabled, setFgServiceDisabled,
    getInstallDate, setInstallDate,
    getCustomCategories,
    loadAllTransactions, loadAccounts,
    deleteTransactionsByBookId, importAllData
} from './store.js';
import { showAlert, showConfirm } from './dialog.js';
import { initAvatarCrop } from './avatar-crop.js';
import { getCategories } from './categories.js';
import { ASSET_PRESETS, ASSET_TYPE_ICONS, matchBrandIconByName } from './assets.js';
import { escapeHtml, getLocalDateCompact } from './utils.js';
import { CLOUD_PROVIDER_PRESETS, LOCAL_MODEL_PRESETS, getEngineModeLabel, syncAiConfigToNative, testCloudConnection } from './ai-book.js';

const EXPORT_ASSET_TYPE_LABELS = {
    'cash': '资金账户',
    'bank': '银行卡',
    'virtual': '虚拟账户',
    'credit': '负债',
    'investment': '投资理财',
    'foreign_exchange': '跨境资产'
};

function resolveAssetTypeByLabel(label) {
    const str = String(label || '').trim();
    for (const [key, val] of Object.entries(EXPORT_ASSET_TYPE_LABELS)) {
        if (str === val || str === key) return key;
    }
    if (str.includes('资金') || str.includes('现金') || str.includes('零钱')) return 'cash';
    if (str.includes('银行')) return 'bank';
    if (str.includes('虚拟') || str.includes('支付') || str.includes('微信')) return 'virtual';
    if (str.includes('负债') || str.includes('信用') || str.includes('花呗')) return 'credit';
    if (str.includes('投资') || str.includes('理财')) return 'investment';
    if (str.includes('外汇') || str.includes('跨境') || str.includes('港美股')) return 'foreign_exchange';
    return 'bank';
}

function resolveAssetIcon(type, name) {
    const presets = ASSET_PRESETS[type] || [];
    const matched = presets.find(p => p.name === name);
    if (matched) return matched.icon;
    const brandIcon = matchBrandIconByName(name);
    if (brandIcon) return brandIcon;
    return ASSET_TYPE_ICONS[type] || 'card-outline';
}

function isImageDataUrl(str) {
    return str && str.startsWith('data:image');
}

function renderAvatar(container, avatarValue) {
    if (!container) return;
    if (isImageDataUrl(avatarValue)) {
        container.innerHTML = `<img src="${avatarValue}" style="width: 100%; height: 100%; object-fit: cover; border-radius: 50%;">`;
    } else {
        container.innerHTML = `<span style="font-size: 38px;">${avatarValue || '😊'}</span>`;
    }
}

/** 刷新「我的」页面数据（不重新绑定事件） */
function refreshMineData() {
    const profile = getUserProfile();
    document.getElementById('userNameDisplay').textContent = profile.name;
    document.getElementById('userSloganDisplay').textContent = profile.slogan;
    renderAvatar(document.getElementById('userAvatarContainer'), profile.avatar);

    const stats = getUsageStats();
    document.getElementById('daysUsedCount').textContent = stats.accountingDays;

    const rates = getExchangeRates();
    const infoSpan = document.getElementById('exchangeRateInfo');
    if (infoSpan) {
        infoSpan.innerHTML = `USD: ${(rates.USD || 0).toFixed(2)} &nbsp;|&nbsp; HKD: ${(rates.HKD || 0).toFixed(2)}`;
    }

    // 存储健康检查
    const health = checkStorageHealth();
    const storageEl = document.getElementById('storageHealthInfo');
    if (storageEl) {
        if (health.warning) {
            storageEl.textContent = `${health.txCount} 条记录`;
            storageEl.style.color = '#FF3B30';
        } else if (health.txCount > 10000) {
            storageEl.textContent = `${health.txCount} 条记录`;
            storageEl.style.color = '#FF9500';
        } else {
            storageEl.textContent = '';
        }
    }

    // 更新当前账本名称
    updateActiveBookName();

    // 前台服务开关状态
    const fgSwitch = document.getElementById('foregroundSwitch');
    if (fgSwitch) {
        fgSwitch.checked = !isFgServiceDisabled();
    }

    // AI 记开关状态
    const aiSwitch = document.getElementById('aiSwitch');
    if (aiSwitch) {
        aiSwitch.checked = isAiEnabled();
        // 根据后台常驻状态设置可用性
        const fgDisabled = isFgServiceDisabled();
        aiSwitch.disabled = fgDisabled;
        const aiToggle = document.getElementById('aiToggle');
        if (aiToggle) {
            aiToggle.style.opacity = fgDisabled ? '0.5' : '1';
        }
    }
}

export function renderMineTab() {
    refreshMineData();

    // 事件只绑定一次
    if (!window.mineEventsBound) {
        setupMineEvents();
        window.mineEventsBound = true;
    }
}

// 临时存储裁剪后的头像
let pendingAvatar = null;

// ============ 导出相关工具函数 ============

/** 获取分类名 → { id, icon } 映射表 */
function buildCategoryMap() {
    const map = {};
    ['expense', 'income'].forEach(type => {
        getCategories(type).forEach(cat => {
            map[cat.name] = { id: cat.id, icon: cat.icon, type };
        });
    });
    return map;
}

/** 获取账户 id → name 映射表 */
function buildAccountNameMap() {
    const accs = loadAccounts();
    const map = {};
    accs.forEach(acc => { map[acc.id] = acc.name; });
    return map;
}

/** 获取账户 name → id 映射表（用于导入） */
function buildAccountIdMap() {
    const accs = loadAccounts();
    const map = {};
    accs.forEach(acc => { map[acc.name] = acc.id; });
    return map;
}

/** 构建账户 name → currency 映射表（用于跨币种转账导入） */
function buildAccountCurrencyMap() {
    const accs = loadAccounts();
    const map = {};
    accs.forEach(acc => { map[acc.name] = acc.currency || 'CNY'; });
    return map;
}

/** 构建导出数据行（通用）
 * @param {string|null} bookId - 可选：按账本 ID 过滤，null 表示全部
 * @param {boolean} includeBookColumn - 是否包含账本列
 */
export function buildExportRows(bookId = null, includeBookColumn = false) {
    const txs = loadAllTransactions();
    const accNameMap = buildAccountNameMap();
    const ledgerMap = {};
    loadLedgers().forEach(l => { ledgerMap[l.id] = l.name; });

    return txs
        .filter(t => !t.isAdjustment)
        .filter(t => !bookId || t.bookId === bookId)
        .map(t => {
            let typeLabel = t.type === 'income' ? '收入' : '支出';
            let accountLabel = t.accountId ? (accNameMap[t.accountId] || t.accountName || '') : '';
            let toAmountVal = '';
            if (t.type === 'transfer') {
                typeLabel = '转账';
                const fromName = accNameMap[t.fromAccountId] || t.fromAccountName || '';
                const toName = accNameMap[t.toAccountId] || t.toAccountName || '';
                accountLabel = `${fromName} -> ${toName}`;
                const amtNum = parseFloat(t.amount) || 0;
                const toAmtNum = t.toAmount !== undefined && t.toAmount !== null && t.toAmount !== ''
                    ? parseFloat(t.toAmount)
                    : amtNum;
                const isCross = (t.fromCurrency && t.toCurrency && t.fromCurrency !== t.toCurrency)
                    || (Number.isFinite(toAmtNum) && Math.abs(toAmtNum - amtNum) > 0.0001);
                if (isCross && Number.isFinite(toAmtNum)) {
                    toAmountVal = toAmtNum;
                }
            }
            const row = {
                '日期': t.date,
                '类型': typeLabel,
                '分类': t.title,
                '金额': parseFloat(t.amount) || 0,
                '转入金额': toAmountVal,
                '账户': accountLabel,
                '备注': t.note || ''
            };
            if (includeBookColumn) {
                row['账本'] = t.bookId ? (ledgerMap[t.bookId] || '默认账本') : '默认账本';
            }
            return row;
        });
}

/** 构建资产账户导出行 */
function buildAssetExportRows() {
    return loadAccounts().map(acc => ({
        '资产名称': acc.name || '',
        '资产类型': EXPORT_ASSET_TYPE_LABELS[acc.type] || acc.type || '银行卡',
        '当前余额': Number((parseFloat(acc.balance) || 0).toFixed(2)),
        '币种': acc.currency || 'CNY'
    }));
}

/** 构建余额调整记录导出行 */
function buildAdjustmentExportRows() {
    const txs = loadAllTransactions(null, true);
    const accNameMap = buildAccountNameMap();
    return txs
        .filter(t => t.isAdjustment)
        .map(t => ({
            '日期': t.date,
            '类型': t.type === 'income' ? '调增' : '调减',
            '标题': t.title || '余额调整',
            '金额': parseFloat(t.amount) || 0,
            '账户': t.accountId ? (accNameMap[t.accountId] || '') : '',
            '备注': t.note || ''
        }));
}

/** 生成文件名日期后缀（本地时区 YYYYMMDD） */
function getDateStr() {
    return getLocalDateCompact();
}

/** 通过 Blob 下载文件（Web 端） */
function downloadBlob(blob, fileName) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }, 500);
}

/** 将 ArrayBuffer 转为 Base64 */
function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
}

// ============ 导出 JSON ============
async function exportAsJson(scope = 'current') {
    const activeBookId = getActiveBookId();
    let txs = loadAllTransactions(null, true);
    let ledgersData = loadLedgers();

    // 按范围过滤交易和账本（单账本模式保留该账本交易 + 全部资产余额调整记录，与全局账户保持一致）
    if (scope === 'current') {
        txs = txs.filter(t => t.bookId === activeBookId || t.isAdjustment);
        ledgersData = ledgersData.filter(l => l.id === activeBookId);
    }

    const accs = loadAccounts();
    const rates = getExchangeRates();
    const installDate = getInstallDate();
    const customCategories = getCustomCategories();
    const userProfile = getUserProfile();

    const backupObj = {
        transactions: txs,
        accounts: accs,
        exchangeRates: rates,
        ledgers: ledgersData,
        customCategories,
        userProfile,
        installDate
    };
    const jsonStr = JSON.stringify(backupObj, null, 2);
    const fileName = `beicai_backup_${getDateStr()}.json`;

    try {
        if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.FileExport) {
            await window.Capacitor.Plugins.FileExport.exportJson({ data: jsonStr, fileName });
            await showAlert(`备份已保存到：下载/BeiCai/${fileName}`, '导出成功');
            return;
        }
        const blob = new Blob([jsonStr], { type: 'application/json' });
        downloadBlob(blob, fileName);
    } catch (e) {
        console.error('Export JSON error:', e);
        await showAlert('导出失败：' + (e.message || '未知错误'), '错误');
    }
}

// ============ 导出 Excel ============
async function exportAsExcel(scope = 'current') {
    const activeBookId = getActiveBookId();
    const bookId = scope === 'current' ? activeBookId : null;
    const includeBookColumn = scope === 'all';
    const rows = buildExportRows(bookId, includeBookColumn);

    const hasCrossTransfer = rows.some(r => r['转入金额'] !== '' && r['转入金额'] !== undefined);
    const headers = ['日期', '类型', '分类', '金额'];
    const colWidths = [{ wch: 12 }, { wch: 6 }, { wch: 10 }, { wch: 12 }];
    if (hasCrossTransfer) {
        headers.push('转入金额');
        colWidths.push({ wch: 12 });
    }
    headers.push('账户');
    colWidths.push({ wch: 18 });
    if (includeBookColumn) {
        headers.push('账本');
        colWidths.push({ wch: 12 });
    }
    headers.push('备注');
    colWidths.push({ wch: 20 });

    const aoa = [headers, ...rows.map(r => headers.map(h => r[h]))];

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = colWidths;
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '记账明细');

    // 同步导出资产账户工作表
    const assetRows = buildAssetExportRows();
    const assetHeaders = ['资产名称', '资产类型', '当前余额', '币种'];
    const assetAoa = [assetHeaders, ...assetRows.map(r => assetHeaders.map(h => r[h]))];
    const assetWs = XLSX.utils.aoa_to_sheet(assetAoa);
    assetWs['!cols'] = [{ wch: 16 }, { wch: 12 }, { wch: 14 }, { wch: 8 }];
    XLSX.utils.book_append_sheet(wb, assetWs, '资产账户');

    // 若存在余额调整记录，导出到独立工作表以保持完整还原
    const adjRows = buildAdjustmentExportRows();
    if (adjRows.length > 0) {
        const adjHeaders = ['日期', '类型', '标题', '金额', '账户', '备注'];
        const adjAoa = [adjHeaders, ...adjRows.map(r => adjHeaders.map(h => r[h]))];
        const adjWs = XLSX.utils.aoa_to_sheet(adjAoa);
        adjWs['!cols'] = [{ wch: 12 }, { wch: 8 }, { wch: 14 }, { wch: 12 }, { wch: 14 }, { wch: 24 }];
        XLSX.utils.book_append_sheet(wb, adjWs, '余额调整记录');
    }

    const fileName = `beicai_backup_${getDateStr()}.xlsx`;

    try {
        if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.FileExport) {
            const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
            const base64 = arrayBufferToBase64(wbout);
            await window.Capacitor.Plugins.FileExport.exportBase64({
                data: base64, fileName,
                mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            });
            await showAlert(`备份已保存到：下载/BeiCai/${fileName}`, '导出成功');
            return;
        }
        XLSX.writeFile(wb, fileName);
    } catch (e) {
        console.error('Export Excel error:', e);
        await showAlert('导出失败：' + (e.message || '未知错误'), '错误');
    }
}

// ============ 导出 CSV ============
async function exportAsCsv(scope = 'current') {
    const activeBookId = getActiveBookId();
    const bookId = scope === 'current' ? activeBookId : null;
    const includeBookColumn = scope === 'all';
    const rows = buildExportRows(bookId, includeBookColumn);

    const hasCrossTransfer = rows.some(r => r['转入金额'] !== '' && r['转入金额'] !== undefined);
    const headers = ['日期', '类型', '分类', '金额'];
    if (hasCrossTransfer) headers.push('转入金额');
    headers.push('账户');
    if (includeBookColumn) headers.push('账本');
    headers.push('备注');
    const csvLines = [headers.join(',')];
    rows.forEach(r => {
        const line = headers.map(h => {
            const val = String(r[h] ?? '');
            if (val.includes(',') || val.includes('"') || val.includes('\n')) {
                return '"' + val.replace(/"/g, '""') + '"';
            }
            return val;
        });
        csvLines.push(line.join(','));
    });
    const bom = '\uFEFF';
    const csvContent = bom + csvLines.join('\n');
    const fileName = `beicai_backup_${getDateStr()}.csv`;

    try {
        if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.FileExport) {
            const bytes = new TextEncoder().encode(csvContent);
            const base64 = arrayBufferToBase64(bytes.buffer);
            await window.Capacitor.Plugins.FileExport.exportBase64({ data: base64, fileName, mimeType: 'text/csv' });
            await showAlert(`备份已保存到：下载/BeiCai/${fileName}`, '导出成功');
            return;
        }
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
        downloadBlob(blob, fileName);
    } catch (e) {
        console.error('Export CSV error:', e);
        await showAlert('导出失败：' + (e.message || '未知错误'), '错误');
    }
}

// ============ 导入数据暂存 ============
let pendingImportData = null; // { transactions, accounts?, exchangeRates?, installDate?, skipped?, count }

/** 应用导入数据（覆盖或合并） */
async function applyImportData(mode) {
    if (!pendingImportData) return;
    const data = pendingImportData;
    pendingImportData = null;

    let importResult = { addedTransactions: 0, skippedDuplicates: 0 };
    try {
        const activeBookId = getActiveBookId();
        const timeBase = Date.now();

        // 判断是否为单账本导入：data.ledgers 多个 或 普通交易涉及多个不同 bookId 均视为多账本
        const hasMultipleLedgers = data.ledgers && data.ledgers.length > 1;
        const normalBookIds = data.transactions
            ? new Set(data.transactions.filter(t => !t.isAdjustment).map(t => t.bookId).filter(Boolean))
            : new Set();
        const hasDiverseBookIds = normalBookIds.size > 1;
        const isSingleLedgerImport = !hasMultipleLedgers && !hasDiverseBookIds;

        if (data.transactions) {
            if (isSingleLedgerImport) {
                // 单账本导入：重新生成ID，普通交易全部指派到当前活跃账本；
                // 清空 data.ledgers 避免把源账本名误写入数据库形成空幽灵账本
                data.transactions.forEach((tx, idx) => {
                    tx.id = timeBase + idx;
                    if (!tx.isAdjustment || !tx.bookId) {
                        tx.bookId = activeBookId;
                    }
                });
                data.ledgers = undefined;
                data.overwriteBookIds = [activeBookId];
            } else {
                // 多账本导入：按名称匹配已有账本
                const existingLedgers = loadLedgers();
                const existingNameMap = {};
                existingLedgers.forEach(l => { existingNameMap[l.name] = l.id; });

                const bookIdMapping = {};
                const newLedgers = [];
                const allRemappedLedgers = [];
                const mappedTargetBookIds = [];

                (data.ledgers || []).forEach((importedLedger, i) => {
                    const existingId = existingNameMap[importedLedger.name];
                    if (existingId) {
                        bookIdMapping[importedLedger.id] = existingId;
                        mappedTargetBookIds.push(existingId);
                        if (mode === 'overwrite') {
                            allRemappedLedgers.push({ ...importedLedger, id: existingId });
                        }
                    } else {
                        const newId = `book_${timeBase}_${i}_${Math.random().toString(36).substr(2, 9)}`;
                        bookIdMapping[importedLedger.id] = newId;
                        mappedTargetBookIds.push(newId);
                        const newLedger = {
                            ...importedLedger,
                            id: newId,
                            isDefault: false,
                            createdAt: importedLedger.createdAt || new Date().toISOString()
                        };
                        newLedgers.push(newLedger);
                        allRemappedLedgers.push(newLedger);
                    }
                });

                // 重新生成交易ID并重映射 bookId
                data.transactions.forEach((tx, idx) => {
                    tx.id = timeBase + idx + 10000;
                    if (tx.bookId && bookIdMapping[tx.bookId]) {
                        tx.bookId = bookIdMapping[tx.bookId];
                    } else if (!tx.isAdjustment) {
                        tx.bookId = activeBookId;
                    }
                });

                // 覆盖模式：替换为所有重映射后的账本
                // 合并模式：只添加新创建的账本（已匹配的不需要新增）
                data.ledgers = mode === 'overwrite' ? allRemappedLedgers : newLedgers;
                data.overwriteBookIds = mappedTargetBookIds.length > 0 ? mappedTargetBookIds : [activeBookId];
            }
        }

        // 确保有默认账本（仅多账本导入需要）
        const DEFAULT_LEDGER = {
            id: 'book_default',
            name: '默认账本',
            icon: 'book-outline',
            isDefault: true,
            createdAt: new Date().toISOString()
        };

        if (!isSingleLedgerImport) {
            if (mode === 'overwrite') {
                if (data.ledgers && data.ledgers.length > 0) {
                    if (!data.ledgers.some(l => l.id === 'book_default')) {
                        data.ledgers.push(DEFAULT_LEDGER);
                    }
                } else {
                    data.ledgers = [DEFAULT_LEDGER];
                }
            } else {
                if (!data.ledgers) data.ledgers = [];
                const existingLedgers = loadLedgers();
                const hasDefault = existingLedgers.some(l => l.id === 'book_default') ||
                                   data.ledgers.some(l => l.id === 'book_default');
                if (!hasDefault && existingLedgers.length === 0) {
                    data.ledgers.push(DEFAULT_LEDGER);
                }
            }
        }

        // 调用 store 的批量导入并等待落盘
        importResult = await importAllData(data, mode) || importResult;
    } catch (e) {
        await showAlert('导入出错：' + e.message, '导入失败');
        return;
    }

    refreshMineData();
    window.dispatchEvent(new CustomEvent('data-imported'));
    const accCount = (data.accounts || []).length;
    const summaryParts = [];
    if (mode === 'merge') {
        if (importResult.addedTransactions > 0) summaryParts.push(`新增${importResult.addedTransactions}条记录`);
        if (importResult.skippedDuplicates > 0) summaryParts.push(`跳过${importResult.skippedDuplicates}条重复`);
        if (accCount > 0) summaryParts.push(`同步${accCount}个资产`);
    } else if (data.count > 0 || accCount > 0) {
        if (data.count > 0) summaryParts.push(`${data.count}条记录`);
        if (accCount > 0) summaryParts.push(`${accCount}个资产`);
    }
    const detail = summaryParts.length > 0 ? `（${summaryParts.join('、')}）` : '';

    // 导入后检查存储健康
    const health = checkStorageHealth();
    const warn = health.warning ? '\n\n⚠ ' + health.warning : '';
    await showAlert(`数据导入成功${detail}！${warn}`);
}

// ============ 解析 JSON ============
function parseJsonData(text) {
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    text = text.trim();
    const data = JSON.parse(text);
    if (!data.transactions || !data.accounts) return null;
    return {
        ...data,
        count: data.transactions.length,
        accountCount: data.accounts.length,
        skipped: 0
    };
}

// ============ CSV 行解析（处理引号包裹的字段） ============
export function parseCsvLine(line) {
    const result = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (inQuotes) {
            if (ch === '"') {
                if (i + 1 < line.length && line[i + 1] === '"') {
                    current += '"';
                    i++;
                } else {
                    inQuotes = false;
                }
            } else {
                current += ch;
            }
        } else {
            if (ch === '"') {
                inQuotes = true;
            } else if (ch === ',') {
                result.push(current.trim());
                current = '';
            } else {
                current += ch;
            }
        }
    }
    result.push(current.trim());
    return result;
}

// ============ 解析 Excel 资产账户 Sheet ============
export function parseAssetSheetRows(rows) {
    if (!rows || rows.length === 0) return { accounts: [], nameIdMap: {}, nameCurrencyMap: {} };
    const accs = [];
    const nameIdMap = {};
    const nameCurrencyMap = {};
    const timeBase = Date.now();

    rows.forEach((row, idx) => {
        const name = String(row['资产名称'] || row['名称'] || row['name'] || '').trim();
        if (!name) return;
        const typeLabel = row['资产类型'] || row['类型'] || row['type'] || '银行卡';
        const type = resolveAssetTypeByLabel(typeLabel);
        const rawBal = String(row['当前余额'] ?? row['余额'] ?? row['balance'] ?? '0').replace(/[¥￥,\s]/g, '');
        let balance = parseFloat(rawBal);
        if (isNaN(balance)) balance = 0;
        // 负债账户手工填正数时自动转为负数，导出再导入的负数保持不变
        if (type === 'credit' && balance > 0) {
            balance = -balance;
        }
        const currency = String(row['币种'] || row['currency'] || 'CNY').trim().toUpperCase() || 'CNY';

        const id = `acc_${timeBase}_${idx}`;
        accs.push({
            id,
            name,
            type,
            balance,
            currency,
            icon: resolveAssetIcon(type, name),
            color: '#333333'
        });
        nameIdMap[name] = id;
        nameCurrencyMap[name] = currency;
    });

    return { accounts: accs, nameIdMap, nameCurrencyMap };
}

// ============ 解析 Excel 余额调整记录 Sheet ============
export function parseAdjustmentSheetRows(rows, accIdMap) {
    if (!rows || rows.length === 0) return [];
    const adjTxs = [];
    const timeBase = Date.now() + 50000;
    const defaultBookId = getActiveBookId() || 'book_default';

    rows.forEach((row, idx) => {
        const date = String(row['日期'] || row['date'] || '').trim().replace(/\//g, '-');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
        const typeStr = String(row['类型'] || row['type'] || '');
        const type = (typeStr.includes('调增') || typeStr.includes('收入') || typeStr.toLowerCase() === 'income') ? 'income' : 'expense';
        const title = String(row['标题'] || row['分类'] || '余额调整').trim();
        const rawAmt = String(row['金额'] || row['amount'] || '0').replace(/[¥￥,\s]/g, '');
        const numAmt = Math.abs(parseFloat(rawAmt)) || 0;
        const accName = String(row['账户'] || row['account'] || '').trim();
        const note = String(row['备注'] || row['note'] || '');

        adjTxs.push({
            id: timeBase + idx,
            type,
            title,
            icon: title.includes('手动') ? 'construct-outline' : 'swap-vertical-outline',
            amount: numAmt.toFixed(2),
            date,
            note,
            accountId: accName && accIdMap[accName] ? accIdMap[accName] : null,
            bookId: defaultBookId,
            isAdjustment: true
        });
    });

    return adjTxs;
}

// ============ 解析 Excel/CSV 行数据 ============
export function parseTabularRows(rows, extraAccIdMap = {}, allowEmpty = false, extraAccCurrencyMap = {}) {
    if (!rows || rows.length === 0) {
        return allowEmpty ? { transactions: [], count: 0, skipped: 0, ledgers: [] } : null;
    }

    const catMap = buildCategoryMap();
    const accIdMap = { ...buildAccountIdMap(), ...extraAccIdMap };
    const accCurrencyMap = { ...buildAccountCurrencyMap(), ...extraAccCurrencyMap };

    // 构建账本名称到ID的映射（预览阶段仅收集新账本，不直接写入数据库，避免用户取消导入后残留脏数据）
    const existingLedgers = loadLedgers();
    const ledgerNameMap = {};
    existingLedgers.forEach(l => { ledgerNameMap[l.name] = l.id; });
    const pendingLedgers = [];

    const txs = [];
    let skipped = 0;

    rows.forEach((row, idx) => {
        const date = row['日期'] || row['时间'] || row['date'] || '';
        const typeStr = row['类型'] || row['type'] || '';
        const category = row['分类'] || row['类别'] || row['category'] || '';
        let amount = row['金额'] || row['amount'] || '0';
        const accountName = row['账户'] || row['account'] || '';
        const note = row['备注'] || row['描述'] || row['note'] || '';
        const bookName = String(row['账本'] || row['book'] || '').trim();

        let parsedDate = String(date).trim().replace(/\//g, '-');
        if (/^\d{8}$/.test(parsedDate)) {
            parsedDate = parsedDate.slice(0, 4) + '-' + parsedDate.slice(4, 6) + '-' + parsedDate.slice(6);
        }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(parsedDate)) { skipped++; return; }

        let type = 'expense';
        if (typeStr.includes('转账') || typeStr.toLowerCase() === 'transfer') type = 'transfer';
        else if (typeStr.includes('收入') || typeStr.toLowerCase() === 'income') type = 'income';

        amount = String(amount).replace(/[¥￥,\s]/g, '');
        const numAmount = Math.abs(parseFloat(amount)) || 0;
        if (numAmount === 0) { skipped++; return; }

        const catInfo = catMap[category];
        const icon = type === 'transfer'
            ? 'swap-horizontal-outline'
            : (catInfo ? catInfo.icon : (type === 'income' ? 'wallet-outline' : 'cube-outline'));

        let accountId = null;
        let accountNameSnapshot = '';
        let fromAccountId = null;
        let toAccountId = null;
        let fromAccountName = '';
        let toAccountName = '';
        let fromCurrency = 'CNY';
        let toCurrency = 'CNY';
        if (type === 'transfer' && accountName) {
            const parts = String(accountName).split(/\s*(?:->|→)\s*/);
            if (parts.length >= 2) {
                fromAccountName = parts[0].trim();
                toAccountName = parts[1].trim();
                fromAccountId = accIdMap[fromAccountName] || null;
                toAccountId = accIdMap[toAccountName] || null;
                fromCurrency = accCurrencyMap[fromAccountName] || 'CNY';
                toCurrency = accCurrencyMap[toAccountName] || 'CNY';
            }
        } else if (accountName) {
            const trimmedAccName = String(accountName).trim();
            accountNameSnapshot = trimmedAccName;
            if (accIdMap[trimmedAccName]) accountId = accIdMap[trimmedAccName];
        }

        const rawToAmount = row['转入金额'] ?? row['toAmount'] ?? '';
        const cleanedToAmount = String(rawToAmount).replace(/[¥￥,\s]/g, '');
        const parsedToAmount = cleanedToAmount !== '' ? Math.abs(parseFloat(cleanedToAmount)) : NaN;
        const resolvedToAmount = Number.isFinite(parsedToAmount) && parsedToAmount > 0
            ? parsedToAmount.toFixed(2)
            : numAmount.toFixed(2);

        // 根据账本名称查找账本ID，若不存在则仅在内存中暂存虚拟账本对象，待用户确认导入后落盘
        let bookId = getActiveBookId() || 'book_default';
        if (bookName) {
            if (ledgerNameMap[bookName]) {
                bookId = ledgerNameMap[bookName];
            } else {
                const tempBookId = `book_imp_${Date.now()}_${idx}_${Math.random().toString(36).substr(2, 6)}`;
                pendingLedgers.push({
                    id: tempBookId,
                    name: bookName,
                    icon: 'book-outline',
                    isDefault: false,
                    createdAt: new Date().toISOString()
                });
                ledgerNameMap[bookName] = tempBookId;
                bookId = tempBookId;
            }
        }

        const tx = type === 'transfer'
            ? {
                id: Date.now() + idx,
                type: 'transfer',
                title: '转账',
                icon,
                amount: numAmount.toFixed(2),
                toAmount: resolvedToAmount,
                fromAccountId,
                toAccountId,
                fromAccountName,
                toAccountName,
                fromCurrency,
                toCurrency,
                accountId: null,
                accountName: '',
                date: parsedDate,
                note: note || '',
                bookId
            }
            : {
                id: Date.now() + idx,
                type, title: category || '其他', icon,
                amount: numAmount.toFixed(2),
                date: parsedDate, note: note || '',
                accountId,
                accountName: accountNameSnapshot,
                bookId
            };
        txs.push(tx);
    });

    if (txs.length === 0) {
        return allowEmpty ? { transactions: [], count: 0, skipped, ledgers: [] } : null;
    }

    // 收集交易所属的账本列表（已有账本 + 暂存待创建账本）
    const distinctBookIds = [...new Set(txs.map(t => t.bookId).filter(Boolean))];
    const allCandidateLedgers = [...existingLedgers, ...pendingLedgers];
    const usedLedgers = allCandidateLedgers.filter(l => distinctBookIds.includes(l.id));

    return { transactions: txs, count: txs.length, skipped, ledgers: usedLedgers };
}

// ============ 事件绑定 ============

function setupMineEvents() {
    // 初始化账本管理弹窗
    setupLedgerModal();

    // 初始化头像裁剪
    initAvatarCrop((dataUrl) => {
        pendingAvatar = dataUrl;
        const preview = document.getElementById('avatarPreview');
        if (preview) {
            preview.innerHTML = `<img src="${dataUrl}" style="width: 100%; height: 100%; object-fit: cover; border-radius: 50%;">`;
        }
    });

    // Profile Edit
    const profileModal = document.getElementById('profileModal');
    const editProfileBtn = document.getElementById('editProfileBtn');

    if (editProfileBtn && profileModal) {
        editProfileBtn.onclick = () => {
            const profile = getUserProfile();
            pendingAvatar = null;

            const preview = document.getElementById('avatarPreview');
            if (preview) {
                if (isImageDataUrl(profile.avatar)) {
                    preview.innerHTML = `<img src="${profile.avatar}" style="width: 100%; height: 100%; object-fit: cover; border-radius: 50%;">`;
                } else {
                    preview.innerHTML = profile.avatar || '😊';
                }
            }

            document.getElementById('nameInput').value = profile.name;
            document.getElementById('sloganInput').value = profile.slogan;
            profileModal.classList.add('active');
        };

        document.getElementById('closeProfileModal').onclick = () => {
            profileModal.classList.remove('active');
        };

        document.getElementById('saveProfileBtn').onclick = async () => {
            const profile = getUserProfile();
            const avatar = pendingAvatar || profile.avatar || '😊';
            const name = document.getElementById('nameInput').value.trim() || '极简达人';
            const slogan = document.getElementById('sloganInput').value.trim() || '简单记账，掌控生活';

            if (!saveUserProfile({ avatar, name, slogan })) {
                await showAlert('保存失败：存储空间不足。请尝试使用较小的头像图片。', '存储已满');
                return;
            }
            profileModal.classList.remove('active');
            pendingAvatar = null;
            refreshMineData();
        };
    }

    // Export Data - 打开格式选择弹窗
    const exportBtn = document.getElementById('exportDataBtn');
    const exportFormatModal = document.getElementById('exportFormatModal');
    if (exportBtn && exportFormatModal) {
        let exportScope = 'current'; // 默认导出当前账本

        exportBtn.onclick = () => {
            // 重置范围选择器
            exportScope = 'current';
            exportFormatModal.querySelectorAll('.scope-option').forEach(opt => {
                opt.classList.toggle('active', opt.dataset.scope === 'current');
            });
            exportFormatModal.classList.add('active');
        };

        document.getElementById('closeExportFormatModal').onclick = () => {
            exportFormatModal.classList.remove('active');
        };

        exportFormatModal.onclick = (e) => {
            if (e.target === exportFormatModal) {
                exportFormatModal.classList.remove('active');
            }
        };

        // 范围选择器事件
        exportFormatModal.querySelectorAll('.scope-option').forEach(opt => {
            opt.onclick = () => {
                exportScope = opt.dataset.scope;
                exportFormatModal.querySelectorAll('.scope-option').forEach(o => {
                    o.classList.toggle('active', o.dataset.scope === exportScope);
                });
            };
        });

        // 格式选择事件
        exportFormatModal.querySelectorAll('.export-format-option').forEach(opt => {
            opt.onclick = async () => {
                const format = opt.dataset.format;
                exportFormatModal.classList.remove('active');
                if (format === 'json') await exportAsJson(exportScope);
                else if (format === 'xlsx') await exportAsExcel(exportScope);
                else if (format === 'csv') await exportAsCsv(exportScope);
            };
        });
    }

    // Import Data - 解析文件后弹出导入方式选择
    const importInput = document.getElementById('importFileInput');
    const importBtn = document.getElementById('importDataBtn');
    const importModeModal = document.getElementById('importModeModal');

    if (importBtn && importInput && importModeModal) {
        importBtn.onclick = () => {
            importInput.click();
        };

        // 解析文件并暂存，然后弹出导入方式选择
        importInput.onchange = async (e) => {
            const file = e.target.files[0];
            if (!file) return;
            importInput.value = '';

            const ext = file.name.split('.').pop().toLowerCase();

            try {
                if (ext === 'json') {
                    const reader = new FileReader();
                    reader.onload = async (event) => {
                        try {
                            const parsed = parseJsonData(event.target.result);
                            if (!parsed) { await showAlert('导入文件格式不正确，缺少关键数据节点。'); return; }
                            pendingImportData = parsed;
                            const count = parsed.count || 0;
                            const accCount = parsed.accountCount || 0;
                            document.querySelector('#importModeModal .dialog-title').textContent =
                                `解析到 ${count} 条记录、${accCount} 个资产，选择导入方式`;
                            importModeModal.classList.add('active');
                        } catch (err) { await showAlert('解析出错：' + err.message, '导入失败'); }
                    };
                    reader.readAsText(file, 'utf-8');
                } else if (ext === 'xlsx' || ext === 'xls') {
                    const reader = new FileReader();
                    reader.onload = async (event) => {
                        try {
                            const wb = XLSX.read(new Uint8Array(event.target.result), { type: 'array' });
                            const assetSheet = wb.Sheets['资产账户'];
                            const assetRows = assetSheet ? XLSX.utils.sheet_to_json(assetSheet) : [];
                            const { accounts: parsedAccounts, nameIdMap: parsedAccIdMap, nameCurrencyMap: parsedAccCurrencyMap } = parseAssetSheetRows(assetRows);

                            const ws = wb.Sheets['记账明细'] || wb.Sheets[wb.SheetNames[0]];
                            const rows = ws ? XLSX.utils.sheet_to_json(ws) : [];
                            const parsed = parseTabularRows(rows, parsedAccIdMap, parsedAccounts.length > 0, parsedAccCurrencyMap);

                            const adjSheet = wb.Sheets['余额调整记录'];
                            const adjRows = adjSheet ? XLSX.utils.sheet_to_json(adjSheet) : [];
                            const combinedAccIdMap = { ...buildAccountIdMap(), ...parsedAccIdMap };
                            const parsedAdjs = parseAdjustmentSheetRows(adjRows, combinedAccIdMap);

                            if (!parsed && parsedAccounts.length === 0 && parsedAdjs.length === 0) {
                                await showAlert('未能解析出有效记录或资产数据，请检查文件格式。');
                                return;
                            }

                            const finalData = parsed || { transactions: [], count: 0, skipped: 0, ledgers: [] };
                            if (parsedAdjs.length > 0) {
                                finalData.transactions = [...finalData.transactions, ...parsedAdjs];
                            }
                            if (parsedAccounts.length > 0) {
                                finalData.accounts = parsedAccounts;
                            }

                            pendingImportData = finalData;
                            let title = `解析到 ${finalData.count} 条记录`;
                            if (parsedAccounts.length > 0) title += `、${parsedAccounts.length} 个资产`;
                            if (finalData.skipped > 0) title += `，跳过${finalData.skipped}条异常`;
                            document.querySelector('#importModeModal .dialog-title').textContent = title + '，选择导入方式';
                            importModeModal.classList.add('active');
                        } catch (err) { await showAlert('解析出错：' + err.message, '导入失败'); }
                    };
                    reader.readAsArrayBuffer(file);
                } else if (ext === 'csv') {
                    const reader = new FileReader();
                    reader.onload = async (event) => {
                        try {
                            let text = event.target.result;
                            if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
                            // 手动解析 CSV，避免 SheetJS 对 BOM 和编码的兼容问题
                            const lines = text.trim().split(/\r?\n/).filter(l => l.trim());
                            if (lines.length < 2) { await showAlert('文件中没有找到数据。'); return; }
                            const headers = parseCsvLine(lines[0]);
                            const rows = [];
                            for (let i = 1; i < lines.length; i++) {
                                const vals = parseCsvLine(lines[i]);
                                const row = {};
                                headers.forEach((h, idx) => { row[h] = vals[idx] || ''; });
                                rows.push(row);
                            }
                            const parsed = parseTabularRows(rows);
                            if (!parsed) { await showAlert('未能解析出有效交易记录，请检查文件格式。'); return; }
                            pendingImportData = parsed;
                            let title = `解析到 ${parsed.count} 条记录`;
                            if (parsed.skipped > 0) title += `，跳过${parsed.skipped}条异常`;
                            document.querySelector('#importModeModal .dialog-title').textContent = title + '，选择导入方式';
                            importModeModal.classList.add('active');
                        } catch (err) { await showAlert('解析出错：' + err.message, '导入失败'); }
                    };
                    reader.readAsText(file, 'utf-8');
                } else {
                    await showAlert('不支持的文件格式，请选择 .json、.xlsx 或 .csv 文件。', '格式错误');
                }
            } catch (err) {
                await showAlert('导入出错：' + err.message, '导入失败');
            }
        };

        // 导入方式选择弹窗事件
        document.getElementById('closeImportModeModal').onclick = () => {
            importModeModal.classList.remove('active');
            pendingImportData = null;
        };

        importModeModal.onclick = (e) => {
            if (e.target === importModeModal) {
                importModeModal.classList.remove('active');
                pendingImportData = null;
            }
        };

        importModeModal.querySelectorAll('.export-format-option').forEach(opt => {
            opt.onclick = async () => {
                const mode = opt.dataset.mode;
                importModeModal.classList.remove('active');
                await applyImportData(mode);
            };
        });
    }

    // Exchange Rate Modal
    const modal = document.getElementById('exchangeRateModal');
    const usdInput = document.getElementById('usdRateInput');
    const hkdInput = document.getElementById('hkdRateInput');
    const statusText = document.getElementById('rateUpdateStatus');
    const exchangeRateBtn = document.getElementById('exchangeRateBtn');

    if (exchangeRateBtn && modal) {
        exchangeRateBtn.onclick = () => {
            const rates = getExchangeRates();
            usdInput.value = (rates.USD || 0).toFixed(4);
            hkdInput.value = (rates.HKD || 0).toFixed(4);
            statusText.textContent = '';
            modal.classList.add('active');
        };

        document.getElementById('closeExchangeRateModal').onclick = () => {
            modal.classList.remove('active');
        };

        document.getElementById('autoUpdateRateBtn').onclick = async () => {
            statusText.textContent = '正在获取最新汇率...';
            statusText.style.color = '#666';
            try {
                const res = await fetch('https://open.er-api.com/v6/latest/CNY');
                const data = await res.json();
                if (data && data.rates) {
                    if (data.rates.USD) usdInput.value = (1 / data.rates.USD).toFixed(4);
                    if (data.rates.HKD) hkdInput.value = (1 / data.rates.HKD).toFixed(4);
                    statusText.textContent = '获取成功！请点击保存生效。';
                    statusText.style.color = 'green';
                } else {
                    throw new Error('API format error');
                }
            } catch (e) {
                statusText.textContent = '获取失败，请检查网络或稍后重试。';
                statusText.style.color = 'red';
            }
        };

        document.getElementById('saveExchangeRateBtn').onclick = async () => {
            const u = parseFloat(usdInput.value);
            const h = parseFloat(hkdInput.value);
            if (isNaN(u) || isNaN(h) || u <= 0 || h <= 0) {
                await showAlert('请输入有效的正数汇率。');
                return;
            }

            const currentRates = getExchangeRates();
            currentRates.USD = u;
            currentRates.HKD = h;
            saveExchangeRates(currentRates);

            modal.classList.remove('active');
            refreshMineData();

            const confirmed = await showConfirm('汇率已保存。是否立即刷新应用以更新所有资产估算汇总？');
            if (confirmed) {
                location.reload();
            }
        };
    }

    // Dashang Modal
    const dashangModal = document.getElementById('dashangModal');
    const dashangBtn = document.getElementById('dashangBtn');

    if (dashangBtn && dashangModal) {
        dashangBtn.onclick = () => {
            dashangModal.classList.add('active');
        };

        document.getElementById('closeDashangModal').onclick = () => {
            dashangModal.classList.remove('active');
        };

        dashangModal.onclick = (e) => {
            if (e.target === dashangModal) {
                dashangModal.classList.remove('active');
            }
        };
    }

    // 前台服务开关 (仅安卓平台显示)
    const fgToggle = document.getElementById('foregroundToggle');
    const fgSwitch = document.getElementById('foregroundSwitch');
    if (fgToggle && fgSwitch) {
        // 仅在安卓平台显示
        if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Foreground) {
            fgToggle.style.display = 'flex';

            // 读取用户设置
            fgSwitch.checked = !isFgServiceDisabled();

            // 切换事件
            fgSwitch.onchange = async () => {
                const enabled = fgSwitch.checked;
                if (enabled) {
                    setFgServiceDisabled(false);
                    await window.Capacitor.Plugins.Foreground.start({
                        title: '贝才',
                        content: '记账服务运行中'
                    });
                } else {
                    setFgServiceDisabled(true);
                    await window.Capacitor.Plugins.Foreground.stop();
                }
                // 更新 AI 记开关状态
                updateAiToggleState();
            };
        }
    }

    // AI 记开关 (仅安卓平台显示，依赖后台常驻)
    const aiToggle = document.getElementById('aiToggle');
    const aiSwitch = document.getElementById('aiSwitch');
    if (aiToggle && aiSwitch) {
        if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Foreground) {
            aiToggle.style.display = 'flex';

            // 读取用户设置
            aiSwitch.checked = isAiEnabled();

            // 根据后台常驻状态设置可用性
            updateAiToggleState();

            // 切换事件
            aiSwitch.onchange = async () => {
                if (aiSwitch.disabled) return;
                const enabled = aiSwitch.checked;
                setAiEnabled(enabled);
                // 更新通知内容
                await window.Capacitor.Plugins.Foreground.updateNotification({
                    showAi: enabled
                });
                // 更新引导区域显示
                updateAiGuideSection();
            };
        }
    }

    // 更新 AI 自动记账引擎摘要并绑定全平台配置弹窗
    updateAiGuideSection();
}

let aiGuideEventsBound = false;
let modelProgressListenerBound = false;

function formatBytesMB(bytes) {
    if (!bytes || bytes <= 0) return '0 MB';
    const mb = bytes / (1024 * 1024);
    return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
}

function readAiConfigFromModal() {
    const modeChip = document.querySelector('#aiEngineModeGroup .ai-chip.active');
    const backendChip = document.querySelector('#aiLocalBackendGroup .ai-chip.active');
    const cloudProviderChip = document.querySelector('#aiCloudPresetGroup .ai-chip.active');
    const presetKey = cloudProviderChip ? cloudProviderChip.dataset.preset : null;
    const baseUrl = (document.getElementById('aiCloudBaseUrlInput')?.value || '').trim();
    const detectedProvider = presetKey && CLOUD_PROVIDER_PRESETS[presetKey]
        ? CLOUD_PROVIDER_PRESETS[presetKey].provider
        : (baseUrl.includes('googleapis.com') ? 'gemini' : 'openai');

    return {
        engineMode: modeChip ? modeChip.dataset.mode : 'hybrid',
        confidenceThreshold: 0.75,
        local: {
            enabled: !!document.getElementById('aiLocalEnabledSwitch')?.checked,
            backend: backendChip ? backendChip.dataset.backend : 'gpu',
            visionEnabled: !!document.getElementById('aiLocalVisionSwitch')?.checked,
            modelUrl: (document.getElementById('aiLocalModelUrlInput')?.value || '').trim()
        },
        cloud: {
            enabled: !!document.getElementById('aiCloudEnabledSwitch')?.checked,
            provider: detectedProvider,
            baseUrl: baseUrl || 'https://generativelanguage.googleapis.com',
            apiKey: (document.getElementById('aiCloudApiKeyInput')?.value || '').trim(),
            model: (document.getElementById('aiCloudModelInput')?.value || '').trim() || 'gemini-2.5-flash',
            sendImage: !!document.getElementById('aiCloudSendImageSwitch')?.checked
        }
    };
}

function populateAiConfigModal(cfg) {
    document.querySelectorAll('#aiEngineModeGroup .ai-chip').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.mode === cfg.engineMode);
    });

    const localEnabledEl = document.getElementById('aiLocalEnabledSwitch');
    if (localEnabledEl) localEnabledEl.checked = !!cfg.local?.enabled;
    document.querySelectorAll('#aiLocalBackendGroup .ai-chip').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.backend === (cfg.local?.backend || 'gpu'));
    });
    const localVisionEl = document.getElementById('aiLocalVisionSwitch');
    if (localVisionEl) localVisionEl.checked = !!cfg.local?.visionEnabled;
    const localUrlEl = document.getElementById('aiLocalModelUrlInput');
    const savedModelUrl = cfg.local?.modelUrl || '';
    const matchedLocalPreset = Object.values(LOCAL_MODEL_PRESETS).find(p => p.url === savedModelUrl) || LOCAL_MODEL_PRESETS.gemma3_1b;
    if (localUrlEl) localUrlEl.value = savedModelUrl || matchedLocalPreset.url;
    document.querySelectorAll('#aiLocalPresetGroup .ai-chip').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.model === matchedLocalPreset.id);
    });
    const presetDescEl = document.getElementById('aiLocalPresetDesc');
    if (presetDescEl) {
        presetDescEl.textContent = `${matchedLocalPreset.label} · ${matchedLocalPreset.sizeLabel} · ${matchedLocalPreset.desc}`;
    }
    const webDlBtn = document.getElementById('aiWebDownloadModelBtn');
    if (webDlBtn) {
        webDlBtn.href = matchedLocalPreset.url;
        webDlBtn.textContent = `浏览器下载 ${matchedLocalPreset.label}（${matchedLocalPreset.sizeLabel}）`;
    }

    const cloudEnabledEl = document.getElementById('aiCloudEnabledSwitch');
    if (cloudEnabledEl) cloudEnabledEl.checked = !!cfg.cloud?.enabled;
    const cloudBaseUrlEl = document.getElementById('aiCloudBaseUrlInput');
    if (cloudBaseUrlEl) cloudBaseUrlEl.value = cfg.cloud?.baseUrl || '';
    const cloudApiKeyEl = document.getElementById('aiCloudApiKeyInput');
    if (cloudApiKeyEl) cloudApiKeyEl.value = cfg.cloud?.apiKey || '';
    const cloudModelEl = document.getElementById('aiCloudModelInput');
    if (cloudModelEl) cloudModelEl.value = cfg.cloud?.model || '';
    const cloudSendImgEl = document.getElementById('aiCloudSendImageSwitch');
    if (cloudSendImgEl) cloudSendImgEl.checked = cfg.cloud?.sendImage !== false;

    const matchedPreset = Object.entries(CLOUD_PROVIDER_PRESETS).find(([, p]) =>
        (cfg.cloud?.baseUrl || '').startsWith(p.baseUrl.replace(/\/v1$/, ''))
    );
    document.querySelectorAll('#aiCloudPresetGroup .ai-chip').forEach(btn => {
        btn.classList.toggle('active', matchedPreset ? btn.dataset.preset === matchedPreset[0] : (cfg.cloud?.provider === 'gemini' && btn.dataset.preset === 'gemini'));
    });

    const summaryEl = document.getElementById('aiEngineModeSummary');
    if (summaryEl) summaryEl.textContent = getEngineModeLabel(cfg.engineMode);
}

async function refreshLocalModelStatusUI() {
    const statusBox = document.getElementById('aiLocalModelStatus');
    const plugin = window.Capacitor?.Plugins?.AutoBook;
    if (!statusBox || !plugin || typeof plugin.getLocalModelStatus !== 'function') return;
    try {
        const status = await plugin.getLocalModelStatus();
        if (status && status.installed) {
            const visionTag = status.supportsVisionHint ? ' · 支持视觉' : ' · 文本模型';
            statusBox.textContent = `已安装：${status.fileName}（${formatBytesMB(status.sizeBytes)}${visionTag}）`;
        } else {
            statusBox.textContent = '模型状态：未安装（可导入本地 .task / .litertlm 模型或粘贴直链下载）';
        }
    } catch (e) {
        statusBox.textContent = '模型状态：获取失败';
    }
}

/**
 * 更新「自动记账与 AI 识别」入口与三路线配置弹窗（全平台可用）
 */
export async function updateAiGuideSection() {
    const header = document.getElementById('aiGuideHeader');
    const modal = document.getElementById('aiGuideModal');
    if (!header) return;

    const isNativeAndroid = !!(window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.AutoBook);
    const cfg = getAiBookConfig();

    header.style.display = 'flex';
    header.style.opacity = '1';
    header.style.pointerEvents = 'auto';
    const summaryEl = document.getElementById('aiEngineModeSummary');
    if (summaryEl) summaryEl.textContent = getEngineModeLabel(cfg.engineMode);

    // 区分安卓原生与 Web 环境显示
    const permSection = document.getElementById('aiAndroidPermSection');
    const webPermNotice = document.getElementById('aiWebPermNotice');
    const localPanel = document.getElementById('aiLocalAndroidPanel');
    const localWebNotice = document.getElementById('aiLocalWebNotice');
    const localSwitchWrap = document.getElementById('aiLocalSwitchWrap');
    if (permSection) permSection.style.display = isNativeAndroid ? 'block' : 'none';
    if (webPermNotice) webPermNotice.style.display = isNativeAndroid ? 'none' : 'block';
    if (localPanel) localPanel.style.display = isNativeAndroid ? 'block' : 'none';
    if (localWebNotice) localWebNotice.style.display = isNativeAndroid ? 'none' : 'block';
    if (localSwitchWrap) localSwitchWrap.style.display = isNativeAndroid ? 'inline-block' : 'none';

    if (aiGuideEventsBound) return;
    aiGuideEventsBound = true;

    const localFeedback = document.getElementById('aiLocalFeedback');
    const cloudFeedback = document.getElementById('aiCloudFeedback');
    const progressWrap = document.getElementById('aiModelProgressWrap');
    const progressBar = document.getElementById('aiModelProgressBar');
    const progressText = document.getElementById('aiModelProgressText');
    const cancelDownloadBtn = document.getElementById('aiCancelDownloadBtn');
    const downloadBtn = document.getElementById('aiDownloadModelBtn');

    header.onclick = () => {
        populateAiConfigModal(getAiBookConfig());
        if (localFeedback) localFeedback.textContent = '';
        if (cloudFeedback) cloudFeedback.textContent = '';
        if (modal) modal.classList.add('active');
        if (isNativeAndroid) {
            updateGuideAccessibilityStatus();
            refreshLocalModelStatusUI();
        }
    };

    const closeBtn = document.getElementById('closeAiGuideModal');
    if (closeBtn) closeBtn.onclick = () => { modal.classList.remove('active'); };
    if (modal) {
        modal.onclick = (e) => {
            if (e.target === modal) modal.classList.remove('active');
        };
    }

    // 引擎模式单选
    document.querySelectorAll('#aiEngineModeGroup .ai-chip').forEach(btn => {
        btn.onclick = () => {
            document.querySelectorAll('#aiEngineModeGroup .ai-chip').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
        };
    });

    // 端侧推理后端单选
    document.querySelectorAll('#aiLocalBackendGroup .ai-chip').forEach(btn => {
        btn.onclick = () => {
            document.querySelectorAll('#aiLocalBackendGroup .ai-chip').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
        };
    });

    // 端侧推荐模型预设（魔搭社区直连）
    document.querySelectorAll('#aiLocalPresetGroup .ai-chip').forEach(btn => {
        btn.onclick = () => {
            const preset = LOCAL_MODEL_PRESETS[btn.dataset.model];
            if (!preset) return;
            document.querySelectorAll('#aiLocalPresetGroup .ai-chip').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            const descEl = document.getElementById('aiLocalPresetDesc');
            if (descEl) descEl.textContent = `${preset.label} · ${preset.sizeLabel} · ${preset.desc}`;
            const urlInput = document.getElementById('aiLocalModelUrlInput');
            if (urlInput) urlInput.value = preset.url;
            const visionSwitch = document.getElementById('aiLocalVisionSwitch');
            if (visionSwitch) visionSwitch.checked = !!preset.vision;
            const webDlBtn = document.getElementById('aiWebDownloadModelBtn');
            if (webDlBtn) {
                webDlBtn.href = preset.url;
                webDlBtn.textContent = `浏览器下载 ${preset.label}（${preset.sizeLabel}）`;
            }
        };
    });

    // 云端预设快速填充
    document.querySelectorAll('#aiCloudPresetGroup .ai-chip').forEach(btn => {
        btn.onclick = () => {
            const preset = CLOUD_PROVIDER_PRESETS[btn.dataset.preset];
            if (!preset) return;
            document.querySelectorAll('#aiCloudPresetGroup .ai-chip').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            document.getElementById('aiCloudBaseUrlInput').value = preset.baseUrl;
            document.getElementById('aiCloudModelInput').value = preset.model;
            document.getElementById('aiCloudSendImageSwitch').checked = preset.sendImage;
        };
    });

    // API Key 显隐切换
    const toggleKeyBtn = document.getElementById('aiToggleKeyBtn');
    const keyInput = document.getElementById('aiCloudApiKeyInput');
    if (toggleKeyBtn && keyInput) {
        toggleKeyBtn.onclick = () => {
            const isPwd = keyInput.type === 'password';
            keyInput.type = isPwd ? 'text' : 'password';
            toggleKeyBtn.innerHTML = `<ion-icon name="${isPwd ? 'eye-off-outline' : 'eye-outline'}"></ion-icon>`;
        };
    }

    // 云端连接测试
    const testCloudBtn = document.getElementById('aiTestCloudBtn');
    if (testCloudBtn) {
        testCloudBtn.onclick = async () => {
            const cfgNow = readAiConfigFromModal();
            testCloudBtn.disabled = true;
            if (cloudFeedback) {
                cloudFeedback.style.color = '#666';
                cloudFeedback.textContent = '正在测试连接...';
            }
            const res = await testCloudConnection(cfgNow);
            testCloudBtn.disabled = false;
            if (cloudFeedback) {
                cloudFeedback.style.color = res.ok ? '#1a7f37' : '#d1242f';
                cloudFeedback.textContent = res.message || (res.ok ? '连接成功' : '连接失败');
            }
        };
    }

    // 保存三路线配置
    const saveBtn = document.getElementById('saveAiBookConfigBtn');
    if (saveBtn) {
        saveBtn.onclick = async () => {
            const nextCfg = readAiConfigFromModal();
            await saveAiBookConfig(nextCfg);
            await syncAiConfigToNative(nextCfg);
            const sumEl = document.getElementById('aiEngineModeSummary');
            if (sumEl) sumEl.textContent = getEngineModeLabel(nextCfg.engineMode);
            if (modal) modal.classList.remove('active');
            await showAlert('AI 自动记账配置已保存。API Key 仅保留在本机，不会随备份导出。', '已保存');
        };
    }

    // 安卓原生权限与模型管理事件
    if (isNativeAndroid) {
        const plugin = window.Capacitor.Plugins.AutoBook;
        if (!modelProgressListenerBound && typeof plugin.addListener === 'function') {
            modelProgressListenerBound = true;
            plugin.addListener('modelDownloadProgress', (evt) => {
                if (progressWrap) progressWrap.style.display = 'block';
                const pct = evt.percent >= 0 ? evt.percent : 0;
                if (progressBar) progressBar.style.width = `${pct}%`;
                if (progressText) {
                    const label = evt.phase === 'import' ? '正在导入' : '正在下载';
                    progressText.textContent = evt.total > 0
                        ? `${label} ${pct}%（${formatBytesMB(evt.loaded)} / ${formatBytesMB(evt.total)}）`
                        : `${label} ${formatBytesMB(evt.loaded)}...`;
                }
            });
        }

        const importModelBtn = document.getElementById('aiImportModelBtn');
        if (importModelBtn) {
            importModelBtn.onclick = async () => {
                importModelBtn.disabled = true;
                if (localFeedback) localFeedback.textContent = '请选择 .task / .litertlm / .bin 模型文件...';
                try {
                    const res = await plugin.importLocalModel();
                    if (progressWrap) progressWrap.style.display = 'none';
                    if (res && res.success) {
                        await refreshLocalModelStatusUI();
                        if (localFeedback) {
                            localFeedback.style.color = '#1a7f37';
                            localFeedback.textContent = `导入成功：${res.fileName}`;
                        }
                    } else if (!res?.cancelled && localFeedback) {
                        localFeedback.style.color = '#d1242f';
                        localFeedback.textContent = res?.message || '导入失败';
                    }
                } catch (e) {
                    if (localFeedback) {
                        localFeedback.style.color = '#d1242f';
                        localFeedback.textContent = `导入异常：${e.message}`;
                    }
                } finally {
                    importModelBtn.disabled = false;
                }
            };
        }

        if (downloadBtn) {
            downloadBtn.onclick = async () => {
                const url = (document.getElementById('aiLocalModelUrlInput')?.value || '').trim();
                if (!url) {
                    await showAlert('请先粘贴有效的 Gemma .task / .litertlm 模型直链。');
                    return;
                }
                downloadBtn.disabled = true;
                if (cancelDownloadBtn) cancelDownloadBtn.style.display = 'inline-block';
                if (progressWrap) progressWrap.style.display = 'block';
                if (localFeedback) {
                    localFeedback.style.color = '#666';
                    localFeedback.textContent = '开始下载模型...';
                }
                try {
                    const activePresetBtn = document.querySelector('#aiLocalPresetGroup .ai-chip.active');
                    const activePreset = activePresetBtn ? LOCAL_MODEL_PRESETS[activePresetBtn.dataset.model] : null;
                    const fileName = (activePreset && activePreset.url === url) ? activePreset.fileName : '';
                    const res = await plugin.downloadLocalModel({ url, fileName });
                    if (res && res.success) {
                        await refreshLocalModelStatusUI();
                        if (localFeedback) {
                            localFeedback.style.color = '#1a7f37';
                            localFeedback.textContent = `下载完成：${res.fileName}`;
                        }
                    } else if (localFeedback) {
                        localFeedback.style.color = '#d1242f';
                        localFeedback.textContent = res?.message || '下载失败';
                    }
                } finally {
                    downloadBtn.disabled = false;
                    if (cancelDownloadBtn) cancelDownloadBtn.style.display = 'none';
                    if (progressWrap) progressWrap.style.display = 'none';
                }
            };
        }

        if (cancelDownloadBtn) {
            cancelDownloadBtn.onclick = async () => {
                await plugin.cancelModelDownload();
            };
        }

        const deleteModelBtn = document.getElementById('aiDeleteModelBtn');
        if (deleteModelBtn) {
            deleteModelBtn.onclick = async () => {
                const confirmed = await showConfirm('确定删除已安装的本地 Gemma 模型文件以释放存储空间吗？');
                if (!confirmed) return;
                await plugin.deleteLocalModel();
                await refreshLocalModelStatusUI();
                if (localFeedback) {
                    localFeedback.style.color = '#666';
                    localFeedback.textContent = '已删除本地模型文件';
                }
            };
        }

        const testLocalBtn = document.getElementById('aiTestLocalModelBtn');
        if (testLocalBtn) {
            testLocalBtn.onclick = async () => {
                testLocalBtn.disabled = true;
                if (localFeedback) {
                    localFeedback.style.color = '#666';
                    localFeedback.textContent = '正在加载模型并运行示例推理（首次较慢）...';
                }
                try {
                    await syncAiConfigToNative(readAiConfigFromModal());
                    const res = await plugin.testLocalModel();
                    if (res && res.success) {
                        const p = res.parsed || {};
                        if (localFeedback) {
                            localFeedback.style.color = '#1a7f37';
                            localFeedback.textContent = `测试成功（${res.latencyMs}ms）：${p.category || ''} ¥${p.amount || ''} · ${p.merchant || ''} · ${p.paymentMethod || ''}`;
                        }
                    } else if (localFeedback) {
                        localFeedback.style.color = '#d1242f';
                        localFeedback.textContent = res?.message || '本地模型测试失败';
                    }
                } finally {
                    testLocalBtn.disabled = false;
                }
            };
        }
    }

    // 权限跳转按钮
    const accEl = document.getElementById('guideAccessibility');
    if (accEl) {
        accEl.onclick = async () => {
            if (modal) modal.classList.remove('active');
            if (window.Capacitor?.Plugins?.AutoBook) {
                try { await window.Capacitor.Plugins.AutoBook.openAccessibilitySettings(); } catch (e) {}
            }
        };
    }

    const autoStartEl = document.getElementById('guideAutoStart');
    if (autoStartEl) {
        autoStartEl.onclick = async () => {
            if (window.Capacitor?.Plugins?.AutoBook) {
                try { await window.Capacitor.Plugins.AutoBook.openAppSettings(); } catch (e) {}
            }
        };
    }

    const appManageEl = document.getElementById('guideAppManage');
    if (appManageEl) {
        appManageEl.onclick = async () => {
            if (window.Capacitor?.Plugins?.AutoBook) {
                try { await window.Capacitor.Plugins.AutoBook.openAppSettings(); } catch (e) {}
            }
        };
    }
}

/** 更新弹窗中无障碍权限的状态 */
async function updateGuideAccessibilityStatus() {
    if (!window.Capacitor?.Plugins?.AutoBook) return;
    try {
        const result = await window.Capacitor.Plugins.AutoBook.checkAccessibility();
        const guideAccIcon = document.getElementById('guideAccIcon');
        const guideAccAction = document.getElementById('guideAccAction');
        if (result.enabled) {
            guideAccIcon.style.color = '#4CAF50';
            guideAccAction.textContent = '已开启';
            guideAccAction.style.color = '#4CAF50';
        } else {
            guideAccIcon.style.color = '#f44336';
            guideAccAction.textContent = '未开启';
            guideAccAction.style.color = '#f44336';
        }
    } catch (e) {}
}

/**
 * 更新 AI 记开关的可用状态
 */
function updateAiToggleState() {
    const aiSwitch = document.getElementById('aiSwitch');
    const aiToggle = document.getElementById('aiToggle');
    if (!aiSwitch || !aiToggle) return;

    const isDisabled = isFgServiceDisabled();
    aiSwitch.disabled = isDisabled;
    aiToggle.style.opacity = isDisabled ? '0.5' : '1';

    if (isDisabled && aiSwitch.checked) {
        aiSwitch.checked = false;
        setAiEnabled(false);
    }
    updateAiGuideSection();
}

// ==================== 账本管理 ====================

let editingLedgerId = null; // 当前正在编辑的账本 ID
let migrateSourceId = null; // 待迁移的源账本 ID
let migrateTargetId = null; // 迁移目标账本 ID

/** 更新当前账本名称显示 */
function updateActiveBookName() {
    const activeBook = getActiveBook();
    const nameEl = document.getElementById('activeBookName');
    if (nameEl && activeBook) {
        nameEl.textContent = activeBook.name;
    }
}

/** 渲染账本列表 */
function renderLedgerList() {
    const ledgers = loadLedgers();
    const activeBookId = getActiveBookId();
    const listEl = document.getElementById('ledgerList');
    if (!listEl) return;

    listEl.innerHTML = ledgers.map(ledger => {
        const stats = getLedgerStats(ledger.id);
        const isActive = ledger.id === activeBookId;
        const isDefault = ledger.isDefault;
        const canDelete = ledgers.length > 1;

        return `
            <div class="ledger-list-item ${isActive ? 'active' : ''}" data-book-id="${escapeHtml(ledger.id)}">
                <div class="ledger-icon">
                    <ion-icon name="${escapeHtml(ledger.icon || 'book-outline')}"></ion-icon>
                </div>
                <div class="ledger-info">
                    <div class="ledger-name">${escapeHtml(ledger.name)}</div>
                    <div class="ledger-stats">${stats.txCount} 条记录</div>
                </div>
                ${isActive ? '<div class="ledger-badge">当前</div>' : ''}
                ${isDefault ? '<div class="ledger-badge" style="background:#666;">默认</div>' : ''}
                <div class="ledger-actions">
                    <button class="ledger-action-btn" data-action="edit" data-book-id="${escapeHtml(ledger.id)}" title="编辑">
                        <ion-icon name="create-outline"></ion-icon>
                    </button>
                    ${canDelete ? `
                        <button class="ledger-action-btn" data-action="delete" data-book-id="${escapeHtml(ledger.id)}" title="删除">
                            <ion-icon name="trash-outline"></ion-icon>
                        </button>
                    ` : ''}
                </div>
            </div>
        `;
    }).join('');

    // 绑定列表项点击事件（切换账本）
    listEl.querySelectorAll('.ledger-list-item').forEach(item => {
        item.onclick = (e) => {
            // 忽略按钮点击
            if (e.target.closest('.ledger-action-btn')) return;

            const bookId = item.dataset.bookId;
            if (bookId === activeBookId) return;

            setActiveBookId(bookId);
            updateActiveBookName();

            // 关闭弹窗
            document.getElementById('ledgerModal').classList.remove('active');

            // 触发账本切换事件
            window.dispatchEvent(new CustomEvent('book-changed'));
        };
    });

    // 绑定编辑按钮事件
    listEl.querySelectorAll('[data-action="edit"]').forEach(btn => {
        btn.onclick = (e) => {
            e.stopPropagation();
            const bookId = btn.dataset.bookId;
            const ledger = getLedgerById(bookId);
            if (ledger) {
                openLedgerForm(ledger);
            }
        };
    });

    // 绑定删除按钮事件
    listEl.querySelectorAll('[data-action="delete"]').forEach(btn => {
        btn.onclick = (e) => {
            e.stopPropagation();
            const bookId = btn.dataset.bookId;
            handleDeleteLedger(bookId);
        };
    });
}

/** 打开账本编辑表单（新建/编辑） */
function openLedgerForm(ledger = null) {
    const modal = document.getElementById('ledgerEditModal');
    const titleEl = document.getElementById('ledgerEditTitle');
    const nameInput = document.getElementById('ledgerNameInput');
    const iconGrid = document.getElementById('ledgerIconGrid');

    if (!modal || !titleEl || !nameInput || !iconGrid) return;

    editingLedgerId = ledger ? ledger.id : null;
    titleEl.textContent = ledger ? '编辑账本' : '新建账本';
    nameInput.value = ledger ? ledger.name : '';

    // 可选图标列表
    const icons = [
        'book-outline', 'wallet-outline', 'home-outline', 'car-outline',
        'airplane-outline', 'gift-outline', 'heart-outline', 'star-outline',
        'briefcase-outline', 'school-outline', 'fitness-outline', 'restaurant-outline',
        'cart-outline', 'bag-outline', 'bed-outline', 'cafe-outline',
        'game-controller-outline', 'musical-notes-outline', 'paw-outline', 'phone-portrait-outline'
    ];

    const currentIcon = ledger ? (ledger.icon || 'book-outline') : 'book-outline';

    // 渲染图标网格
    iconGrid.innerHTML = icons.map(icon => `
        <div class="icon-grid-item ${icon === currentIcon ? 'selected' : ''}" data-icon="${icon}">
            <ion-icon name="${icon}"></ion-icon>
        </div>
    `).join('');

    // 绑定图标选择事件
    iconGrid.querySelectorAll('.icon-grid-item').forEach(item => {
        item.onclick = () => {
            iconGrid.querySelectorAll('.icon-grid-item').forEach(i => i.classList.remove('selected'));
            item.classList.add('selected');
        };
    });

    modal.classList.add('active');
    nameInput.focus();
}

/** 初始化账本管理弹窗 */
function setupLedgerModal() {
    const ledgerModal = document.getElementById('ledgerModal');
    const ledgerEditModal = document.getElementById('ledgerEditModal');
    const migrateModal = document.getElementById('migrateModal');

    if (!ledgerModal || !ledgerEditModal || !migrateModal) return;

    // 打开账本管理弹窗
    const ledgerManageBtn = document.getElementById('ledgerManageBtn');
    if (ledgerManageBtn) {
        ledgerManageBtn.onclick = () => {
            renderLedgerList();
            ledgerModal.classList.add('active');
        };
    }

    // 关闭账本管理弹窗
    document.getElementById('closeLedgerModal').onclick = () => {
        ledgerModal.classList.remove('active');
    };

    ledgerModal.onclick = (e) => {
        if (e.target === ledgerModal) {
            ledgerModal.classList.remove('active');
        }
    };

    // 新建账本按钮
    document.getElementById('addLedgerBtn').onclick = () => {
        openLedgerForm();
    };

    // 关闭账本编辑弹窗
    document.getElementById('cancelLedgerEdit').onclick = () => {
        ledgerEditModal.classList.remove('active');
        editingLedgerId = null;
    };

    ledgerEditModal.onclick = (e) => {
        if (e.target === ledgerEditModal) {
            ledgerEditModal.classList.remove('active');
            editingLedgerId = null;
        }
    };

    // 确认保存账本
    document.getElementById('confirmLedgerEdit').onclick = async () => {
        const name = document.getElementById('ledgerNameInput').value.trim();
        const selectedIconItem = document.querySelector('#ledgerIconGrid .icon-grid-item.selected');
        const icon = selectedIconItem ? selectedIconItem.dataset.icon : 'book-outline';

        if (!name) {
            await showAlert('请输入账本名称', '提示');
            return;
        }

        const ledger = {
            id: editingLedgerId || `book_${Date.now()}`,
            name,
            icon,
            isDefault: false,
            createdAt: new Date().toISOString()
        };

        // 如果是编辑，保留原有的 isDefault 和 createdAt
        if (editingLedgerId) {
            const existing = getLedgerById(editingLedgerId);
            if (existing) {
                ledger.isDefault = existing.isDefault;
                ledger.createdAt = existing.createdAt;
            }
        }

        const success = saveLedger(ledger);
        if (!success) {
            await showAlert('账本名称重复，请使用其他名称', '保存失败');
            return;
        }

        const isNewLedger = !editingLedgerId;
        ledgerEditModal.classList.remove('active');
        editingLedgerId = null;

        // 刷新账本列表
        renderLedgerList();

        // 仅在新建账本时自动切换到新账本
        if (isNewLedger) {
            setActiveBookId(ledger.id);
            updateActiveBookName();
            window.dispatchEvent(new CustomEvent('book-changed'));
        }
    };

    // 取消迁移
    document.getElementById('cancelMigrate').onclick = () => {
        migrateModal.classList.remove('active');
        migrateSourceId = null;
        migrateTargetId = null;
    };

    migrateModal.onclick = (e) => {
        if (e.target === migrateModal) {
            migrateModal.classList.remove('active');
            migrateSourceId = null;
            migrateTargetId = null;
        }
    };

    // 确认迁移
    document.getElementById('confirmMigrate').onclick = async () => {
        if (!migrateSourceId || !migrateTargetId) {
            await showAlert('请选择目标账本', '提示');
            return;
        }

        // 执行迁移
        const count = migrateTransactions(migrateSourceId, migrateTargetId);

        // 删除源账本
        deleteLedger(migrateSourceId);

        // 如果删除的是当前活跃账本，切换到目标账本
        if (getActiveBookId() === migrateSourceId) {
            setActiveBookId(migrateTargetId);
            updateActiveBookName();
        }

        migrateModal.classList.remove('active');
        migrateSourceId = null;
        migrateTargetId = null;

        // 关闭账本管理弹窗并刷新
        document.getElementById('ledgerModal').classList.remove('active');
        window.dispatchEvent(new CustomEvent('book-changed'));

        await showAlert(`已迁移 ${count} 条记录`, '迁移成功');
    };

    // 直接删除（含记录）
    document.getElementById('forceDeleteMigrate').onclick = async () => {
        if (!migrateSourceId) return;

        const ledger = getLedgerById(migrateSourceId);
        const stats = getLedgerStats(migrateSourceId);

        const confirmed = await showConfirm(`确定删除账本「${ledger ? ledger.name : ''}」及其 ${stats.txCount} 条记录？此操作不可恢复！`);
        if (!confirmed) return;

        // 删除账本下的所有交易
        deleteTransactionsByBookId(migrateSourceId);

        // 删除账本
        deleteLedger(migrateSourceId);

        // 如果删除的是当前活跃账本，切换到默认账本
        if (getActiveBookId() === migrateSourceId) {
            const defaultLedger = loadLedgers().find(l => l.isDefault);
            if (defaultLedger) {
                setActiveBookId(defaultLedger.id);
            } else if (loadLedgers().length > 0) {
                setActiveBookId(loadLedgers()[0].id);
            }
            updateActiveBookName();
        }

        migrateModal.classList.remove('active');
        migrateSourceId = null;
        migrateTargetId = null;

        // 关闭账本管理弹窗并刷新
        document.getElementById('ledgerModal').classList.remove('active');
        window.dispatchEvent(new CustomEvent('book-changed'));

        await showAlert(`已删除账本及 ${stats.txCount} 条记录`, '删除成功');
    };
}

/** 处理删除账本 */
async function handleDeleteLedger(bookId) {
    const ledger = getLedgerById(bookId);
    if (!ledger) return;

    const stats = getLedgerStats(bookId);

    if (stats.txCount === 0) {
        // 无记录，直接删除
        const confirmed = await showConfirm(`确定删除账本「${ledger.name}」？`);
        if (confirmed) {
            deleteLedger(bookId);
            renderLedgerList();
            updateActiveBookName();
            window.dispatchEvent(new CustomEvent('book-changed'));
        }
    } else {
        // 有记录，需要迁移
        const migrateModal = document.getElementById('migrateModal');
        const infoText = document.getElementById('migrateInfoText');
        const targetList = document.getElementById('migrateTargetList');

        if (!migrateModal || !infoText || !targetList) return;

        migrateSourceId = bookId;
        migrateTargetId = null;

        infoText.textContent = `账本「${ledger.name}」中有 ${stats.txCount} 条记录`;

        // 获取其他账本作为迁移目标
        const ledgers = loadLedgers().filter(l => l.id !== bookId);
        targetList.innerHTML = ledgers.map(l => `
            <div class="migrate-target-item" data-book-id="${escapeHtml(l.id)}">
                <ion-icon name="${escapeHtml(l.icon || 'book-outline')}"></ion-icon>
                <span>${escapeHtml(l.name)}</span>
            </div>
        `).join('');

        // 绑定目标选择事件
        targetList.querySelectorAll('.migrate-target-item').forEach(item => {
            item.onclick = () => {
                migrateTargetId = item.dataset.bookId;
                targetList.querySelectorAll('.migrate-target-item').forEach(i => {
                    i.classList.toggle('selected', i.dataset.bookId === migrateTargetId);
                });
            };
        });

        migrateModal.classList.add('active');
    }
}
