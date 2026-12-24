import { initStore, loadTransactions, loadAllTransactions, saveTransaction, deleteTransaction, findTransaction, migrateLedgerData, getActiveBookId, isFgServiceDisabled, isAiEnabled, getAiBookConfig, flushPendingWrites } from './store.js';
import { syncAiConfigToNative } from './ai-book.js';
import {
    renderCategoryGrids,
    renderTransactions,
    updateHeaderSummary,
    setupNavigation,
    setupDateSelector,
    setupScrollMonthSwitch,
    initModal,
    openModalForEdit,
    openModalForNew
} from './ui.js';
import { initCharts, triggerChartResize, initTimeframeSelector, renderSubTimeframe, updateChartsDataByRange } from './charts.js';
import { renderAssets, refreshCurrentAssetDetails } from './assets.js';
import { renderMineTab, updateAiGuideSection } from './mine.js';

let currentSelectedMonth = "";
let currentTimeframe = "week"; // default


document.addEventListener('DOMContentLoaded', async () => {
    // 0. 初始化存储层（打开 IndexedDB，执行数据迁移，加载内存缓存）
    await initStore();

    // 0.1 迁移账本数据（创建默认账本，为现有交易添加 bookId）
    migrateLedgerData();

    // 1. Render dynamic category grids
    renderCategoryGrids();

    // 2. Initialize date selector
    const today = new Date();
    currentSelectedMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
    
    setupDateSelector((newMonth) => {
        currentSelectedMonth = newMonth;
        refreshDataAndUI();
    }, currentSelectedMonth);

    // 3. Setup Navigation & List Interactions
    setupNavigation((txId) => {
        const tx = findTransaction(txId);
        if (tx) {
            openModalForEdit(tx);
        }
    }, (targetTabId) => {
        // 当切换到图表页时，初始化 eCharts，然后由于 display 切换，需手动 Resize
        if (targetTabId === 'tab-charts') {
            initCharts();
            // 在下一帧调用 resize 确保 DOM 宽高已渲染完毕
            requestAnimationFrame(() => {
                triggerChartResize();
                refreshCharts();
            });
        } else if (targetTabId === 'tab-assets') {
            renderAssets();
        } else if (targetTabId === 'tab-mine') {
            renderMineTab();
        }
    });

    // 4. Setup Modal
    initModal(
        (newTx) => {
            saveTransaction(newTx);
            refreshDataAndUI();
            refreshCharts();
        },
        (id) => {
            deleteTransaction(id);
            refreshDataAndUI();
            refreshCharts();
        }
    );

    // 5. Setup Charts Timeframe selector
    initTimeframeSelector((newTimeframe) => {
        currentTimeframe = newTimeframe;
        refreshCharts();
    });

    // 监听收支维度切换
    window.addEventListener('chart-type-changed', () => {
        refreshCharts(false);
    });

    // 监听数据导入完成（同步刷新自定义分类网格）
    window.addEventListener('data-imported', () => {
        renderCategoryGrids();
        refreshDataAndUI();
        refreshCharts();
    });

    // 监听账本切换
    window.addEventListener('book-changed', () => {
        refreshDataAndUI();
        refreshCharts();
    });

    // 监听从通知按钮打开记账弹窗（支持预填充数据）
    window.addEventListener('open-add-modal', (e) => {
        openModalForNew(e.detail || null);
    });

    // 监听从设置页返回（刷新引导状态）
    window.addEventListener('auto-book-resumed', () => {
        if (typeof updateAiGuideSection === 'function') updateAiGuideSection();
    });

    // 标记前端就绪并主动检查 SharedPreferences 中待处理的自动记账结果或通知栏快捷动作
    window.__beicaiReady = true;
    await syncAiConfigToNative(getAiBookConfig());
    await checkPendingAutoBookResult();
    await checkPendingAction();

    // 切后台/关闭页面前尽力落盘 IndexedDB 在途写入
    window.flushBeforeExit = () => flushPendingWrites();
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
            flushPendingWrites();
        }
    });
    window.addEventListener('pagehide', () => {
        flushPendingWrites();
    });

    // 6. Initial Load
    refreshDataAndUI();

    // 7. 启动前台服务保活 (仅安卓平台)
    startForegroundService();

    // 7. Setup scroll to switch month
    setupScrollMonthSwitch((newMonth) => {
        currentSelectedMonth = newMonth;
        refreshDataAndUI();
    });

    // 9. 监听 Android 返回键 / Capacitor backButton 事件
    setupBackButtonHandler();
});

/**
 * 全局安卓返回键处理函数
 * 逻辑顺序：
 * 1. 若有自定义弹窗 (dialog.js / picker 等)，优先关闭弹窗
 * 2. 若有二级全屏页 (如资产详情页 #assetDetailsPage)，关闭二级页回到主视图
 * 3. 若有常规模态框 (.modal-overlay.active)，关闭最顶层模态框 (记账弹窗金额输入步骤切回分类选择)
 * 4. 若当前主 Tab 不在“明细”页 (如在图表/资产/我的)，先切回“明细”主页
 * 5. 若已经在“明细”主页且无任何弹窗，返回 true 表示允许退出软件
 */
window.handleAppBack = function handleAppBack() {
    // 1. 优先检查自定义弹窗容器 (dialog / date-picker / icon-picker 等)
    const customContainer = document.getElementById('customDialogContainer');
    if (customContainer && customContainer.children.length > 0) {
        const cancelBtn = customContainer.querySelector('.dialog-btn-cancel, #alertOkBtn');
        if (cancelBtn) {
            cancelBtn.click();
        } else {
            customContainer.innerHTML = '';
        }
        return false;
    }

    // 2. 检查常规 Modal 弹窗 (.modal-overlay.active) —— 优先于底下的二级全屏页关闭
    const activeModals = Array.from(document.querySelectorAll('.modal-overlay.active'));
    if (activeModals.length > 0) {
        const topModal = activeModals[activeModals.length - 1];

        // 特殊处理记账弹窗步骤返回（转账模式直接关闭弹窗，不再退回分类选择）
        if (topModal.id === 'addModal') {
            const stepAmount = document.getElementById('stepAmount');
            const stepCategory = document.getElementById('stepCategory');
            const typeToggle = document.getElementById('modalTypeToggle');
            const keySubmitAnother = document.getElementById('keySubmitAnother');
            const transferBar = document.getElementById('transferAccountsBar');
            const isTransferMode = transferBar && !transferBar.classList.contains('hidden');

            if (!isTransferMode && stepAmount && !stepAmount.classList.contains('hidden') && keySubmitAnother && keySubmitAnother.style.display !== 'none') {
                stepAmount.classList.add('hidden');
                if (stepCategory) stepCategory.classList.remove('hidden');
                if (typeToggle) typeToggle.style.visibility = 'visible';
                return false;
            }
        }

        const closeBtn = topModal.querySelector('.icon-btn, .dialog-btn-cancel, #closeModalBtn, #closeAssetModal, #closeProfileModal, #closeCropModal, #closeExchangeRateModal, #closeExportFormatModal, #closeImportModeModal, #closeDashangModal, #closeAiGuideModal, #closeLedgerModal, #cancelLedgerEdit, #cancelMigrate, #closeCategoryRemarkModal');
        if (closeBtn) {
            closeBtn.click();
        } else {
            topModal.classList.remove('active');
        }
        return false;
    }

    // 3. 检查资产详情全屏页 (#assetDetailsPage)
    const assetDetailsPage = document.getElementById('assetDetailsPage');
    if (assetDetailsPage && !assetDetailsPage.classList.contains('hidden')) {
        assetDetailsPage.classList.add('hidden');
        return false;
    }

    // 4. 检查当前主界面激活的 Tab
    const activeNav = document.querySelector('.nav-item.active');
    const currentTab = activeNav ? activeNav.getAttribute('data-tab') : null;

    if (currentTab && currentTab !== 'tab-details') {
        const detailsNav = document.querySelector('.nav-item[data-tab="tab-details"]');
        if (detailsNav) {
            detailsNav.click();
        }
        return false;
    }

    // 5. 在主界面（明细 Tab）且无任何弹窗/二级页，允许退出软件
    return true;
};

function setupBackButtonHandler() {
    if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App) {
        try {
            window.Capacitor.Plugins.App.addListener('backButton', async () => {
                const shouldExit = window.handleAppBack();
                if (shouldExit) {
                    await flushPendingWrites();
                    if (window.Capacitor.Plugins.App.exitApp) {
                        window.Capacitor.Plugins.App.exitApp();
                    } else if (window.Capacitor.Plugins.App.minimizeApp) {
                        window.Capacitor.Plugins.App.minimizeApp();
                    }
                }
            });
        } catch (e) {
            console.warn('注册 Capacitor backButton 监听失败:', e);
        }
    }
}

function refreshDataAndUI() {
    const activeBookId = getActiveBookId();
    const { groupedData, monthIncome, monthExpense } = loadTransactions(currentSelectedMonth, null, activeBookId);
    renderTransactions(groupedData);
    updateHeaderSummary(monthIncome, monthExpense);

    // 仅在资产页处于激活状态或资产详情页可见时重绘资产与详情
    const assetsTab = document.getElementById('tab-assets');
    const assetDetailsPage = document.getElementById('assetDetailsPage');
    const isDetailOpen = assetDetailsPage && !assetDetailsPage.classList.contains('hidden');
    if ((assetsTab && assetsTab.classList.contains('active')) || isDetailOpen) {
        renderAssets();
    }
    if (isDetailOpen) {
        refreshCurrentAssetDetails();
    }
}

function refreshCharts(shouldScroll = true) {
    const activeBookId = getActiveBookId();
    const flatTransactions = loadAllTransactions(activeBookId);
    // 渲染滑动条并拉取激活的具体日期边界
    const activeRangeObj = renderSubTimeframe(currentTimeframe, flatTransactions, (newRangeObj) => {
        // 当滑动条子项被点击时重新绘制
        updateChartsDataByRange(flatTransactions, newRangeObj);
    }, shouldScroll);
    // 首次绘制
    if (activeRangeObj) {
        updateChartsDataByRange(flatTransactions, activeRangeObj);
    }
}

/**
 * 启动前台服务 (仅安卓平台)
 * 在状态栏显示常驻通知，保持应用后台存活
 */
async function startForegroundService() {
    try {
        // 检查是否在安卓平台，且用户未手动关闭
        if (isFgServiceDisabled()) return;

        if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Foreground) {
            await window.Capacitor.Plugins.Foreground.start({
                title: '贝才',
                content: '记账服务运行中'
            });
            // 恢复 AI 记状态
            if (isAiEnabled()) {
                await window.Capacitor.Plugins.Foreground.updateNotification({ showAi: true });
            }
        }
    } catch (e) {
        console.warn('启动前台服务失败:', e);
    }
}

/**
 * 检查 SharedPreferences 中是否有待处理的自动记账结果
 * 防止冷启动时 MainActivity.onResume 派发事件时 JS 还未加载
 */
async function checkPendingAutoBookResult() {
    try {
        if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.AutoBook) {
            const result = await window.Capacitor.Plugins.AutoBook.getPendingAutoBookResult();
            if (result && result.hasResult && result.result) {
                const data = JSON.parse(result.result);
                openModalForNew(data);
            }
        }
    } catch (e) {
        console.warn('检查待处理自动记账结果失败:', e);
    }
}

/**
 * 检查 SharedPreferences 中是否有待处理的简单动作（如冷启动点击通知栏"记一笔"）
 */
async function checkPendingAction() {
    try {
        if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.AutoBook) {
            const res = await window.Capacitor.Plugins.AutoBook.getPendingAction();
            if (res && res.action === 'open-add-modal') {
                openModalForNew();
            } else if (res && res.action === 'auto-book-resumed') {
                if (typeof updateAiGuideSection === 'function') updateAiGuideSection();
            }
        }
    } catch (e) {
        console.warn('检查待处理快捷动作失败:', e);
    }
}



