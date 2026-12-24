/**
 * AI 自动记账与账户匹配模块（路线 1/2/3 前端共用）
 */
import { getCategories } from './categories.js';
import { formatLocalDate, parseLocalDate } from './utils.js';

export const DEFAULT_AI_BOOK_CONFIG = {
    engineMode: 'hybrid',
    confidenceThreshold: 0.75,
    local: {
        enabled: false,
        backend: 'gpu',
        visionEnabled: false,
        modelUrl: ''
    },
    cloud: {
        enabled: false,
        provider: 'gemini',
        baseUrl: 'https://generativelanguage.googleapis.com',
        apiKey: '',
        model: 'gemini-2.5-flash',
        sendImage: true
    }
};

export const CLOUD_PROVIDER_PRESETS = {
    gemini: {
        label: 'Gemini',
        provider: 'gemini',
        baseUrl: 'https://generativelanguage.googleapis.com',
        model: 'gemini-2.5-flash',
        sendImage: true
    },
    openai: {
        label: 'OpenAI',
        provider: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4o-mini',
        sendImage: true
    },
    qwen: {
        label: '通义千问',
        provider: 'openai',
        baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        model: 'qwen-vl-plus',
        sendImage: true
    },
    deepseek: {
        label: 'DeepSeek',
        provider: 'openai',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        sendImage: false
    }
};

/**
 * 端侧离线模型推荐预设（ModelScope 魔搭社区国内直连，免代理、免 Token）
 */
export const LOCAL_MODEL_PRESETS = {
    gemma3_270m: {
        id: 'gemma3_270m',
        label: 'Gemma 3 270M',
        sizeLabel: '290 MB',
        desc: '纯文本极速，适合老机型/低内存',
        fileName: 'gemma3-270m-it-q8.task',
        url: 'https://modelscope.cn/models/litert-community/gemma-3-270m-it/resolve/master/gemma3-270m-it-q8.task',
        vision: false
    },
    gemma3_1b: {
        id: 'gemma3_1b',
        label: 'Gemma 3 1B（推荐）',
        sizeLabel: '529 MB',
        desc: 'INT4 均衡文本，日常账单解析首选',
        fileName: 'gemma3-1b-it-int4.task',
        url: 'https://modelscope.cn/models/litert-community/Gemma3-1B-IT/resolve/master/gemma3-1b-it-int4.task',
        vision: false
    },
    qwen25_15b: {
        id: 'qwen25_15b',
        label: 'Qwen 2.5 1.5B',
        sizeLabel: '1.49 GB',
        desc: '中文理解更强，纯文本解析',
        fileName: 'Qwen2.5-1.5B-Instruct_multi-prefill-seq_q8_ekv1280.task',
        url: 'https://modelscope.cn/models/litert-community/Qwen2.5-1.5B-Instruct/resolve/master/Qwen2.5-1.5B-Instruct_multi-prefill-seq_q8_ekv1280.task',
        vision: false
    },
    gemma3n_e2b: {
        id: 'gemma3n_e2b',
        label: 'Gemma 3n E2B 多模态',
        sizeLabel: '2.99 GB',
        desc: '支持截图视觉+文本，建议 8GB+ 内存',
        fileName: 'gemma-3n-E2B-it-int4.task',
        url: 'https://modelscope.cn/models/google/gemma-3n-E2B-it-litert-preview/resolve/master/gemma-3n-E2B-it-int4.task',
        vision: true
    }
};

export const SOURCE_LABELS = {
    accessibility: '无障碍直读',
    ocr: '空间OCR',
    local_gemma: '端侧Gemma',
    cloud: '云端AI'
};

export function getEngineModeLabel(mode) {
    switch (mode) {
        case 'rule': return '规则+OCR';
        case 'local_gemma': return '端侧Gemma';
        case 'cloud': return '云端多模态';
        default: return '混合智能';
    }
}

/**
 * 清洗展示文本：去除首尾空白及界面装饰/导向标点（保留内部引号、括号、连字符如 "快乐"数码 / 7-11）
 * 纯标点或纯数字返回空字符串
 */
export function sanitizeDisplayText(raw) {
    if (raw === null || raw === undefined) return '';
    const edgeRe = /^[\s：:>›»→←|·•…—–\-_=*#~,，.。;；!！?？/\\]+|[\s：:>›»→←|·•…—–\-_=*#~,，.。;；!！?？/\\]+$/g;
    const cleaned = String(raw).replace(edgeRe, '').trim();
    if (!cleaned) return '';
    if (!/[\u4e00-\u9fa5a-zA-Z]/.test(cleaned)) return '';
    return cleaned;
}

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
 */
export function matchAccountByPaymentMethod(paymentMethod, accounts) {
    if (!paymentMethod || !Array.isArray(accounts) || accounts.length === 0) {
        return null;
    }
    const rawLower = String(paymentMethod).toLowerCase().trim();
    const cleaned = cleanPaymentText(paymentMethod);
    if (!cleaned) return null;

    // 1. 精确名称匹配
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
            if (cleaned === '零钱' && accClean.includes('微信')) score += 45;
            if (cleaned === '余额' && accClean.includes('支付宝')) score += 45;
        }

        if (score === 0) continue;

        if (pmKind === 'credit') {
            if (accIsCredit) score += 25;
            else score -= 15;
        } else if (pmKind === 'debit') {
            if (!accIsCredit) score += 20;
            else score -= 15;
        }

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

/**
 * 解析 LLM 返回的 JSON 记账结果（容忍 Markdown 代码块和前后说明文字）
 */
export function parseAiTransactionJson(rawText, todayDateStr = formatLocalDate(new Date())) {
    if (!rawText || typeof rawText !== 'string') return null;
    const cleaned = rawText.replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
    const start = cleaned.indexOf('{');
    if (start < 0) return null;
    let depth = 0;
    let inStr = false;
    let escaped = false;
    let end = -1;
    for (let i = start; i < cleaned.length; i++) {
        const ch = cleaned[i];
        if (escaped) { escaped = false; continue; }
        if (ch === '\\' && inStr) { escaped = true; continue; }
        if (ch === '"') { inStr = !inStr; continue; }
        if (!inStr) {
            if (ch === '{') depth++;
            else if (ch === '}') {
                depth--;
                if (depth === 0) { end = i; break; }
            }
        }
    }
    if (end < 0) return null;

    let parsed;
    try {
        parsed = JSON.parse(cleaned.slice(start, end + 1));
    } catch {
        return null;
    }

    const rawType = String(parsed.type || 'expense').toLowerCase().trim();
    const type = (rawType === 'income' || rawType === '收入') ? 'income' : 'expense';

    const rawAmt = String(parsed.amount ?? '').replace(/[¥￥,\s+-]/g, '');
    const amtNum = parseFloat(rawAmt);
    const amount = (Number.isFinite(amtNum) && amtNum > 0) ? amtNum.toFixed(2) : '';

    const cats = getCategories(type);
    const rawCat = String(parsed.category || '').trim();
    const matchedCat = cats.find(c => c.name === rawCat);
    const fallbackCat = cats.find(c => c.name === '其他') || { name: '其他', icon: 'ellipsis-horizontal-outline' };

    let date = todayDateStr;
    if (parsed.date) {
        const dStr = String(parsed.date).trim().replace(/[./]/g, '-');
        const m = dStr.match(/(20\d{2})-(\d{1,2})-(\d{1,2})/);
        if (m) {
            const candidate = `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
            if (parseLocalDate(candidate)) {
                date = candidate;
            }
        }
    }

    const merchant = sanitizeDisplayText(parsed.merchant);
    const paymentMethod = sanitizeDisplayText(parsed.paymentMethod);
    const note = sanitizeDisplayText(parsed.note) || merchant;

    return {
        amount,
        type,
        category: matchedCat ? matchedCat.name : fallbackCat.name,
        icon: matchedCat ? matchedCat.icon : fallbackCat.icon,
        merchant,
        paymentMethod,
        note,
        date,
        confidence: amount ? 0.9 : 0.4,
        source: 'cloud'
    };
}

/** 构造中文多模态识图 Prompt */
export function buildReceiptPrompt(todayDateStr = formatLocalDate(new Date())) {
    const expCats = getCategories('expense').map(c => c.name).join(',');
    const incCats = getCategories('income').map(c => c.name).join(',');
    return `你是专业记账助手。请识别这张支付截图或小票图片中的实际交易金额、收支类型、分类、商户、支付方式、日期和简短备注。忽略优惠券、满减、可用余额、广告、积分等干扰数字。今天日期是 ${todayDateStr}。支出分类仅限：[${expCats}]。收入分类仅限：[${incCats}]。只输出一行合法 JSON，不要任何解释：{"amount":"38.00","type":"expense","category":"餐饮","merchant":"星巴克","paymentMethod":"花呗","date":"${todayDateStr}","note":"星巴克"}`;
}

function buildGeminiUrl(baseUrl, model) {
    const base = String(baseUrl || DEFAULT_AI_BOOK_CONFIG.cloud.baseUrl).trim().replace(/\/+$/, '');
    const m = String(model || DEFAULT_AI_BOOK_CONFIG.cloud.model).trim().replace(/^models\//, '');
    return base.endsWith('/v1beta')
        ? `${base}/models/${m}:generateContent`
        : `${base}/v1beta/models/${m}:generateContent`;
}

function buildOpenAiUrl(baseUrl) {
    const base = String(baseUrl || 'https://api.openai.com/v1').trim().replace(/\/+$/, '');
    if (base.endsWith('/chat/completions')) return base;
    if (base.endsWith('/v1')) return `${base}/chat/completions`;
    return `${base}/v1/chat/completions`;
}

/** 压缩图片为 JPEG Base64（不含 data: 前缀） */
export async function compressImageToBase64(file, maxEdge = 1024, quality = 0.78) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('读取图片失败'));
        reader.onload = (e) => {
            const img = new Image();
            img.onerror = () => reject(new Error('解析图片失败'));
            img.onload = () => {
                let { width, height } = img;
                const max = Math.max(width, height);
                if (max > maxEdge && max > 0) {
                    const scale = maxEdge / max;
                    width = Math.max(1, Math.round(width * scale));
                    height = Math.max(1, Math.round(height * scale));
                }
                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, width, height);
                ctx.drawImage(img, 0, 0, width, height);
                const dataUrl = canvas.toDataURL('image/jpeg', quality);
                const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
                resolve(base64);
            };
            img.src = e.target.result;
        };
        reader.readAsDataURL(file);
    });
}

/** 同步配置到安卓原生 SharedPreferences */
export async function syncAiConfigToNative(config) {
    const plugin = window.Capacitor?.Plugins?.AutoBook;
    if (!plugin || typeof plugin.saveAiConfig !== 'function') return;
    try {
        await plugin.saveAiConfig({ config });
    } catch (e) {
        console.warn('[ai-book] 同步原生 AI 配置失败:', e);
    }
}

/**
 * 选图/拍照识账统一入口
 * - 安卓端优先走原生 AutoBook.recognizeImage（完整串起路线 1 OCR + 路线 2 Gemma + 路线 3 云端）
 * - Web 端若已配置并开启路线 3 云端 API，则直连请求视觉/文本接口
 */
export async function recognizeReceiptImage(file, config) {
    const base64 = await compressImageToBase64(file, 1024, 0.78);
    const plugin = window.Capacitor?.Plugins?.AutoBook;

    if (plugin && typeof plugin.recognizeImage === 'function') {
        const res = await plugin.recognizeImage({ imageBase64: base64 });
        if (res && res.success && res.data) {
            return { ok: true, data: res.data, warning: res.warning || '' };
        }
        return { ok: false, message: (res && res.message) || '识别失败，请重试' };
    }

    // Web 端路径：需要用户开启并配置路线 3 云端 API
    const cloud = config?.cloud;
    if (!cloud || !cloud.enabled || !cloud.apiKey || !cloud.apiKey.trim()) {
        return {
            ok: false,
            needCloudSetup: true,
            message: '网页端识图记账需要开启「云端多模态 API」并填入你的 API Key（默认关闭以保护隐私）。'
        };
    }

    const prompt = buildReceiptPrompt();
    const isOpenAi = cloud.provider === 'openai';
    const rawOutput = await requestCloudLlm({
        cloud,
        prompt,
        base64Jpeg: cloud.sendImage !== false ? base64 : null,
        isOpenAi
    });

    const parsed = parseAiTransactionJson(rawOutput);
    if (!parsed) {
        return { ok: false, message: '模型未返回有效的记账 JSON，请检查模型是否支持视觉输入' };
    }
    return { ok: true, data: parsed };
}

/** 测试云端 API 连通性（安卓走原生绕开 CORS，Web 走 fetch 直连） */
export async function testCloudConnection(config) {
    const plugin = window.Capacitor?.Plugins?.AutoBook;
    if (plugin && typeof plugin.testCloudConnection === 'function') {
        return await plugin.testCloudConnection({ config });
    }
    const cloud = config?.cloud;
    if (!cloud || !cloud.apiKey || !cloud.apiKey.trim()) {
        return { ok: false, latencyMs: 0, message: '请先填写 API Key' };
    }
    const start = performance.now();
    try {
        const text = await requestCloudLlm({
            cloud,
            prompt: '请仅回复 OK',
            base64Jpeg: null,
            isOpenAi: cloud.provider === 'openai'
        });
        const latencyMs = Math.round(performance.now() - start);
        if (!text || !text.trim()) {
            return { ok: false, latencyMs, message: '连接成功但返回为空' };
        }
        return { ok: true, latencyMs, message: `连接成功（${latencyMs}ms）` };
    } catch (e) {
        const latencyMs = Math.round(performance.now() - start);
        return { ok: false, latencyMs, message: `连接失败：${e.message || '网络异常或被 CORS 拦截'}` };
    }
}

async function requestCloudLlm({ cloud, prompt, base64Jpeg, isOpenAi }) {
    const apiKey = cloud.apiKey.trim();
    if (isOpenAi) {
        const url = buildOpenAiUrl(cloud.baseUrl);
        const content = base64Jpeg
            ? [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${base64Jpeg}` } }
            ]
            : prompt;
        const resp = await fetch(url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${apiKey}`
            },
            body: JSON.stringify({
                model: cloud.model || 'gpt-4o-mini',
                temperature: 0.1,
                max_tokens: 512,
                messages: [{ role: 'user', content }]
            })
        });
        const json = await resp.json().catch(() => ({}));
        if (!resp.ok) {
            throw new Error(json?.error?.message || `HTTP ${resp.status}`);
        }
        const msgContent = json?.choices?.[0]?.message?.content;
        if (typeof msgContent === 'string') return msgContent;
        if (Array.isArray(msgContent)) {
            return msgContent.filter(p => p.type === 'text').map(p => p.text || '').join('');
        }
        return '';
    }

    const url = buildGeminiUrl(cloud.baseUrl, cloud.model);
    const parts = [{ text: prompt }];
    if (base64Jpeg) {
        parts.push({ inlineData: { mimeType: 'image/jpeg', data: base64Jpeg } });
    }
    const resp = await fetch(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey
        },
        body: JSON.stringify({
            contents: [{ role: 'user', parts }],
            generationConfig: { temperature: 0.1, maxOutputTokens: 512 }
        })
    });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok) {
        throw new Error(json?.error?.message || `HTTP ${resp.status}`);
    }
    return (json?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
}
