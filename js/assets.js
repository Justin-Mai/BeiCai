import { loadAccounts, getAssetsSummary, loadTransactions, saveAccount, deleteAccount, saveTransaction } from './store.js';
import { showAlert, showConfirm, showPrompt } from './dialog.js';
import { openMonthPicker } from './date-picker.js';
import { escapeHtml, renderIconHtml } from './utils.js';

/**
 * 资产类型预设配置（黑白配色，优先使用真实银行、消费信贷与支付品牌 SVG 图标）
 */
export const ASSET_PRESETS = {
    bank: [
        { name: '招商银行', icon: 'picture/icons/cmb.svg' },
        { name: '工商银行', icon: 'picture/icons/icbc.svg' },
        { name: '建设银行', icon: 'picture/icons/ccb.svg' },
        { name: '农业银行', icon: 'picture/icons/abc.svg' },
        { name: '中国银行', icon: 'picture/icons/boc.svg' },
        { name: '交通银行', icon: 'picture/icons/bocom.svg' },
        { name: '浦发银行', icon: 'picture/icons/spdb.svg' },
        { name: '民生银行', icon: 'picture/icons/cmbc.svg' },
        { name: '兴业银行', icon: 'picture/icons/cib.svg' },
        { name: '光大银行', icon: 'picture/icons/ceb.svg' },
        { name: '平安银行', icon: 'picture/icons/pab.svg' },
        { name: '邮政储蓄', icon: 'picture/icons/psbc.svg' },
        { name: '中信银行', icon: 'picture/icons/citic.svg' },
        { name: '广发银行', icon: 'picture/icons/cgb.svg' },
        { name: '华夏银行', icon: 'picture/icons/hxb.svg' },
        { name: '北京银行', icon: 'picture/icons/bob.svg' },
        { name: '上海银行', icon: 'picture/icons/bos.svg' },
        { name: '浙商银行', icon: 'picture/icons/czb.svg' },
        { name: '宁波银行', icon: 'picture/icons/nbcb.svg' },
        { name: '南京银行', icon: 'picture/icons/njcb.svg' },
        { name: '江苏银行', icon: 'picture/icons/jsbank.svg' },
        { name: '杭州银行', icon: 'picture/icons/hzcb.svg' },
        { name: '网商银行', icon: 'picture/icons/mybank.svg' },
    ],
    credit: [
        // 消费信贷平台
        { name: '花呗', icon: 'picture/icons/huabei.svg' },
        { name: '借呗', icon: 'picture/icons/jiebei.svg' },
        { name: '京东白条', icon: 'picture/icons/jdbaitiao.svg' },
        { name: '京东金条', icon: 'picture/icons/jdbaitiao.svg' },
        { name: '美团月付', icon: 'picture/icons/meituan.svg' },
        { name: '抖音月付', icon: 'picture/icons/douyin.svg' },
        { name: '微信分付', icon: 'picture/icons/wechat.svg' },
        // 通用与国际卡组织
        { name: '信用卡', icon: 'card-outline' },
        { name: 'VISA信用卡', icon: 'picture/icons/visa.svg' },
        { name: '万事达卡', icon: 'picture/icons/mastercard.svg' },
        // 各银行信用卡
        { name: '招商银行信用卡', icon: 'picture/icons/cmb.svg' },
        { name: '工商银行信用卡', icon: 'picture/icons/icbc.svg' },
        { name: '建设银行信用卡', icon: 'picture/icons/ccb.svg' },
        { name: '农业银行信用卡', icon: 'picture/icons/abc.svg' },
        { name: '中国银行信用卡', icon: 'picture/icons/boc.svg' },
        { name: '交通银行信用卡', icon: 'picture/icons/bocom.svg' },
        { name: '浦发银行信用卡', icon: 'picture/icons/spdb.svg' },
        { name: '民生银行信用卡', icon: 'picture/icons/cmbc.svg' },
        { name: '兴业银行信用卡', icon: 'picture/icons/cib.svg' },
        { name: '光大银行信用卡', icon: 'picture/icons/ceb.svg' },
        { name: '平安银行信用卡', icon: 'picture/icons/pab.svg' },
        { name: '邮政储蓄信用卡', icon: 'picture/icons/psbc.svg' },
        { name: '中信银行信用卡', icon: 'picture/icons/citic.svg' },
        { name: '广发银行信用卡', icon: 'picture/icons/cgb.svg' },
        { name: '华夏银行信用卡', icon: 'picture/icons/hxb.svg' },
    ],
    virtual: [
        { name: '支付宝', icon: 'picture/icons/alipay.svg' },
        { name: '微信支付', icon: 'picture/icons/wechat.svg' },
        { name: '京东支付', icon: 'picture/icons/jdpay.svg' },
        { name: '云闪付', icon: 'picture/icons/unionpay.svg' },
        { name: '美团钱包', icon: 'picture/icons/meituan.svg' },
        { name: '抖音零钱', icon: 'picture/icons/douyin.svg' },
        { name: 'QQ钱包', icon: 'picture/icons/qqpay.svg' },
        { name: '数字人民币', icon: 'picture/icons/ecny.svg' },
        { name: 'Apple Pay', icon: 'picture/icons/applepay.svg' },
    ],
    investment: [
        { name: '余额宝', icon: 'picture/icons/yuebao.svg' },
        { name: '微信零钱通', icon: 'picture/icons/wechat.svg' },
        { name: '基金', icon: 'bar-chart-outline' },
        { name: '股票', icon: 'pulse-outline' },
        { name: '定期理财', icon: 'lock-closed-outline' },
        { name: '黄金积存', icon: 'diamond-outline' },
        { name: '国债逆回购', icon: 'shield-checkmark-outline' },
    ],
    foreign_exchange: [
        { name: '港美股', icon: 'globe-outline' },
        { name: '加密货币', icon: 'picture/icons/bitcoin.svg' },
        { name: 'PayPal', icon: 'picture/icons/paypal.svg' },
        { name: 'Wise', icon: 'picture/icons/wise.svg' },
        { name: '外汇', icon: 'swap-horizontal-outline' },
    ],
    cash: [
        { name: '现金', icon: 'wallet-outline' },
        { name: '零钱', icon: 'cash-outline' },
        { name: '微信零钱', icon: 'picture/icons/wechat.svg' },
        { name: '支付宝余额', icon: 'picture/icons/alipay.svg' },
        { name: '公交/校园卡', icon: 'bus-outline' },
    ],
};

/**
 * 品牌关键词 → 真实黑白 SVG 映射（按优先级排列，更具体的品牌词放前面）
 */
const BRAND_ICON_KEYWORDS = [
    ['花呗', 'picture/icons/huabei.svg'],
    ['借呗', 'picture/icons/jiebei.svg'],
    ['余额宝', 'picture/icons/yuebao.svg'],
    ['白条', 'picture/icons/jdbaitiao.svg'],
    ['金条', 'picture/icons/jdbaitiao.svg'],
    ['美团', 'picture/icons/meituan.svg'],
    ['抖音', 'picture/icons/douyin.svg'],
    ['分付', 'picture/icons/wechat.svg'],
    ['零钱通', 'picture/icons/wechat.svg'],
    ['微信', 'picture/icons/wechat.svg'],
    ['支付宝', 'picture/icons/alipay.svg'],
    ['京东', 'picture/icons/jdpay.svg'],
    ['云闪付', 'picture/icons/unionpay.svg'],
    ['银联', 'picture/icons/unionpay.svg'],
    ['数字人民币', 'picture/icons/ecny.svg'],
    ['e-cny', 'picture/icons/ecny.svg'],
    ['qq钱包', 'picture/icons/qqpay.svg'],
    ['apple pay', 'picture/icons/applepay.svg'],
    ['paypal', 'picture/icons/paypal.svg'],
    ['wise', 'picture/icons/wise.svg'],
    ['visa', 'picture/icons/visa.svg'],
    ['mastercard', 'picture/icons/mastercard.svg'],
    ['万事达', 'picture/icons/mastercard.svg'],
    ['比特币', 'picture/icons/bitcoin.svg'],
    ['btc', 'picture/icons/bitcoin.svg'],
    ['加密', 'picture/icons/bitcoin.svg'],
    ['招商', 'picture/icons/cmb.svg'],
    ['招行', 'picture/icons/cmb.svg'],
    ['工商', 'picture/icons/icbc.svg'],
    ['工行', 'picture/icons/icbc.svg'],
    ['建设', 'picture/icons/ccb.svg'],
    ['建行', 'picture/icons/ccb.svg'],
    ['农业', 'picture/icons/abc.svg'],
    ['农行', 'picture/icons/abc.svg'],
    ['中国银行', 'picture/icons/boc.svg'],
    ['中行', 'picture/icons/boc.svg'],
    ['交通', 'picture/icons/bocom.svg'],
    ['交行', 'picture/icons/bocom.svg'],
    ['浦发', 'picture/icons/spdb.svg'],
    ['民生', 'picture/icons/cmbc.svg'],
    ['兴业', 'picture/icons/cib.svg'],
    ['光大', 'picture/icons/ceb.svg'],
    ['平安', 'picture/icons/pab.svg'],
    ['邮政', 'picture/icons/psbc.svg'],
    ['邮储', 'picture/icons/psbc.svg'],
    ['中信', 'picture/icons/citic.svg'],
    ['广发', 'picture/icons/cgb.svg'],
    ['华夏', 'picture/icons/hxb.svg'],
    ['北京银行', 'picture/icons/bob.svg'],
    ['上海银行', 'picture/icons/bos.svg'],
    ['浙商', 'picture/icons/czb.svg'],
    ['宁波银行', 'picture/icons/nbcb.svg'],
    ['南京银行', 'picture/icons/njcb.svg'],
    ['江苏银行', 'picture/icons/jsbank.svg'],
    ['杭州银行', 'picture/icons/hzcb.svg'],
    ['网商', 'picture/icons/mybank.svg'],
];

/**
 * 根据账户名称匹配真实黑白品牌图标路径
 * @param {string} name
 * @returns {string|null}
 */
export function matchBrandIconByName(name) {
    if (!name) return null;
    const lower = String(name).trim().toLowerCase();
    for (const [keyword, iconPath] of BRAND_ICON_KEYWORDS) {
        if (lower.includes(keyword)) return iconPath;
    }
    return null;
}

/**
 * 获取账户用于展示的图标：若老数据仍存 Ionicons 但名称匹配真实品牌预设/关键词，自动升级显示黑白 SVG
 * @param {Object} acc
 * @returns {string}
 */
export function getDisplayAssetIcon(acc) {
    if (!acc) return 'card-outline';
    const current = acc.icon || '';
    if (current.startsWith('picture/') || /\.(svg|png|jpe?g|webp)$/i.test(current)) {
        return current;
    }
    const allPresets = Object.values(ASSET_PRESETS).flat();
    const matchedPreset = allPresets.find(p => p.name === acc.name && p.icon.startsWith('picture/'));
    if (matchedPreset) return matchedPreset.icon;
    const matchedBrand = matchBrandIconByName(acc.name);
    if (matchedBrand) return matchedBrand;
    return current || ASSET_TYPE_ICONS[acc.type] || 'card-outline';
}

export const ASSET_TYPE_ICONS = {
    'cash': 'wallet-outline',
    'bank': 'card-outline',
    'virtual': 'phone-portrait-outline',
    'credit': 'layers-outline',
    'investment': 'trending-up-outline',
    'foreign_exchange': 'globe-outline'
};

const ASSET_TYPE_LABELS = {
    'cash': '资金账户 (现金/零钱)',
    'bank': '银行卡',
    'virtual': '虚拟账户 (支付宝/微信)',
    'credit': '负债 (信用卡/花呗)',
    'investment': '投资理财',
    'foreign_exchange': '外汇 (港美股/加密货币)'
};

let selectedPreset = null;
let assetEventsBound = false;
let currentAssetDetailId = null;
let currentAssetDetailMonth = null; // 'YYYY-MM' 或 'all'

function getCurrentYearMonth() {
    const today = new Date();
    const yyyy = today.getFullYear();
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    return `${yyyy}-${mm}`;
}

function formatAssetMonthLabel(monthVal) {
    if (monthVal === 'all') return '全部';
    if (monthVal && /^\d{4}-\d{2}$/.test(monthVal)) {
        const [y, m] = monthVal.split('-');
        return `${y}年${m}月`;
    }
    return formatAssetMonthLabel(getCurrentYearMonth());
}

function updateAssetMonthDisplay() {
    const monthEl = document.getElementById('assetDetailMonth');
    if (monthEl) {
        monthEl.textContent = formatAssetMonthLabel(currentAssetDetailMonth);
    }
}

/**
 * 渲染资产页面
 */
export function renderAssets() {
    const assetsOverview = document.getElementById('assetsOverview');
    const accountList = document.getElementById('accountList');

    if (!assetsOverview || !accountList) return;

    const summary = getAssetsSummary();
    const accounts = loadAccounts();

    // 1. 渲染总览卡片
    assetsOverview.innerHTML = `
        <span class="net-assets-label">净资产 (元)</span>
        <span class="net-assets-value">${summary.netAssets}</span>
        <div class="assets-details">
            <div class="stat-item">
                <span class="stat-label">总资产</span>
                <span class="stat-value">${summary.totalAssets}</span>
            </div>
            <div class="stat-item">
                <span class="stat-label">总负债</span>
                <span class="stat-value">${summary.totalLiabilities}</span>
            </div>
        </div>
    `;

    // 2. 按类型分组渲染账户
    const types = {
        'cash': '资金账户',
        'bank': '银行卡',
        'virtual': '虚拟账户',
        'credit': '负债',
        'investment': '投资理财',
        'foreign_exchange': '跨境资产'
    };

    const grouped = {};
    accounts.forEach(acc => {
        if (!grouped[acc.type]) grouped[acc.type] = [];
        grouped[acc.type].push(acc);
    });

    let html = '';
    for (const type in types) {
        if (grouped[type] && grouped[type].length > 0) {
            html += `<div class="account-group-title">${types[type]}</div>`;
            grouped[type].forEach(acc => {
                const isNegative = acc.balance < 0;
                html += `
                    <div class="account-card" data-id="${escapeHtml(acc.id)}">
                        <div class="acc-icon-wrap">
                            ${renderIconHtml(getDisplayAssetIcon(acc), ASSET_TYPE_ICONS[acc.type] || 'card-outline')}
                        </div>
                        <div class="acc-info">
                            <div class="acc-name">${escapeHtml(acc.name)} <span class="acc-type-tag" style="display:none">${types[acc.type]}</span></div>
                            <div class="acc-type">${types[type]}</div>
                        </div>
                        <div class="acc-balance ${isNegative ? 'negative' : ''}">
                            ${(acc.balance || 0).toFixed(2)}${acc.currency && acc.currency !== 'CNY' ? ' <span style="font-size: 14px; font-weight: normal; color: #666;">' + acc.currency + '</span>' : ''}
                        </div>
                    </div>
                `;
            });
        }
    }

    accountList.innerHTML = html;
    setupAssetEventListeners();
}

function setupAssetEventListeners() {
    // 所有事件只需绑定一次
    if (assetEventsBound) return;
    assetEventsBound = true;

    const accountList = document.getElementById('accountList');
    if (accountList) {
        accountList.onclick = (e) => {
            const card = e.target.closest('.account-card');
            if (card) {
                const id = card.getAttribute('data-id');
                openAssetDetails(id);
            }
        };
    }

    const addAccountBtn = document.getElementById('addAccountBtn');
    if (addAccountBtn) {
        addAccountBtn.onclick = () => {
            openAssetModal();
        };
    }

    const closeBtn = document.getElementById('closeAssetDetails');
    if (closeBtn) {
        closeBtn.onclick = () => {
            document.getElementById('assetDetailsPage').classList.add('hidden');
        };
    }

    const assetMonthSelector = document.getElementById('assetMonthSelector');
    if (assetMonthSelector) {
        assetMonthSelector.onclick = () => {
            if (!currentAssetDetailId) return;
            const initialMonth = (currentAssetDetailMonth && currentAssetDetailMonth !== 'all')
                ? currentAssetDetailMonth
                : getCurrentYearMonth();
            openMonthPicker(initialMonth, (selected) => {
                currentAssetDetailMonth = selected;
                updateAssetMonthDisplay();
                const transactionListContainer = document.getElementById('assetTransactionList');
                if (transactionListContainer) {
                    renderAssetTransactions(currentAssetDetailId, transactionListContainer, currentAssetDetailMonth);
                }
            }, { allowAll: true });
        };
    }

    // Modal Events
    const closeAssetModalBtn = document.getElementById('closeAssetModal');
    if (closeAssetModalBtn) {
        closeAssetModalBtn.onclick = () => closeModal('assetModal');
    }

    const saveAssetBtn = document.getElementById('saveAssetBtn');
    if (saveAssetBtn) {
        saveAssetBtn.onclick = handleSaveAsset;
    }

    // 资产类型自定义选择器
    const typeSelector = document.getElementById('assetTypeSelector');
    const typeInput = document.getElementById('assetTypeInput');
    const typeText = document.getElementById('assetTypeText');
    const currencyInput = document.getElementById('assetCurrencyInput');
    const currencySelector = document.getElementById('assetCurrencySelector');
    const currencyText = document.getElementById('assetCurrencyText');

    const CURRENCY_OPTIONS = ['CNY', 'HKD', 'USD'];

    function updateAssetTypeUI(type) {
        typeInput.value = type;
        typeText.textContent = ASSET_TYPE_LABELS[type] || type;
        renderAssetPresets(type);
        if (type === 'foreign_exchange') {
            currencySelector.style.display = 'block';
            if (currencyInput.value === 'CNY') {
                currencyInput.value = 'HKD';
                currencyText.textContent = 'HKD';
            }
        } else {
            currencySelector.style.display = 'none';
            currencyInput.value = 'CNY';
            currencyText.textContent = 'CNY';
        }
    }

    // 货币自定义选择器
    if (currencySelector) {
        currencySelector.addEventListener('click', () => {
            let container = document.getElementById('customDialogContainer');
            if (!container) {
                container = document.createElement('div');
                container.id = 'customDialogContainer';
                document.body.appendChild(container);
            }

            const optionsHtml = CURRENCY_OPTIONS.map(c => `
                <div class="picker-month-item ${c === currencyInput.value ? 'active' : ''}" data-currency="${c}" style="grid-column: span 2;">
                    ${c}
                </div>
            `).join('');

            container.innerHTML = `
                <div class="dialog-overlay active">
                    <div class="dialog-box" style="max-width: 300px;">
                        <div class="dialog-title">选择币种</div>
                        <div class="picker-month-grid" style="gap: 6px;">
                            ${optionsHtml}
                        </div>
                        <div class="dialog-actions" style="margin-top: 16px;">
                            <button class="dialog-btn dialog-btn-cancel" id="currencyCancelBtn">取消</button>
                        </div>
                    </div>
                </div>
            `;

            container.querySelectorAll('.picker-month-item').forEach(item => {
                item.onclick = () => {
                    const val = item.getAttribute('data-currency');
                    currencyInput.value = val;
                    currencyText.textContent = val;
                    container.innerHTML = '';
                };
            });

            document.getElementById('currencyCancelBtn').onclick = () => {
                container.innerHTML = '';
            };
        });
    }

    if (typeSelector) {
        typeSelector.addEventListener('click', () => {
            // 确保容器存在
            let container = document.getElementById('customDialogContainer');
            if (!container) {
                container = document.createElement('div');
                container.id = 'customDialogContainer';
                document.body.appendChild(container);
            }

            const typesHtml = Object.entries(ASSET_TYPE_LABELS).map(([key, label]) => `
                <div class="picker-month-item ${key === typeInput.value ? 'active' : ''}" data-type="${key}" style="grid-column: span 2; text-align: left; padding: 12px 16px; font-size: 14px;">
                    ${label}
                </div>
            `).join('');

            container.innerHTML = `
                <div class="dialog-overlay active">
                    <div class="dialog-box" style="max-width: 340px;">
                        <div class="dialog-title">选择资产类型</div>
                        <div class="picker-month-grid" style="gap: 6px;">
                            ${typesHtml}
                        </div>
                        <div class="dialog-actions" style="margin-top: 16px;">
                            <button class="dialog-btn dialog-btn-cancel" id="assetTypeCancelBtn">取消</button>
                        </div>
                    </div>
                </div>
            `;

            container.querySelectorAll('.picker-month-item').forEach(item => {
                item.onclick = () => {
                    const selectedType = item.getAttribute('data-type');
                    updateAssetTypeUI(selectedType);
                    container.innerHTML = '';
                };
            });

            document.getElementById('assetTypeCancelBtn').onclick = () => {
                container.innerHTML = '';
            };
        });
    }
}

/**
 * 渲染资产预设选项
 */
function renderAssetPresets(type) {
    const container = document.getElementById('assetPresetContainer');
    if (!container) return;

    const presets = ASSET_PRESETS[type] || [];
    if (presets.length === 0) {
        container.innerHTML = '';
        container.style.display = 'none';
        return;
    }

    container.style.display = 'block';
    container.innerHTML = `
        <label style="display: block; font-size: 14px; color: #888; margin-bottom: 8px;">快速选择</label>
        <div class="preset-scroll">
            ${presets.map(p => `
                <button class="preset-btn" data-name="${escapeHtml(p.name)}" data-icon="${escapeHtml(p.icon)}">
                    ${renderIconHtml(p.icon)}
                    <span>${escapeHtml(p.name)}</span>
                </button>
            `).join('')}
        </div>
    `;

    container.querySelectorAll('.preset-btn').forEach(btn => {
        btn.onclick = () => {
            container.querySelectorAll('.preset-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');

            const name = btn.getAttribute('data-name');
            const icon = btn.getAttribute('data-icon');

            document.getElementById('assetNameInput').value = name;
            selectedPreset = { icon, color: '#333' };
        };
    });
}

let editingAssetId = null;

function openAssetModal(asset = null) {
    const modal = document.getElementById('assetModal');
    const title = document.getElementById('assetModalTitle');
    const nameInput = document.getElementById('assetNameInput');
    const typeInput = document.getElementById('assetTypeInput');
    const typeText = document.getElementById('assetTypeText');
    const balanceInput = document.getElementById('assetBalanceInput');
    const currencyInput = document.getElementById('assetCurrencyInput');
    const currencySelector = document.getElementById('assetCurrencySelector');
    const currencyText = document.getElementById('assetCurrencyText');

    selectedPreset = null;

    if (asset) {
        editingAssetId = asset.id;
        title.textContent = '编辑资产';
        nameInput.value = asset.name;
        typeInput.value = asset.type;
        typeText.textContent = ASSET_TYPE_LABELS[asset.type] || asset.type;
        balanceInput.value = asset.balance;
        const cur = asset.currency || 'CNY';
        currencyInput.value = cur;
        currencyText.textContent = cur;
    } else {
        editingAssetId = null;
        title.textContent = '添加资产';
        nameInput.value = '';
        typeInput.value = 'bank';
        typeText.textContent = ASSET_TYPE_LABELS['bank'];
        balanceInput.value = '';
        currencyInput.value = 'CNY';
        currencyText.textContent = 'CNY';
    }

    // 显示预设
    renderAssetPresets(typeInput.value);
    if (typeInput.value === 'foreign_exchange') {
        currencySelector.style.display = 'block';
    } else {
        currencySelector.style.display = 'none';
    }
    modal.classList.add('active');
}

async function handleSaveAsset() {
    const name = document.getElementById('assetNameInput').value.trim();
    const type = document.getElementById('assetTypeInput').value;
    let balance = parseFloat(document.getElementById('assetBalanceInput').value) || 0;
    const currencyInput = document.getElementById('assetCurrencyInput');
    const currency = currencyInput ? currencyInput.value : 'CNY';

    if (!name) {
        await showAlert('请输入资产名称或选择预设');
        return;
    }

    // 负债类型自动转为负数
    if (type === 'credit' && balance > 0) {
        balance = -balance;
    }

    // 确定图标和颜色
    let icon = ASSET_TYPE_ICONS[type] || 'help-outline';
    let color = '#333333';

    if (selectedPreset) {
        icon = selectedPreset.icon;
        color = selectedPreset.color;
    } else {
        // 尝试精确匹配预设，其次按品牌关键词自动匹配真实黑白 SVG 图标
        const presets = ASSET_PRESETS[type] || [];
        const matched = presets.find(p => p.name === name);
        if (matched) {
            icon = matched.icon;
        } else {
            const brandIcon = matchBrandIconByName(name);
            if (brandIcon) icon = brandIcon;
        }
    }

    const assetId = editingAssetId || 'acc_' + Date.now();

    // 余额调整逻辑
    const writePromises = [];
    let adjustedMonth = null;
    if (editingAssetId) {
        const accounts = loadAccounts();
        const oldAsset = accounts.find(a => a.id === editingAssetId);
        if (oldAsset && oldAsset.balance !== balance) {
            const diff = balance - oldAsset.balance;
            const today = new Date();
            const yyyy = today.getFullYear();
            const mm = String(today.getMonth() + 1).padStart(2, '0');
            const dd = String(today.getDate()).padStart(2, '0');
            adjustedMonth = `${yyyy}-${mm}`;

            const adjustmentTx = {
                id: Date.now(),
                type: diff > 0 ? 'income' : 'expense',
                title: '手动调整余额',
                icon: 'construct-outline',
                amount: Math.abs(diff).toFixed(2),
                date: `${yyyy}-${mm}-${dd}`,
                note: `从 ${(oldAsset.balance || 0).toFixed(2)} 调整为 ${(balance || 0).toFixed(2)}`,
                accountId: assetId,
                isAdjustment: true
            };
            writePromises.push(saveTransaction(adjustmentTx));
        }
    }

    const newAcc = {
        id: assetId,
        name,
        type,
        balance,
        currency,
        icon,
        color
    };

    writePromises.push(saveAccount(newAcc));
    await Promise.all(writePromises);

    closeModal('assetModal');
    renderAssets();

    if (!document.getElementById('assetDetailsPage').classList.contains('hidden')) {
        if (adjustedMonth && currentAssetDetailMonth !== 'all') {
            currentAssetDetailMonth = adjustedMonth;
        }
        openAssetDetails(newAcc.id, true);
    }
}

function closeModal(id) {
    document.getElementById(id).classList.remove('active');
}

function openAssetDetails(assetId, preserveMonth = false) {
    const accounts = loadAccounts();
    const asset = accounts.find(a => a.id === assetId);
    if (!asset) return;

    const overlay = document.getElementById('assetDetailsPage');
    const cardContainer = document.getElementById('assetDetailCardContainer');
    const transactionListContainer = document.getElementById('assetTransactionList');

    if (!overlay || !cardContainer) return;

    if (!preserveMonth || currentAssetDetailId !== assetId || !currentAssetDetailMonth) {
        currentAssetDetailMonth = getCurrentYearMonth();
    }
    currentAssetDetailId = assetId;
    updateAssetMonthDisplay();

    const creditLabel = /卡|visa|master/i.test(asset.name || '') ? '信用卡' : '负债';
    const types = {
        'cash': '现金',
        'bank': '储蓄卡',
        'virtual': '虚拟账户',
        'credit': creditLabel,
        'investment': '投资账户',
        'foreign_exchange': '跨境资产'
    };

    cardContainer.innerHTML = `
        <div class="asset-card-large">
            <div class="acc-name" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <span style="display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:8px;background:#f5f5f5;flex-shrink:0;">
                    ${renderIconHtml(getDisplayAssetIcon(asset), ASSET_TYPE_ICONS[asset.type] || 'card-outline')}
                </span>
                <span>${escapeHtml(asset.name)}</span>
                <span class="acc-type-tag" style="margin-left:0;">${types[asset.type] || '账户'}</span>
            </div>
            <div class="acc-balance">${(asset.balance || 0).toFixed(2)}${asset.currency && asset.currency !== 'CNY' ? ' <span style="font-size: 16px; font-weight: normal; color: #666;">' + asset.currency + '</span>' : ''}</div>
            <div class="acc-label">${asset.type === 'credit' ? '当前欠款' : '余额'}</div>
        </div>
    `;

    // 根据是否为负债动态切换底部第 3 个操作按钮文案与图标
    const transferBtnText = document.getElementById('transferAssetBtnText');
    const transferBtnIcon = document.getElementById('transferAssetBtnIcon');
    if (transferBtnText && transferBtnIcon) {
        if (asset.type === 'credit') {
            transferBtnText.textContent = '操作还款';
            transferBtnIcon.setAttribute('name', 'cash-outline');
        } else {
            transferBtnText.textContent = '资产转移';
            transferBtnIcon.setAttribute('name', 'swap-horizontal-outline');
        }
    }

    setupDetailActionListeners(assetId);
    renderAssetTransactions(assetId, transactionListContainer, currentAssetDetailMonth);
    overlay.classList.remove('hidden');
}

/**
 * 若资产详情页当前处于打开状态，立即刷新其卡片余额与收支明细
 */
export function refreshCurrentAssetDetails() {
    const overlay = document.getElementById('assetDetailsPage');
    if (overlay && !overlay.classList.contains('hidden') && currentAssetDetailId) {
        openAssetDetails(currentAssetDetailId, true);
    }
}

function setupDetailActionListeners(assetId) {
    const renameBtn = document.getElementById('renameAssetBtn');
    const deleteBtn = document.getElementById('deleteAssetBtn');
    const adjustBtn = document.getElementById('adjustBalanceBtnFooter');
    const transferBtn = document.getElementById('transferAssetBtnFooter');

    if (renameBtn) {
        renameBtn.onclick = async (e) => {
            e.preventDefault();
            e.stopPropagation();

            const accounts = loadAccounts();
            const asset = accounts.find(a => a.id === assetId);
            if (!asset) return;

            const newName = await showPrompt('修改资产名称：', asset.name, '重命名资产');
            if (newName === null) return;

            const trimmedName = newName.trim();
            if (!trimmedName) {
                await showAlert('资产名称不能为空');
                return;
            }

            if (trimmedName !== asset.name) {
                asset.name = trimmedName;
                const matchedBrand = matchBrandIconByName(trimmedName);
                if (matchedBrand) {
                    asset.icon = matchedBrand;
                }
                await saveAccount(asset);
                renderAssets();
                openAssetDetails(assetId, true);
            }
        };
    }

    if (deleteBtn) {
        deleteBtn.onclick = async (e) => {
            e.preventDefault();
            e.stopPropagation();
            const confirmed = await showConfirm('确定要删除该资产吗？此操作不可撤销。');
            if (confirmed) {
                await deleteAccount(assetId);
                document.getElementById('assetDetailsPage').classList.add('hidden');
                renderAssets();
            }
        };
    }

    if (adjustBtn) {
        adjustBtn.onclick = async (e) => {
            e.preventDefault();
            e.stopPropagation();

            const accounts = loadAccounts();
            const asset = accounts.find(a => a.id === assetId);
            if (!asset) return;

            const input = await showPrompt(`调整【${asset.name}】的余额，请输入当前的真实金额：`, asset.balance.toString(), '调整余额');
            if (input === null || input.trim() === '') return;

            let newBalance = parseFloat(input);
            if (isNaN(newBalance)) {
                await showAlert('请输入有效的数字金额');
                return;
            }

            // 负债类型自动转为负数
            if (asset.type === 'credit' && newBalance > 0) {
                newBalance = -newBalance;
            }

            if (newBalance !== asset.balance) {
                const diff = newBalance - asset.balance;
                const today = new Date();
                const yyyy = today.getFullYear();
                const mm = String(today.getMonth() + 1).padStart(2, '0');
                const dd = String(today.getDate()).padStart(2, '0');

                const tx = {
                    id: Date.now(),
                    type: diff > 0 ? 'income' : 'expense',
                    title: '余额调整',
                    icon: 'swap-vertical-outline',
                    amount: Math.abs(diff).toFixed(2),
                    date: `${yyyy}-${mm}-${dd}`,
                    note: `由 ${(asset.balance || 0).toFixed(2)} 变更为 ${(newBalance || 0).toFixed(2)}`,
                    accountId: assetId,
                    isAdjustment: true
                };

                asset.balance = newBalance;
                await Promise.all([
                    saveTransaction(tx),
                    saveAccount(asset)
                ]);

                if (currentAssetDetailMonth !== 'all') {
                    currentAssetDetailMonth = `${yyyy}-${mm}`;
                }

                renderAssets();
                openAssetDetails(assetId, true);
            }
        };
    }

    if (transferBtn) {
        transferBtn.onclick = async (e) => {
            e.preventDefault();
            e.stopPropagation();

            const accounts = loadAccounts();
            const asset = accounts.find(a => a.id === assetId);
            if (!asset) return;

            if (accounts.length < 2) {
                await showAlert(
                    asset.type === 'credit'
                        ? '请先添加至少一个用于还款的资产账户'
                        : '至少需要 2 个资产账户才能进行资产转移'
                );
                return;
            }

            if (asset.type === 'credit') {
                // 负债账户：操作还款（优先选用有余额的非负债账户作为转出，并预填当前欠款）
                const sourceAcc = accounts.find(a => a.id !== asset.id && a.type !== 'credit' && (a.balance || 0) > 0)
                    || accounts.find(a => a.id !== asset.id && a.type !== 'credit')
                    || accounts.find(a => a.id !== asset.id);
                const repayAmount = (asset.balance || 0) < 0 ? Math.abs(asset.balance).toFixed(2) : '';
                window.dispatchEvent(new CustomEvent('open-add-modal', {
                    detail: {
                        type: 'transfer',
                        fromAccountId: sourceAcc ? sourceAcc.id : null,
                        toAccountId: asset.id,
                        amount: repayAmount,
                        note: '还款'
                    }
                }));
            } else {
                // 普通资产账户：资产转移（当前账户作为转出方）
                const targetAcc = accounts.find(a => a.id !== asset.id);
                window.dispatchEvent(new CustomEvent('open-add-modal', {
                    detail: {
                        type: 'transfer',
                        fromAccountId: asset.id,
                        toAccountId: targetAcc ? targetAcc.id : null
                    }
                }));
            }
        };
    }
}

function renderAssetTransactions(assetId, container, selectedMonth = null) {
    const queryMonth = selectedMonth || getCurrentYearMonth();
    const { groupedData } = loadTransactions(queryMonth, assetId);
    const accNameMap = {};
    loadAccounts().forEach(a => { accNameMap[a.id] = a.name; });

    if (groupedData.length === 0) {
        const emptyMsg = queryMonth === 'all' ? '暂无该账户的历史记录' : '该月份暂无收支或余额调整记录';
        container.innerHTML = `<div style="text-align:center; padding: 40px; color: var(--text-secondary); font-size: 13px;">${emptyMsg}</div>`;
        return;
    }

    container.innerHTML = groupedData.map(group => `
        <div class="day-group">
            <div class="day-header" style="background: transparent;">
                <div>${queryMonth === 'all' ? group.date : group.date.substring(5)} ${group.day}</div>
            </div>
            ${group.transactions.map(t => {
                let title = t.title;
                let amountClass = t.type;
                let amountText = `${t.type === 'expense' ? '-' : '+'}${parseFloat(t.amount || 0).toFixed(2)}`;
                if (t.type === 'transfer') {
                    const isOut = t.fromAccountId === assetId;
                    const fromName = accNameMap[t.fromAccountId] || t.fromAccountName || '转出账户';
                    const toName = accNameMap[t.toAccountId] || t.toAccountName || '转入账户';
                    if (isOut) {
                        title = `转出至 ${toName}`;
                        amountClass = 'expense';
                        amountText = `-${parseFloat(t.amount || 0).toFixed(2)}`;
                    } else {
                        title = `转入自 ${fromName}`;
                        amountClass = 'income';
                        const inAmt = t.toAmount !== undefined && t.toAmount !== null && t.toAmount !== ''
                            ? parseFloat(t.toAmount)
                            : parseFloat(t.amount);
                        amountText = `+${(inAmt || 0).toFixed(2)}`;
                    }
                }
                return `
                <div class="transaction-item no-border">
                    <div class="t-icon-wrap" style="background-color: #f2f2f7;">
                        <ion-icon name="${escapeHtml(t.icon || 'receipt-outline')}"></ion-icon>
                    </div>
                    <div class="t-details">
                        <div class="t-title">${escapeHtml(title)}</div>
                        <div style="font-size:12px;color:#999;">${escapeHtml(t.note || '')}</div>
                    </div>
                    <div class="t-amount ${amountClass}">
                        ${amountText}
                    </div>
                </div>
                `;
            }).join('')}
        </div>
    `).join('');
}
