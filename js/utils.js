/**
 * 公共工具函数模块
 * 提供 HTML 转义、本地日期解析/格式化、ISO 8601 周数计算
 */

/**
 * HTML 特殊字符转义，防止 XSS 与属性截断
 * @param {any} str
 * @returns {string}
 */
export function escapeHtml(str) {
    if (str === null || str === undefined || str === '') return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * 严格按本地时区解析 YYYY-MM-DD 日期字符串
 * 非法格式或溢出日期（如 2026-02-30）返回 null
 * @param {string} dateStr
 * @returns {Date|null}
 */
export function parseLocalDate(dateStr) {
    if (typeof dateStr !== 'string') return null;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(year, month - 1, day);
    if (
        date.getFullYear() !== year ||
        date.getMonth() !== month - 1 ||
        date.getDate() !== day
    ) {
        return null;
    }
    return date;
}

/**
 * 将 Date 对象格式化为本地 YYYY-MM-DD
 * @param {Date} [date=new Date()]
 * @returns {string}
 */
export function formatLocalDate(date = new Date()) {
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
}

/**
 * 将 Date 对象格式化为本地 YYYY-MM
 * @param {Date} [date=new Date()]
 * @returns {string}
 */
export function formatLocalYearMonth(date = new Date()) {
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    return `${yyyy}-${mm}`;
}

/**
 * 将 Date 对象格式化为本地紧凑日期 YYYYMMDD（用于导出文件名等）
 * @param {Date} [date=new Date()]
 * @returns {string}
 */
export function getLocalDateCompact(date = new Date()) {
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    return `${yyyy}${mm}${dd}`;
}

/**
 * 统一渲染图标：本地品牌图片路径（picture/... 或 .svg/.png）渲染为 <img>，否则渲染为 <ion-icon>
 * @param {string} icon
 * @param {string} [fallback='card-outline']
 * @param {string} [extraClass='']
 * @returns {string}
 */
export function renderIconHtml(icon, fallback = 'card-outline', extraClass = '') {
    const iconStr = (icon || fallback || '').trim();
    if (iconStr && (iconStr.startsWith('picture/') || /\.(svg|png|jpe?g|webp)$/i.test(iconStr))) {
        const cls = extraClass ? `asset-brand-icon ${escapeHtml(extraClass)}` : 'asset-brand-icon';
        return `<img class="${cls}" src="${escapeHtml(iconStr)}" alt="" draggable="false">`;
    }
    return `<ion-icon name="${escapeHtml(iconStr || fallback)}"></ion-icon>`;
}

/**
 * 计算 ISO 8601 周数及所属 ISO 年份（注意跨年周：如 2025-12-29 属于 2026 年第 1 周）
 * @param {Date} d
 * @returns {{ year: number, week: number }}
 */
export function getISOWeekInfo(d) {
    const date = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const dayNum = (date.getDay() + 6) % 7; // 周一=0 .. 周日=6
    date.setDate(date.getDate() + 3 - dayNum); // 移至本周四
    const isoYear = date.getFullYear();
    const week1 = new Date(isoYear, 0, 4);
    const week1DayNum = (week1.getDay() + 6) % 7;
    const week1Monday = new Date(isoYear, 0, 4 - week1DayNum);
    const diffDays = Math.round((date.getTime() - week1Monday.getTime()) / 86400000);
    const week = 1 + Math.floor(diffDays / 7);
    return { year: isoYear, week };
}
