import { createKeypadController, evaluateExpression } from './keypad.js';
import { showAlert, showConfirm, showPrompt } from './dialog.js';
import { getCategories, addCustomCategory, deleteCustomCategory, CATEGORY_ICONS } from './categories.js';
import { openMonthPicker, openDatePicker } from './date-picker.js';
import { escapeHtml, renderIconHtml } from './utils.js';
import { loadAccounts, getExchangeRates, getAiBookConfig } from './store.js';
import { getDisplayAssetIcon } from './assets.js';
import { matchAccountByPaymentMethod, recognizeReceiptImage, sanitizeDisplayText, SOURCE_LABELS } from './ai-book.js';

let currentIconName = "restaurant-outline";
let currentType = "expense";
let currentCategory = "餐饮";
let currentAccountId = null;
let transferFromId = null;
let transferToId = null;
let editingId = null;
let editingTx = null;
let closeModalTimer = null;
let keypadDateValue = ''; // 记账键盘选择的完整日期 YYYY-MM-DD

const keypadController = createKeypadController();
let saveCallback = null;
let deleteCallback = null;

function renderGrid(grid, categories, isActiveFirst) {
    if (!grid) return;
    const catsHtml = categories.map((cat, index) => `
        <div class="category-item ${isActiveFirst && index === 0 ? 'active' : ''}" data-name="${escapeHtml(cat.name)}" data-icon="${escapeHtml(cat.icon)}" ${cat.id && cat.id.startsWith('custom_') ? `data-custom-id="${escapeHtml(cat.id)}"` : ''}>
            <div class="cat-icon"><ion-icon name="${escapeHtml(cat.icon)}"></ion-icon></div>
            <span>${escapeHtml(cat.name)}</span>
        </div>
    `).join('');

    const addBtnHtml = `
        <div class="category-item add-category-btn" data-type="${grid.id === 'expenseCategories' ? 'expense' : 'income'}">
            <div class="cat-icon" style="background: #f2f2f7;"><ion-icon name="add-outline"></ion-icon></div>
            <span>添加</span>
        </div>
    `;

    grid.innerHTML = catsHtml + addBtnHtml;
}

export function renderCategoryGrids() {
    const expenseGrid = document.getElementById('expenseCategories');
    const incomeGrid = document.getElementById('incomeCategories');

    renderGrid(expenseGrid, getCategories('expense'), true);
    renderGrid(incomeGrid, getCategories('income'), true);
}

/**
 * 打开图标选择器
 * @param {Function} onSelect - 回调，参数为选中的 icon name
 */
export function openIconPicker(onSelect) {
    const container = document.getElementById('customDialogContainer');
    if (!container) return;

    const iconsHtml = CATEGORY_ICONS.map(icon => `
        <div class="icon-pick-item" data-icon="${icon}">
            <ion-icon name="${icon}"></ion-icon>
        </div>
    `).join('');

    container.innerHTML = `
        <div class="dialog-overlay active">
            <div class="dialog-box" style="max-width: 90vw; max-height: 70vh; display: flex; flex-direction: column;">
                <div class="dialog-title">选择图标</div>
                <div class="icon-pick-grid" style="flex: 1; overflow-y: auto; padding: 8px 0;">
                    ${iconsHtml}
                </div>
                <div class="dialog-actions" style="margin-top: 12px;">
                    <button class="dialog-btn dialog-btn-cancel" id="iconPickCancelBtn">取消</button>
                </div>
            </div>
        </div>
    `;

    container.querySelectorAll('.icon-pick-item').forEach(item => {
        item.onclick = () => {
            const icon = item.getAttribute('data-icon');
            container.innerHTML = '';
            if (onSelect) onSelect(icon);
        };
    });

    document.getElementById('iconPickCancelBtn').onclick = () => {
        container.innerHTML = '';
        if (onSelect) onSelect(null);
    };
}

async function handleAddCustomCategory(type) {
    const name = await showPrompt('输入分类名称：', '', '新增分类');
    if (!name || !name.trim()) return;

    // 打开图标选择器，用户取消时中止新增
    const selectedIcon = await new Promise(resolve => {
        openIconPicker((icon) => {
            resolve(icon);
        });
    });
    if (!selectedIcon) return;

    addCustomCategory(type, { icon: selectedIcon, name: name.trim() });
    renderCategoryGrids();
}

export function renderTransactions(groupedData) {
    const listContainer = document.getElementById('transactionList');
    if (!listContainer) return;

    listContainer.innerHTML = '';

    if (groupedData.length === 0) {
        listContainer.innerHTML = '<div style="text-align:center; padding: 40px; color: var(--text-secondary);">暂无账单数据，记一笔吧</div>';
        return;
    }

    const accounts = loadAccounts();
    const accNameMap = {};
    accounts.forEach(a => { accNameMap[a.id] = a.name; });

    groupedData.forEach(dayGroup => {
        const headerHtml = `
            <div class="day-header">
                <div>${dayGroup.date} ${dayGroup.day}</div>
                <div class="day-header-right">
                    ${parseFloat(dayGroup.income) > 0 ? `<span>收入: ${dayGroup.income}</span>` : ''}
                    <span>支出: ${dayGroup.expense}</span>
                </div>
            </div>
        `;

        const transactionsHtml = dayGroup.transactions.map(t => {
            if (t.type === 'transfer') {
                const fromName = (t.fromAccountId && accNameMap[t.fromAccountId]) || t.fromAccountName || '转出账户';
                const toName = (t.toAccountId && accNameMap[t.toAccountId]) || t.toAccountName || '转入账户';
                const fromAmt = parseFloat(t.amount || 0).toFixed(2);
                const isCrossCurrency = t.fromCurrency && t.toCurrency && t.fromCurrency !== t.toCurrency;
                const amountText = isCrossCurrency
                    ? `${fromAmt} ${escapeHtml(t.fromCurrency)} → ${parseFloat(t.toAmount || t.amount || 0).toFixed(2)} ${escapeHtml(t.toCurrency)}`
                    : fromAmt;
                return `
                <div class="transaction-item" data-id="${t.id}">
                    <div class="t-icon-wrap">
                        <ion-icon name="swap-horizontal-outline"></ion-icon>
                    </div>
                    <div class="t-details">
                        <div class="t-title">转账 <span class="t-account-tag">${escapeHtml(fromName)} → ${escapeHtml(toName)}</span>${t.note ? `<span style="font-size:12px;color:#999;font-weight:normal;"> - ${escapeHtml(t.note)}</span>` : ''}</div>
                    </div>
                    <div class="t-amount transfer">
                        ${amountText}
                    </div>
                </div>
                `;
            }

            const accName = (t.accountId && accNameMap[t.accountId]) || t.accountName || '';
            const accTagHtml = accName ? `<span class="t-account-tag">${escapeHtml(accName)}</span>` : '';
            return `
            <div class="transaction-item" data-id="${t.id}">
                <div class="t-icon-wrap">
                    <ion-icon name="${escapeHtml(t.icon)}"></ion-icon>
                </div>
                <div class="t-details">
                    <div class="t-title">${escapeHtml(t.title)} ${accTagHtml}${t.note ? `<span style="font-size:12px;color:#999;font-weight:normal;"> - ${escapeHtml(t.note)}</span>` : ''}</div>
                </div>
                <div class="t-amount ${t.type}">
                    ${t.type === 'expense' ? '-' : '+'}${parseFloat(t.amount || 0).toFixed(2)}
                </div>
            </div>
            `;
        }).join('');

        const groupDiv = document.createElement('div');
        groupDiv.className = 'day-group';
        groupDiv.innerHTML = headerHtml + transactionsHtml;

        listContainer.appendChild(groupDiv);
    });
}

export function updateHeaderSummary(monthIncome, monthExpense) {
    const topInc = document.getElementById('topIncomeValue');
    const topExp = document.getElementById('topExpenseValue');
    if (topInc) topInc.textContent = (monthIncome || 0).toFixed(2);
    if (topExp) topExp.textContent = (monthExpense || 0).toFixed(2);
}

/**
 * 设置滑动切换月份
 * @param {Function} onMonthChange - 回调函数，参数为新的月份字符串 YYYY-MM
 */
export function setupScrollMonthSwitch(onMonthChange) {
    const mainContent = document.querySelector('.main-content');
    if (!mainContent) return;

    let isSwitching = false;
    let indicator = null;

    function showIndicator(text) {
        if (!indicator) {
            indicator = document.createElement('div');
            indicator.className = 'month-switch-indicator';
            document.getElementById('tab-details').prepend(indicator);
        }
        indicator.textContent = text;
        indicator.classList.add('visible');
    }

    function hideIndicator() {
        if (indicator) {
            indicator.classList.remove('visible');
        }
    }

    function switchMonth(direction) {
        if (isSwitching) return;
        isSwitching = true;

        const displayYear = document.getElementById('displayYear');
        const displayMonth = document.getElementById('displayMonth');
        let year = parseInt(displayYear.textContent);
        let month = parseInt(displayMonth.textContent);

        if (direction === 'next') {
            month++;
            if (month > 12) { month = 1; year++; }
        } else {
            month--;
            if (month < 1) { month = 12; year--; }
        }

        const mm = String(month).padStart(2, '0');
        const newMonth = `${year}-${mm}`;

        displayYear.textContent = year;
        displayMonth.textContent = `${mm}月`;

        showIndicator(direction === 'next' ? `${year}年${mm}月 ↓` : `${year}年${mm}月 ↑`);
        onMonthChange(newMonth);

        setTimeout(() => {
            hideIndicator();
            isSwitching = false;
        }, 800);
    }

    mainContent.addEventListener('wheel', (e) => {
        // 只在明细页面生效
        const detailsTab = document.getElementById('tab-details');
        if (!detailsTab || !detailsTab.classList.contains('active')) return;

        const scrollTop = mainContent.scrollTop;
        const scrollHeight = mainContent.scrollHeight;
        const clientHeight = mainContent.clientHeight;
        const atTop = scrollTop <= 2;
        const atBottom = scrollTop + clientHeight >= scrollHeight - 2;

        // 向下滚到底部再滚 → 上一个月（更早）
        if (atBottom && e.deltaY > 0) {
            e.preventDefault();
            switchMonth('prev');
        }
        // 向上滚到顶部再滚 → 下一个月（更新）
        else if (atTop && e.deltaY < 0) {
            e.preventDefault();
            switchMonth('next');
        }
    }, { passive: false });

    // 触摸滑动支持
    let touchStartY = 0;
    mainContent.addEventListener('touchstart', (e) => {
        touchStartY = e.touches[0].clientY;
    }, { passive: true });

    mainContent.addEventListener('touchmove', (e) => {
        const detailsTab = document.getElementById('tab-details');
        if (!detailsTab || !detailsTab.classList.contains('active')) return;

        const scrollTop = mainContent.scrollTop;
        const scrollHeight = mainContent.scrollHeight;
        const clientHeight = mainContent.clientHeight;
        const atTop = scrollTop <= 2;
        const atBottom = scrollTop + clientHeight >= scrollHeight - 2;
        const touchDeltaY = e.touches[0].clientY - touchStartY;

        // 手指上滑到底部 → 上一个月
        if (atBottom && touchDeltaY < -30) {
            e.preventDefault();
            switchMonth('prev');
            touchStartY = e.touches[0].clientY;
        }
        // 手指下滑到顶部 → 下一个月
        else if (atTop && touchDeltaY > 30) {
            e.preventDefault();
            switchMonth('next');
            touchStartY = e.touches[0].clientY;
        }
    }, { passive: false });
}

export function setupNavigation(onEditOpen, onTabChange) {
    const navItems = document.querySelectorAll('.nav-item:not(.fab-container)');
    const tabPanes = document.querySelectorAll('.tab-pane');
    const topHeader = document.getElementById('topHeader');

    navItems.forEach(item => {
        item.addEventListener('click', (e) => {
            e.preventDefault();
            navItems.forEach(nav => nav.classList.remove('active'));
            item.classList.add('active');

            const targetTabId = item.getAttribute('data-tab');
            if (targetTabId) {
                tabPanes.forEach(pane => {
                    pane.classList.remove('active');
                    if (pane.id === targetTabId) {
                        pane.classList.add('active');
                    }
                });

                if (topHeader) {
                    if (targetTabId === 'tab-details') {
                        topHeader.classList.remove('hidden');
                    } else {
                        topHeader.classList.add('hidden');
                    }
                }
                
                if (onTabChange) {
                    onTabChange(targetTabId);
                }
            }
        });
    });

    const listContainer = document.getElementById('transactionList');
    if (listContainer) {
        listContainer.addEventListener('click', (e) => {
            const item = e.target.closest('.transaction-item');
            if (item) {
                const id = item.getAttribute('data-id');
                if (id && onEditOpen) {
                    onEditOpen(parseInt(id, 10));
                }
            }
        });
    }

    const fab = document.getElementById('fabBtn');
    if (fab) {
        fab.addEventListener('click', () => {
            const btn = fab.querySelector('.fab-button');
            btn.style.transform = 'scale(0.92)';
            if (navigator.vibrate) navigator.vibrate(50);
            setTimeout(() => {
                btn.style.transform = '';
                openModalForNew();
            }, 100);
        });
    }
}

export function setupDateSelector(onMonthChange, initialMonth) {
    const displayYear = document.getElementById('displayYear');
    const displayMonth = document.getElementById('displayMonth');
    const dateSelector = document.getElementById('dateSelector');

    // 初始化显示
    const [initY, initM] = initialMonth.split('-');
    if (displayYear) displayYear.textContent = initY;
    if (displayMonth) displayMonth.textContent = `${initM}月`;

    // 点击日历图标打开自定义月份选择器
    if (dateSelector) {
        dateSelector.addEventListener('click', (e) => {
            e.preventDefault();
            const currentMonth = `${displayYear.textContent}-${displayMonth.textContent.replace('月', '')}`;
            openMonthPicker(currentMonth, (newMonth) => {
                const parts = newMonth.split('-');
                if (displayYear) displayYear.textContent = parts[0];
                if (displayMonth) displayMonth.textContent = `${parts[1]}月`;
                if (onMonthChange) onMonthChange(newMonth);
            });
        });
    }

    // 记账键盘的日期选择
    const keypadDateDisplay = document.getElementById('keypadDateDisplay');
    const keypadDateSelector = document.querySelector('.keypad-date-selector');

    const today = new Date();
    const yyyy = today.getFullYear();
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const dd = String(today.getDate()).padStart(2, '0');
    keypadDateValue = `${yyyy}-${mm}-${dd}`;

    if (keypadDateSelector) {
        keypadDateSelector.addEventListener('click', (e) => {
            e.preventDefault();
            openDatePicker(keypadDateValue, (selected) => {
                keypadDateValue = selected;
                if (selected === `${yyyy}-${mm}-${dd}`) {
                    keypadDateDisplay.textContent = '今天';
                } else {
                    const [, m, d] = selected.split('-');
                    keypadDateDisplay.textContent = `${m}-${d}`;
                }
            });
        });
    }
}

/**
 * 获取当前键盘选择的日期值
 */
export function getKeypadDateValue() {
    if (!keypadDateValue) {
        const today = new Date();
        return `${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}-${String(today.getDate()).padStart(2,'0')}`;
    }
    return keypadDateValue;
}

function updateAmountDisplay() {
    const amountDisplay = document.getElementById('amountDisplay');
    if (amountDisplay) amountDisplay.textContent = keypadController.getDisplayAmount();
    if (currentType === 'transfer') {
        updateTransferRateHint();
    }
}

function getTransferToAmount(amountNum, fromAcc, toAcc) {
    const fromCur = (fromAcc && fromAcc.currency) || 'CNY';
    const toCur = (toAcc && toAcc.currency) || 'CNY';
    if (fromCur === toCur) return amountNum;
    const rates = getExchangeRates();
    const fromRate = rates[fromCur] || 1;
    const toRate = rates[toCur] || 1;
    return Math.round((amountNum * fromRate / toRate) * 100) / 100;
}

function updateTransferRateHint() {
    const hintEl = document.getElementById('transferRateHint');
    if (!hintEl) return;
    if (currentType !== 'transfer') {
        hintEl.classList.add('hidden');
        return;
    }
    const accounts = loadAccounts();
    const fromAcc = transferFromId ? accounts.find(a => a.id === transferFromId) : null;
    const toAcc = transferToId ? accounts.find(a => a.id === transferToId) : null;
    const fromCur = (fromAcc && fromAcc.currency) || 'CNY';
    const toCur = (toAcc && toAcc.currency) || 'CNY';
    if (!fromAcc || !toAcc || fromCur === toCur) {
        hintEl.classList.add('hidden');
        return;
    }
    const raw = keypadController.getCurrentAmount();
    const num = evaluateExpression(raw);
    const converted = getTransferToAmount(num, fromAcc, toAcc);
    hintEl.textContent = `按参考汇率折合转入：≈ ${converted.toFixed(2)} ${toCur}`;
    hintEl.classList.remove('hidden');
}

function updateTransferUI() {
    const accounts = loadAccounts();
    const fromAcc = transferFromId ? accounts.find(a => a.id === transferFromId) : null;
    const toAcc = transferToId ? accounts.find(a => a.id === transferToId) : null;

    const fromIcon = document.getElementById('transferFromIcon');
    const fromName = document.getElementById('transferFromName');
    const fromBal = document.getElementById('transferFromBalance');
    if (fromIcon && fromName && fromBal) {
        if (fromAcc) {
            fromIcon.innerHTML = renderIconHtml(getDisplayAssetIcon(fromAcc));
            fromName.textContent = fromAcc.name;
            const cur = fromAcc.currency && fromAcc.currency !== 'CNY' ? ` ${fromAcc.currency}` : '';
            fromBal.textContent = `余额 ${(fromAcc.balance || 0).toFixed(2)}${cur}`;
        } else {
            fromIcon.innerHTML = '<ion-icon name="wallet-outline"></ion-icon>';
            fromName.textContent = '请选择';
            fromBal.textContent = '--';
        }
    }

    const toIcon = document.getElementById('transferToIcon');
    const toName = document.getElementById('transferToName');
    const toBal = document.getElementById('transferToBalance');
    if (toIcon && toName && toBal) {
        if (toAcc) {
            toIcon.innerHTML = renderIconHtml(getDisplayAssetIcon(toAcc));
            toName.textContent = toAcc.name;
            const cur = toAcc.currency && toAcc.currency !== 'CNY' ? ` ${toAcc.currency}` : '';
            toBal.textContent = `余额 ${(toAcc.balance || 0).toFixed(2)}${cur}`;
        } else {
            toIcon.innerHTML = '<ion-icon name="card-outline"></ion-icon>';
            toName.textContent = '请选择';
            toBal.textContent = '--';
        }
    }

    updateTransferRateHint();
}

function setTransferModeUI(enabled) {
    const transferBar = document.getElementById('transferAccountsBar');
    const rateHint = document.getElementById('transferRateHint');
    const backToCatBtn = document.getElementById('backToCatBtn');
    const accountSelector = document.getElementById('keypadAccountSelector');
    const stepCategory = document.getElementById('stepCategory');
    const stepAmount = document.getElementById('stepAmount');
    const selectedCatIcon = document.getElementById('selectedCatIcon');
    const selectedCatName = document.getElementById('selectedCatName');

    if (enabled) {
        if (stepCategory) stepCategory.classList.add('hidden');
        if (stepAmount) stepAmount.classList.remove('hidden');
        if (transferBar) transferBar.classList.remove('hidden');
        if (backToCatBtn) backToCatBtn.style.visibility = 'hidden';
        if (accountSelector) accountSelector.style.display = 'none';
        if (selectedCatIcon) selectedCatIcon.setAttribute('name', 'swap-horizontal-outline');
        if (selectedCatName) selectedCatName.textContent = '转账';

        // 若未选且有至少 2 个账户，默认选中前两个不同账户
        const accounts = loadAccounts();
        if (!transferFromId && accounts.length >= 1) transferFromId = accounts[0].id;
        if (!transferToId && accounts.length >= 2) {
            const other = accounts.find(a => a.id !== transferFromId);
            transferToId = other ? other.id : null;
        }
        updateTransferUI();
    } else {
        if (transferBar) transferBar.classList.add('hidden');
        if (rateHint) rateHint.classList.add('hidden');
        if (backToCatBtn) backToCatBtn.style.visibility = 'visible';
        if (accountSelector) accountSelector.style.display = 'flex';
    }
}

function updateAccountPillUI() {
    const iconEl = document.getElementById('keypadAccountIcon');
    const nameEl = document.getElementById('keypadAccountDisplay');
    if (!iconEl || !nameEl) return;

    const accounts = loadAccounts();
    const acc = currentAccountId ? accounts.find(a => a.id === currentAccountId) : null;
    if (acc) {
        iconEl.innerHTML = renderIconHtml(getDisplayAssetIcon(acc));
        nameEl.textContent = acc.name;
    } else {
        iconEl.innerHTML = '<ion-icon name="wallet-outline"></ion-icon>';
        nameEl.textContent = '不选账户';
    }
}

/**
 * 打开资产账户选择器弹窗
 * @param {string|null} selectedId
 * @param {Function} onSelect - 参数为选中的账户对象或 null
 * @param {{ allowNone?: boolean, title?: string, excludeId?: string|null }} [options]
 */
export function openAccountPicker(selectedId, onSelect, options = {}) {
    const { allowNone = true, title = '选择账户', excludeId = null } = options;
    let container = document.getElementById('customDialogContainer');
    if (!container) {
        container = document.createElement('div');
        container.id = 'customDialogContainer';
        document.body.appendChild(container);
    }

    const accounts = loadAccounts().filter(a => !excludeId || a.id !== excludeId);
    const noneHtml = allowNone ? `
        <div class="account-picker-item ${!selectedId ? 'active' : ''}" data-acc-id="">
            <div class="account-picker-icon"><ion-icon name="close-circle-outline"></ion-icon></div>
            <div class="account-picker-info">
                <div class="account-picker-name">不选账户</div>
                <div class="account-picker-balance">不关联资产余额变动</div>
            </div>
            ${!selectedId ? '<ion-icon name="checkmark-outline" class="account-picker-check"></ion-icon>' : ''}
        </div>
    ` : '';

    const listHtml = accounts.map(acc => {
        const isActive = acc.id === selectedId;
        const cur = acc.currency && acc.currency !== 'CNY' ? ` ${escapeHtml(acc.currency)}` : '';
        return `
            <div class="account-picker-item ${isActive ? 'active' : ''}" data-acc-id="${escapeHtml(acc.id)}">
                <div class="account-picker-icon">${renderIconHtml(getDisplayAssetIcon(acc))}</div>
                <div class="account-picker-info">
                    <div class="account-picker-name">${escapeHtml(acc.name)}</div>
                    <div class="account-picker-balance">余额：${(acc.balance || 0).toFixed(2)}${cur}</div>
                </div>
                ${isActive ? '<ion-icon name="checkmark-outline" class="account-picker-check"></ion-icon>' : ''}
            </div>
        `;
    }).join('');

    const emptyHint = accounts.length === 0
        ? '<div style="text-align:center; padding: 18px 0; font-size: 13px; color: #999;">暂无资产账户，请先到「资产」页添加</div>'
        : '';

    container.innerHTML = `
        <div class="dialog-overlay active">
            <div class="dialog-box" style="max-width: 340px; max-height: 70vh; display: flex; flex-direction: column;">
                <div class="dialog-title">${escapeHtml(title)}</div>
                <div class="account-picker-list">
                    ${noneHtml}
                    ${listHtml}
                    ${emptyHint}
                </div>
                <div class="dialog-actions" style="margin-top: 14px;">
                    <button class="dialog-btn dialog-btn-cancel" id="accountPickerCancelBtn">取消</button>
                </div>
            </div>
        </div>
    `;

    container.querySelectorAll('.account-picker-item').forEach(item => {
        item.onclick = () => {
            const id = item.getAttribute('data-acc-id');
            const selected = id ? (accounts.find(a => a.id === id) || null) : null;
            container.innerHTML = '';
            if (onSelect) onSelect(selected);
        };
    });

    document.getElementById('accountPickerCancelBtn').onclick = () => {
        container.innerHTML = '';
    };
}

function closeModal() {
    const modal = document.getElementById('addModal');
    const stepCategory = document.getElementById('stepCategory');
    const stepAmount = document.getElementById('stepAmount');
    const typeToggle = document.getElementById('modalTypeToggle');
    const noteInput = document.getElementById('txNote');
    
    if (modal) modal.classList.remove('active');
    if (closeModalTimer) {
        clearTimeout(closeModalTimer);
    }
    closeModalTimer = setTimeout(() => {
        closeModalTimer = null;
        if(stepAmount) stepAmount.classList.add('hidden');
        if(stepCategory) stepCategory.classList.remove('hidden');
        if(typeToggle) typeToggle.style.visibility = 'visible';
        keypadController.reset();
        editingId = null;
        editingTx = null;
        currentAccountId = null;
        transferFromId = null;
        transferToId = null;
        setTransferModeUI(false);
        if(noteInput) noteInput.value = '';
        updateAmountDisplay();
        updateAccountPillUI();
    }, 300);
}

export function initModal(onSave, onDelete) {
    saveCallback = onSave;
    deleteCallback = onDelete;
    
    const typeBtns = document.querySelectorAll('.type-btn');
    const expenseGrid = document.getElementById('expenseCategories');
    const incomeGrid = document.getElementById('incomeCategories');
    const stepCategory = document.getElementById('stepCategory');
    const stepAmount = document.getElementById('stepAmount');
    const typeToggle = document.getElementById('modalTypeToggle');
    const selectedCatIcon = document.getElementById('selectedCatIcon');
    const selectedCatName = document.getElementById('selectedCatName');
    const noteInput = document.getElementById('txNote');
    
    // Type Toggle
    typeBtns.forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            typeBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');

            currentType = btn.getAttribute('data-type');
            if (currentType === 'transfer') {
                setTransferModeUI(true);
                updateAmountDisplay();
            } else {
                setTransferModeUI(false);
                if (stepAmount) stepAmount.classList.add('hidden');
                if (stepCategory) stepCategory.classList.remove('hidden');
                if (currentType === 'expense') {
                    if (expenseGrid) expenseGrid.classList.remove('hidden');
                    if (incomeGrid) incomeGrid.classList.add('hidden');
                } else {
                    if (incomeGrid) incomeGrid.classList.remove('hidden');
                    if (expenseGrid) expenseGrid.classList.add('hidden');
                }
            }
        });
    });

    // Transfer account selectors & swap
    const transferFromBox = document.getElementById('transferFromBox');
    const transferToBox = document.getElementById('transferToBox');
    const swapTransferBtn = document.getElementById('swapTransferAccountsBtn');

    if (transferFromBox) {
        transferFromBox.addEventListener('click', () => {
            openAccountPicker(transferFromId, (selected) => {
                if (!selected) return;
                if (selected.id === transferToId) {
                    transferToId = transferFromId;
                }
                transferFromId = selected.id;
                updateTransferUI();
            }, { allowNone: false, title: '选择转出账户' });
        });
    }

    if (transferToBox) {
        transferToBox.addEventListener('click', () => {
            openAccountPicker(transferToId, (selected) => {
                if (!selected) return;
                if (selected.id === transferFromId) {
                    transferFromId = transferToId;
                }
                transferToId = selected.id;
                updateTransferUI();
            }, { allowNone: false, title: '选择转入账户' });
        });
    }

    if (swapTransferBtn) {
        swapTransferBtn.addEventListener('click', () => {
            const tmp = transferFromId;
            transferFromId = transferToId;
            transferToId = tmp;
            updateTransferUI();
        });
    }

    // Delegated Category click + long-press delete
    let longPressTimer = null;
    let longPressTriggered = false;

    [expenseGrid, incomeGrid].forEach(grid => {
        if (!grid) return;

        // 长按删除自定义分类
        grid.addEventListener('touchstart', (e) => {
            const item = e.target.closest('.category-item');
            if (!item || item.classList.contains('add-category-btn') || !item.getAttribute('data-custom-id')) return;
            longPressTriggered = false;
            longPressTimer = setTimeout(async () => {
                longPressTriggered = true;
                const customId = item.getAttribute('data-custom-id');
                const catName = item.getAttribute('data-name');
                const type = grid.id === 'expenseCategories' ? 'expense' : 'income';
                const confirmed = await showConfirm(`确定删除自定义分类「${catName}」吗？`);
                if (confirmed) {
                    deleteCustomCategory(type, customId);
                    renderCategoryGrids();
                }
            }, 600);
        }, { passive: true });

        grid.addEventListener('touchend', () => {
            if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
        });

        grid.addEventListener('touchmove', () => {
            if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
        });

        grid.addEventListener('click', async (e) => {
            // 如果长按已触发，阻止后续点击
            if (longPressTriggered) { longPressTriggered = false; return; }

            const item = e.target.closest('.category-item');
            if (!item) return;

            // 点击了"添加"按钮
            if (item.classList.contains('add-category-btn')) {
                const type = item.getAttribute('data-type');
                await handleAddCustomCategory(type);
                return;
            }

            grid.querySelectorAll('.category-item').forEach(sibling => sibling.classList.remove('active'));
            item.classList.add('active');

            const iconName = item.getAttribute('data-icon') || item.querySelector('ion-icon').getAttribute('name');
            const catName = item.getAttribute('data-name') || item.querySelector('span').textContent;

            currentCategory = catName;
            currentIconName = iconName;
            if(selectedCatIcon) selectedCatIcon.setAttribute('name', iconName);
            if(selectedCatName) selectedCatName.textContent = catName;

            stepCategory.classList.add('hidden');
            stepAmount.classList.remove('hidden');
            if(typeToggle) typeToggle.style.visibility = 'hidden';

            updateAmountDisplay();
        });
    });

    // Back to Category
    const backToCatBtn = document.getElementById('backToCatBtn');
    if (backToCatBtn) {
        backToCatBtn.addEventListener('click', () => {
            stepAmount.classList.add('hidden');
            stepCategory.classList.remove('hidden');
            if(typeToggle) typeToggle.style.visibility = 'visible';
        });
    }

    // Account selector binding
    const keypadAccountSelector = document.getElementById('keypadAccountSelector');
    if (keypadAccountSelector) {
        keypadAccountSelector.addEventListener('click', (e) => {
            e.preventDefault();
            openAccountPicker(currentAccountId, (selected) => {
                currentAccountId = selected ? selected.id : null;
                updateAccountPillUI();
            }, { allowNone: true, title: '选择关联账户' });
        });
    }

    // Keypad binding
    const numKeys = document.querySelectorAll('.num-key');
    numKeys.forEach(key => {
        key.addEventListener('click', () => {
            keypadController.handleNumKey(key.textContent);
            updateAmountDisplay();
        });
    });

    const opKeys = document.querySelectorAll('.num-operator');
    opKeys.forEach(key => {
        key.addEventListener('click', () => {
            keypadController.handleOperator(key.textContent);
            updateAmountDisplay();
        });
    });

    const keyDelete = document.getElementById('keyDelete');
    if (keyDelete) {
        keyDelete.addEventListener('click', () => {
            keypadController.handleDelete();
            updateAmountDisplay();
        });
    }

    const keyClear = document.getElementById('keyClear');
    if (keyClear) {
        keyClear.addEventListener('click', () => {
            keypadController.handleClear();
            updateAmountDisplay();
        });
    }

    const handleSave = async (closeAfter) => {
        // 如果有算式，先自动计算出结果
        if (keypadController.hasOperator()) {
            keypadController.evaluateMath();
            updateAmountDisplay();
        }

        const amountStr = keypadController.getCurrentAmount();
        const amountNum = parseFloat(amountStr);
        if (!Number.isFinite(amountNum) || amountNum <= 0) {
            await showAlert("请输入有效金额");
            return;
        }

        let dateVal = getKeypadDateValue();
        const txId = editingId || Date.now();
        const baseTx = editingTx ? { ...editingTx } : {};
        let newTx;

        if (currentType === 'transfer') {
            const accounts = loadAccounts();
            const fromAcc = transferFromId ? accounts.find(a => a.id === transferFromId) : null;
            const toAcc = transferToId ? accounts.find(a => a.id === transferToId) : null;
            if (!fromAcc || !toAcc) {
                await showAlert('请选择转出账户和转入账户');
                return;
            }
            if (fromAcc.id === toAcc.id) {
                await showAlert('转出账户和转入账户不能相同');
                return;
            }
            const toAmountNum = getTransferToAmount(amountNum, fromAcc, toAcc);
            newTx = {
                ...baseTx,
                id: txId,
                type: 'transfer',
                title: '转账',
                icon: 'swap-horizontal-outline',
                amount: amountNum.toFixed(2),
                toAmount: toAmountNum.toFixed(2),
                fromAccountId: fromAcc.id,
                toAccountId: toAcc.id,
                fromAccountName: fromAcc.name,
                toAccountName: toAcc.name,
                fromCurrency: fromAcc.currency || 'CNY',
                toCurrency: toAcc.currency || 'CNY',
                accountId: null,
                accountName: '',
                date: dateVal,
                note: noteInput ? noteInput.value : ''
            };
        } else {
            const matchedAcc = currentAccountId ? loadAccounts().find(a => a.id === currentAccountId) : null;
            newTx = {
                ...baseTx,
                id: txId,
                type: currentType,
                title: currentCategory,
                icon: currentIconName,
                amount: amountStr,
                date: dateVal,
                note: noteInput ? noteInput.value : '',
                accountId: currentAccountId || null,
                accountName: matchedAcc ? matchedAcc.name : ''
            };
        }

        if (saveCallback) saveCallback(newTx);

        if (closeAfter) {
            closeModal();
        } else if (currentType === 'transfer') {
            // 转账模式下“再记”保持在转账界面，仅重置金额与备注
            keypadController.reset();
            if (noteInput) noteInput.value = '';
            editingId = null;
            editingTx = null;
            updateTransferUI();
            updateAmountDisplay();
        } else {
            // 继续记一笔：回到分类选择页
            const stepCategory = document.getElementById('stepCategory');
            const stepAmount = document.getElementById('stepAmount');
            const typeToggle = document.getElementById('modalTypeToggle');
            
            if(stepAmount) stepAmount.classList.add('hidden');
            if(stepCategory) stepCategory.classList.remove('hidden');
            if(typeToggle) typeToggle.style.visibility = 'visible';
            
            keypadController.reset();
            updateAmountDisplay();
            if(noteInput) noteInput.value = '';
            editingId = null;
            editingTx = null;
            currentAccountId = null;
            updateAccountPillUI();
        }
    };

    const keySubmit = document.getElementById('keySubmit');
    if (keySubmit) {
        keySubmit.addEventListener('click', () => handleSave(true));
    }

    const keySubmitAnother = document.getElementById('keySubmitAnother');
    if (keySubmitAnother) {
        keySubmitAnother.addEventListener('click', () => handleSave(false));
    }

    const keyDeleteTxButton = document.getElementById('keyDeleteTxButton');
    if (keyDeleteTxButton) {
        keyDeleteTxButton.addEventListener('click', async () => {
            if (!editingId) return;
            const confirmed = await showConfirm('确定要删除这条记账记录吗？');
            if (!confirmed) return;
            if (deleteCallback) deleteCallback(editingId);
            closeModal();
        });
    }

    // Modal Close
    const closeModalBtn = document.getElementById('closeModalBtn');
    if (closeModalBtn) closeModalBtn.addEventListener('click', closeModal);
    
    const modal = document.getElementById('addModal');
    if (modal) {
        modal.addEventListener('click', (e) => {
            if (e.target === modal) closeModal();
        });
    }

    // 选图/拍照 AI 识账按钮
    const scanReceiptBtn = document.getElementById('scanReceiptBtn');
    const receiptImageInput = document.getElementById('receiptImageInput');
    if (scanReceiptBtn && receiptImageInput) {
        scanReceiptBtn.addEventListener('click', () => {
            receiptImageInput.click();
        });
        receiptImageInput.addEventListener('change', async (e) => {
            const file = e.target.files && e.target.files[0];
            receiptImageInput.value = '';
            if (!file) return;

            scanReceiptBtn.disabled = true;
            scanReceiptBtn.style.opacity = '0.45';
            try {
                const res = await recognizeReceiptImage(file, getAiBookConfig());
                if (res && res.ok && res.data) {
                    openModalForNew(res.data);
                    if (res.warning) {
                        await showAlert(res.warning, '识别提示');
                    }
                } else if (res && res.needCloudSetup) {
                    const goConfig = await showConfirm(res.message + '\n\n是否现在前往配置？', '需要开启识图服务');
                    if (goConfig) {
                        closeModal();
                        const mineNav = document.querySelector('.nav-item[data-tab="tab-mine"]');
                        if (mineNav) mineNav.click();
                        const aiHeader = document.getElementById('aiGuideHeader');
                        if (aiHeader) aiHeader.click();
                    }
                } else {
                    await showAlert((res && res.message) || '未能识别出有效交易信息，请重试。', '识别失败');
                }
            } catch (err) {
                await showAlert('识图出错：' + (err.message || '未知错误'), '识别失败');
            } finally {
                scanReceiptBtn.disabled = false;
                scanReceiptBtn.style.opacity = '1';
            }
        });
    }
}

export function openModalForNew(prefill) {
    if (closeModalTimer) {
        clearTimeout(closeModalTimer);
        closeModalTimer = null;
    }
    editingId = null;
    editingTx = null;
    currentAccountId = (prefill && prefill.accountId) ? prefill.accountId : null;
    let matchedAccountName = '';
    if (!currentAccountId && prefill && prefill.paymentMethod) {
        const matchedAccount = matchAccountByPaymentMethod(prefill.paymentMethod, loadAccounts());
        if (matchedAccount) {
            currentAccountId = matchedAccount.id;
            matchedAccountName = matchedAccount.name || '';
        }
    }
    const aiSourceBadge = document.getElementById('aiSourceBadge');
    if (aiSourceBadge) {
        if (prefill && prefill.source) {
            const label = SOURCE_LABELS[prefill.source] || prefill.source;
            const accHint = matchedAccountName
                ? ` · 已匹配账户：${matchedAccountName}`
                : (prefill.paymentMethod ? ` · 识别付款：${prefill.paymentMethod}` : '');
            aiSourceBadge.textContent = `来源：${label}${accHint}`;
            aiSourceBadge.classList.remove('hidden');
        } else {
            aiSourceBadge.classList.add('hidden');
            aiSourceBadge.textContent = '';
        }
    }
    transferFromId = (prefill && prefill.fromAccountId) ? prefill.fromAccountId : null;
    transferToId = (prefill && prefill.toAccountId) ? prefill.toAccountId : null;
    keypadController.reset();
    setTransferModeUI(false);
    updateAccountPillUI();

    const typeBtns = document.querySelectorAll('.type-btn');
    const expenseGrid = document.getElementById('expenseCategories');
    const incomeGrid = document.getElementById('incomeCategories');
    const stepCategory = document.getElementById('stepCategory');
    const stepAmount = document.getElementById('stepAmount');
    const typeToggle = document.getElementById('modalTypeToggle');
    const keySubmitAnother = document.getElementById('keySubmitAnother');
    const keyDeleteTxButton = document.getElementById('keyDeleteTxButton');
    const noteInput = document.getElementById('txNote');
    const keypadDateDisplay = document.getElementById('keypadDateDisplay');
    const modal = document.getElementById('addModal');
    const selectedCatIcon = document.getElementById('selectedCatIcon');
    const selectedCatName = document.getElementById('selectedCatName');

    if (noteInput) {
        const rawNote = prefill ? (prefill.note || "") : "";
        noteInput.value = (prefill && prefill.source) ? sanitizeDisplayText(rawNote) : rawNote;
    }
    if (keySubmitAnother) keySubmitAnother.style.display = 'block';
    if (keyDeleteTxButton) keyDeleteTxButton.style.display = 'none';

    // 设置收支类型
    if (prefill && prefill.type) {
        currentType = prefill.type;
    } else {
        currentType = 'expense';
    }

    typeBtns.forEach(b => b.classList.remove('active'));
    if (currentType === 'expense' && typeBtns[0]) {
        typeBtns[0].classList.add('active');
    } else if (currentType === 'income' && typeBtns[1]) {
        typeBtns[1].classList.add('active');
    }

    // 设置分类（非转账模式）
    if (currentType === 'transfer') {
        if (typeBtns[2]) typeBtns[2].classList.add('active');
        setTransferModeUI(true);
    } else if (prefill && prefill.category) {
        currentCategory = prefill.category;
        currentIconName = prefill.icon || 'ellipsis-horizontal-outline';
    } else {
        const grid = currentType === 'expense' ? expenseGrid : incomeGrid;
        if (grid) {
            const items = grid.querySelectorAll('.category-item:not(.add-category-btn)');
            items.forEach(i => i.classList.remove('active'));
            if (items.length > 0) {
                items[0].classList.add('active');
                currentCategory = items[0].getAttribute('data-name') || items[0].querySelector('span').textContent;
                currentIconName = items[0].getAttribute('data-icon') || items[0].querySelector('ion-icon').getAttribute('name');
            }
        }
    }

    if (currentType !== 'transfer') {
        if (expenseGrid) {
            if (currentType === 'expense') {
                expenseGrid.classList.remove('hidden');
            } else {
                expenseGrid.classList.add('hidden');
            }
        }
        if (incomeGrid) {
            if (currentType === 'income') {
                incomeGrid.classList.remove('hidden');
            } else {
                incomeGrid.classList.add('hidden');
            }
        }
    }

    // 设置日期
    const today2 = new Date();
    if (prefill && prefill.date) {
        keypadDateValue = prefill.date;
        if (keypadDateDisplay) {
            const [, m, d] = prefill.date.split('-');
            const ty = today2.getFullYear(), tm = String(today2.getMonth() + 1).padStart(2, '0'), td = String(today2.getDate()).padStart(2, '0');
            if (prefill.date === `${ty}-${tm}-${td}`) {
                keypadDateDisplay.textContent = '今天';
            } else {
                keypadDateDisplay.textContent = `${m}-${d}`;
            }
        }
    } else {
        keypadDateValue = `${today2.getFullYear()}-${String(today2.getMonth() + 1).padStart(2, '0')}-${String(today2.getDate()).padStart(2, '0')}`;
        if (keypadDateDisplay) {
            keypadDateDisplay.textContent = '今天';
        }
    }

    // 解析并严格校验预填金额，防止标点或非数字写入键盘
    let prefillAmountStr = '';
    if (prefill && prefill.amount !== undefined && prefill.amount !== null && prefill.amount !== '') {
        const cleanedAmt = String(prefill.amount).replace(/[¥￥,\s+-]/g, '');
        const parsedAmt = parseFloat(cleanedAmt);
        if (Number.isFinite(parsedAmt) && parsedAmt > 0 && parsedAmt <= 9999999) {
            prefillAmountStr = parsedAmt.toFixed(2);
        }
    }

    // 如果有预填充数据，直接跳到金额输入步骤（转账模式已在上面打开）
    if (currentType === 'transfer') {
        if (prefillAmountStr) {
            keypadController.setAmount(prefillAmountStr);
        }
        if (typeToggle) typeToggle.style.visibility = 'visible';
        updateTransferRateHint();
    } else if (prefill && (prefillAmountStr || prefill.category)) {
        if (prefillAmountStr) {
            keypadController.setAmount(prefillAmountStr);
        }
        if (selectedCatIcon) selectedCatIcon.setAttribute('name', currentIconName);
        if (selectedCatName) selectedCatName.textContent = currentCategory;
        if (stepCategory) stepCategory.classList.add('hidden');
        if (stepAmount) stepAmount.classList.remove('hidden');
        if (typeToggle) typeToggle.style.visibility = 'hidden';
    } else {
        if (stepAmount) stepAmount.classList.add('hidden');
        if (stepCategory) stepCategory.classList.remove('hidden');
        if (typeToggle) typeToggle.style.visibility = 'visible';
    }

    updateAmountDisplay();
    if (modal) modal.classList.add('active');
}

export function openModalForEdit(tx) {
    if (closeModalTimer) {
        clearTimeout(closeModalTimer);
        closeModalTimer = null;
    }
    editingId = tx.id;
    editingTx = tx;
    currentAccountId = tx.accountId || null;
    transferFromId = tx.fromAccountId || null;
    transferToId = tx.toAccountId || null;
    keypadDateValue = tx.date;
    keypadController.setAmount(tx.amount.toString());
    currentType = tx.type;
    currentCategory = tx.title;
    currentIconName = tx.icon;
    updateAccountPillUI();

    const typeBtns = document.querySelectorAll('.type-btn');
    const stepCategory = document.getElementById('stepCategory');
    const stepAmount = document.getElementById('stepAmount');
    const typeToggle = document.getElementById('modalTypeToggle');
    const keySubmitAnother = document.getElementById('keySubmitAnother');
    const keyDeleteTxButton = document.getElementById('keyDeleteTxButton');
    const noteInput = document.getElementById('txNote');
    const keypadDateDisplay = document.getElementById('keypadDateDisplay');
    const selectedCatIcon = document.getElementById('selectedCatIcon');
    const selectedCatName = document.getElementById('selectedCatName');
    const modal = document.getElementById('addModal');
    const aiSourceBadge = document.getElementById('aiSourceBadge');
    if (aiSourceBadge) {
        aiSourceBadge.classList.add('hidden');
        aiSourceBadge.textContent = '';
    }

    if (noteInput) noteInput.value = tx.note || "";

    if (keypadDateDisplay) {
        const [, m, d] = tx.date.split('-');
        const today = new Date();
        const ty = today.getFullYear(), tm = String(today.getMonth() + 1).padStart(2, '0'), td = String(today.getDate()).padStart(2, '0');
        if (tx.date === `${ty}-${tm}-${td}`) {
            keypadDateDisplay.textContent = '今天';
        } else {
            keypadDateDisplay.textContent = `${m}-${d}`;
        }
    }

    if (selectedCatIcon) selectedCatIcon.setAttribute('name', currentIconName);
    if (selectedCatName) selectedCatName.textContent = currentCategory;

    // Type toggles sync UI
    typeBtns.forEach(b => b.classList.remove('active'));
    if (currentType === 'expense' && typeBtns.length > 0) {
        typeBtns[0].classList.add('active');
        setTransferModeUI(false);
    } else if (currentType === 'income' && typeBtns.length > 1) {
        typeBtns[1].classList.add('active');
        setTransferModeUI(false);
    } else if (currentType === 'transfer' && typeBtns.length > 2) {
        typeBtns[2].classList.add('active');
        setTransferModeUI(true);
    }

    if (stepCategory) stepCategory.classList.add('hidden');
    if (stepAmount) stepAmount.classList.remove('hidden');
    if (typeToggle) typeToggle.style.visibility = 'hidden';

    if (keySubmitAnother) keySubmitAnother.style.display = 'none';
    if (keyDeleteTxButton) keyDeleteTxButton.style.display = 'block';
    
    updateAmountDisplay();
    if (modal) modal.classList.add('active');
}
