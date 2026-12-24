package com.beicai.app;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.Comparator;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 记账要素解析器 - 从无障碍节点树或空间OCR结果中提取金额、商户、分类、支付方式、日期
 * 纯 Java 实现（零 android.* / org.json.* 依赖），可直接运行 JVM JUnit 单测
 */
public class TransactionParser {

    /** 空间文本盒（来自无障碍节点或 ML Kit OCR Line） */
    public static class TextBox {
        public final String text;
        public final int left;
        public final int top;
        public final int right;
        public final int bottom;

        public TextBox(String text, int left, int top, int right, int bottom) {
            this.text = text != null ? text.trim() : "";
            this.left = left;
            this.top = top;
            this.right = right;
            this.bottom = bottom;
        }

        public int width() {
            return Math.max(0, right - left);
        }

        public int height() {
            return Math.max(0, bottom - top);
        }

        public int centerX() {
            return (left + right) / 2;
        }

        public int centerY() {
            return (top + bottom) / 2;
        }
    }

    /** 解析结果 */
    public static class ParseResult {
        public String amount;        // 金额字符串，如 "25.50"
        public String type;          // "expense" 或 "income"
        public String category;      // 分类名称
        public String icon;          // 分类图标
        public String merchant;      // 商户名
        public String paymentMethod; // 支付方式（如 花呗 / 微信零钱 / 招商银行信用卡(8848)）
        public String note;          // 备注
        public String date;          // 日期 YYYY-MM-DD
        public double confidence;    // 置信度 0.0~1.0
        public String source;        // "accessibility" / "ocr" / "local_gemma" / "cloud"
    }

    private static class AmountCandidate {
        String amount;
        double value;
        boolean hasMinus;
        boolean hasPlus;
        int score;
        int rowIndex;
        int boxHeight;
    }

    // ==================== 分类关键词映射（支出） ====================
    private static final Map<String, String[]> EXPENSE_CATEGORY_MAP = new LinkedHashMap<String, String[]>() {{
        put("餐饮", new String[]{"肯德基","麦当劳","星巴克","瑞幸","美团","饿了么","海底捞","必胜客","餐饮","餐厅","饭店","食堂","小吃","火锅","烧烤","奶茶","咖啡","蛋糕","面包","披萨","寿司","麻辣烫","黄焖鸡","沙县","蜜雪冰城","喜茶","奈雪","茶百道","古茗","霸王茶姬","库迪","Tims","汉堡王","德克士","吉野家","真功夫","西贝","老乡鸡"});
        put("零食", new String[]{"零食","坚果","薯片","巧克力","糖果","饼干","瓜子","花生","三只松鼠","良品铺子","百草味","来伊份","绝味","周黑鸭"});
        put("外卖", new String[]{"外卖","配送费","跑腿费","美团外卖","饿了么外卖"});
        put("交通", new String[]{"滴滴","出租车","地铁","公交","高铁","火车","机票","航空","打车","停车","加油","充电","过路费","ETC","共享单车","哈啰","青桔","美团单车","T3出行","曹操出行","高德打车","铁路12306","携程","飞猪","去哪儿","同程"});
        put("通讯", new String[]{"中国移动","中国联通","中国电信","话费","流量","宽带","话费充值","流量充值","手机充值","宽带充值"});
        put("住房", new String[]{"房租","物业","水费","电费","燃气","暖气","房贷","租金","物业费","供暖费"});
        put("居家", new String[]{"家居","家具","装修","保洁","洗衣","维修","快递","驿站","菜鸟","顺丰","京东快递","中通","圆通","韵达","申通","极兔"});
        put("服饰", new String[]{"优衣库","ZARA","H&M","GAP","服装","衣服","箱包","手提包","背包","皮包","女包","男包","鞋子","运动鞋","皮鞋","帽子","袜子","内衣","NIKE","阿迪达斯","安踏","李宁","耐克"});
        put("美妆", new String[]{"化妆品","护肤","美甲","美发","理发","面膜","口红","香水","兰蔻","雅诗兰黛","欧莱雅","资生堂","SK-II","完美日记","花西子","珀莱雅"});
        put("购物", new String[]{"淘宝","京东","拼多多","天猫","苏宁","唯品会","商城","超市","便利店","百货","沃尔玛","永辉","盒马","大润发","全家","7-11","罗森","物美","华润万家","山姆","Costco","名创优品","无印良品","宜家"});
        put("运动", new String[]{"健身","游泳","瑜伽","球场","运动","体育","器材","Keep","健身房","羽毛球场","篮球场"});
        put("娱乐", new String[]{"电影","游戏","KTV","网吧","剧本杀","密室","演出","门票","景区","旅游","酒店","民宿","Steam","PlayStation","Switch","电影院","万达","猫眼","淘票票","大麦","迪士尼","环球影城"});
        put("社交", new String[]{"发红包","微信红包","朋友转账","AA","聚会","请客","份子钱","随礼"});
        put("医疗", new String[]{"医院","药房","药店","大药房","药品","购药","买药","医药","诊所","挂号","体检","牙科","眼科","处方","口腔","丁香医生","阿里健康","京东健康"});
        put("教育", new String[]{"学费","培训","课程","教材","考试","书店","图书馆","网课","得到","知乎","极客时间","慕课"});
        put("书籍", new String[]{"图书","书籍","当当","kindle","电子书","阅读","豆瓣阅读","微信读书"});
        put("孩子", new String[]{"奶粉","尿不湿","玩具","幼儿园","托儿所","童装","童鞋","婴儿","母婴"});
        put("宠物", new String[]{"宠物","猫粮","狗粮","宠物医院","宠物店","猫砂","宠物美容"});
        put("数码", new String[]{"苹果","Apple","华为","小米","手机","电脑","耳机","充电宝","数据线","数码","OPPO","vivo","荣耀","三星","联想","戴尔"});
        put("日用", new String[]{"纸巾","洗衣液","牙膏","洗发水","沐浴露","垃圾袋","保鲜膜","洗手液","洗洁精","清洁"});
        put("礼金", new String[]{"礼物","礼品","鲜花","花束","礼金","生日礼物"});
        put("理财亏损", new String[]{"亏损","亏了","跌了","割肉"});
        put("长辈", new String[]{"孝敬","孝顺","给爸妈","给爷爷","给奶奶","给外公","给外婆"});
    }};

    // ==================== 分类关键词映射（收入） ====================
    private static final Map<String, String[]> INCOME_CATEGORY_MAP = new LinkedHashMap<String, String[]>() {{
        put("工资", new String[]{"工资","薪资","月薪","底薪","绩效","奖金","年终奖","发工资","薪水","劳务费"});
        put("副业", new String[]{"兼职","副业","稿费","稿酬","设计费","咨询费","外包","接单"});
        put("理财", new String[]{"收益","分红","利息","股息","基金收益","理财收益","到期","赎回","到账"});
        put("礼金", new String[]{"红包","转账","生日红包","压岁钱","份子钱"});
        put("报销", new String[]{"报销","差旅报销","医疗报销","报销到账"});
        put("退款", new String[]{"退款","退货退款","返还","退费","退款到账"});
        put("医保", new String[]{"医保","医疗保险","医保报销","医保到账"});
        put("公积金", new String[]{"公积金","住房公积金","公积金提取"});
        put("年金", new String[]{"年金","养老金","退休金","社保"});
    }};

    // ==================== 分类→图标映射（与前端 js/categories.js 保持一致） ====================
    private static final Map<String, String> CATEGORY_ICON_MAP = new LinkedHashMap<String, String>() {{
        // 支出
        put("餐饮", "restaurant-outline");
        put("零食", "ice-cream-outline");
        put("外卖", "bicycle-outline");
        put("交通", "bus-outline");
        put("通讯", "call-outline");
        put("住房", "home-outline");
        put("居家", "bed-outline");
        put("服饰", "shirt-outline");
        put("美妆", "color-wand-outline");
        put("购物", "cart-outline");
        put("运动", "football-outline");
        put("娱乐", "game-controller-outline");
        put("社交", "people-outline");
        put("医疗", "medkit-outline");
        put("教育", "school-outline");
        put("书籍", "book-outline");
        put("孩子", "happy-outline");
        put("宠物", "paw-outline");
        put("数码", "phone-portrait-outline");
        put("日用", "cube-outline");
        put("礼金", "gift-outline");
        put("理财亏损", "trending-down-outline");
        put("长辈", "people-circle-outline");
        put("其他", "ellipsis-horizontal-outline");
        // 收入
        put("工资", "wallet-outline");
        put("副业", "briefcase-outline");
        put("理财", "trending-up-outline");
        put("报销", "receipt-outline");
        put("退款", "arrow-undo-outline");
        put("医保", "medkit-outline");
        put("公积金", "business-outline");
        put("年金", "time-outline");
    }};

    private static final String[] KNOWN_MERCHANTS = {
        "肯德基","麦当劳","星巴克","瑞幸","海底捞","必胜客","蜜雪冰城","喜茶","奈雪",
        "美团","饿了么","淘宝","京东","拼多多","天猫","苏宁","唯品会",
        "滴滴","哈啰","携程","飞猪","铁路12306",
        "中国移动","中国联通","中国电信",
        "沃尔玛","永辉","盒马","大润发","全家","7-11","罗森","山姆",
        "优衣库","ZARA","H&M","NIKE","安踏","李宁",
        "苹果","Apple","华为","小米","OPPO","vivo","三星",
        "Steam","PlayStation","Switch",
        "支付宝","微信","云闪付","银联"
    };

    private static final String[] MERCHANT_KEYS = {
        "收款方", "收款商户", "商户全称", "交易对方", "商品说明", "商家", "商户", "店铺", "门店", "付款给"
    };

    private static final String[] PAYMENT_METHOD_KEYS = {
        "付款方式", "支付方式", "扣款方式", "收款方式", "资金渠道"
    };

    private static final String[] NEGATIVE_AMOUNT_CONTEXT = {
        "优惠", "立减", "满减", "红包", "优惠券", "抵扣", "立省", "返现",
        "余额", "可用额度", "剩余额度", "积分", "原价", "手续费", "最高可领",
        "提额", "年化", "广告", "元起", "代金券", "已省"
    };

    private static final String[] POSITIVE_AMOUNT_CONTEXT = {
        "支付成功", "付款成功", "实付", "实收", "付款金额", "交易金额", "账单详情", "向商户付款", "收款成功", "退款成功"
    };

    private static final String[] UI_HEADER_STOPWORDS = {
        "支付成功", "付款成功", "收款成功", "交易成功", "退款成功", "账单详情",
        "当前状态", "完成", "确定", "返回", "支付完成", "全部账单", "商家订单"
    };

    // ==================== 正则 ====================
    private static final Pattern AMOUNT_CNY_PATTERN = Pattern.compile(
        "([+-])?\\s*[¥￥]\\s*(\\d{1,3}(?:,\\d{3})*(?:\\.\\d{1,2})?|\\d+(?:\\.\\d{1,2})?)"
    );
    private static final Pattern AMOUNT_SIGNED_PATTERN = Pattern.compile(
        "(?<!\\d)([+-])\\s*[¥￥]?\\s*(\\d{1,3}(?:,\\d{3})*(?:\\.\\d{1,2})?|\\d+(?:\\.\\d{2}))(?!\\d)"
    );
    private static final Pattern AMOUNT_KEYWORD_PATTERN = Pattern.compile(
        "(?:金额|支付|消费|付款|实付|实收|合计|总计|总额|价格|售价|花费|支出|收入|到账|充值|提现)[：:￥¥\\s]*([+-])?\\s*(\\d{1,3}(?:,\\d{3})*(?:\\.\\d{1,2})?|\\d+(?:\\.\\d{1,2})?)"
    );
    private static final Pattern AMOUNT_GENERIC_PATTERN = Pattern.compile(
        "(?<!\\d)(?!\\d{4}[年.-/])(\\d{1,3}(?:,\\d{3})+\\.\\d{2}|\\d{1,6}\\.\\d{2})(?!\\d)"
    );
    private static final Pattern AMOUNT_SIMPLE_NUMBER_PATTERN = Pattern.compile(
        "^([+-])?\\s*[¥￥]?\\s*(\\d{1,3}(?:,\\d{3})*(?:\\.\\d{1,2})?|\\d+(?:\\.\\d{1,2})?)\\s*元?$"
    );

    private static final Pattern PAYMENT_METHOD_FALLBACK_PATTERN = Pattern.compile(
        "([\\u4e00-\\u9fa5]{2,8}银行(?:信用卡|储蓄卡|借记卡)?(?:\\s*[（(]\\d{4}[)）])?|微信零钱|零钱通|支付宝余额|花呗|借呗|余额宝|京东白条|美团月付|抖音月付|云闪付|数字人民币|零钱)"
    );

    private static final Pattern DATE_CN_PATTERN = Pattern.compile("(\\d{4})年(\\d{1,2})月(\\d{1,2})日");
    private static final Pattern DATE_DOT_PATTERN = Pattern.compile("(20\\d{2})\\.(\\d{1,2})\\.(\\d{1,2})");
    private static final Pattern DATE_DASH_PATTERN = Pattern.compile("(20\\d{2})-(\\d{1,2})-(\\d{1,2})");
    private static final Pattern DATE_SLASH_PATTERN = Pattern.compile("(20\\d{2})/(\\d{1,2})/(\\d{1,2})");

    private static final Pattern MERCHANT_PATTERN = Pattern.compile(
        "(?:商户全称|收款商户|收款方|交易对方|商品说明|商户|商家|店铺|门店|付款给)[：:]?\\s*(.+?)(?:\\s|$)"
    );
    private static final Pattern PAYMENT_KEY_PATTERN = Pattern.compile(
        "(?:付款方式|支付方式|扣款方式|收款方式|资金渠道)[：:]?\\s*(.+?)(?:\\s|$)"
    );

    private static final Pattern STATUS_BAR_NOISE = Pattern.compile(
        "^\\d{1,2}:\\d{2}$|" +
        "^\\d{1,2}:\\d{2}\\s*(AM|PM)$|" +
        "^\\d+%$|" +
        "^(LTE|5G|4G|Wi-?Fi|\\d+\\.\\d+G)$|" +
        "^(中国移动|中国联通|中国电信)$|" +
        "^(HD|VoLTE|VPN)$|" +
        "^(返回|主页|最近)$|" +
        "^\\d+条未读$|" +
        "^(截图|截屏|分享|编辑)$"
    );

    /**
     * 基于空间坐标文本盒进行结构化解析（无障碍节点树 / ML Kit Spatial OCR 通用）
     */
    public static ParseResult parseBoxes(
        List<TextBox> boxes,
        int screenWidth,
        int screenHeight,
        String packageName,
        String source
    ) {
        ParseResult result = new ParseResult();
        result.type = "expense";
        result.category = "其他";
        result.icon = CATEGORY_ICON_MAP.get("其他");
        result.date = getTodayDate();
        result.confidence = 0.0;
        result.source = source != null ? source : "ocr";

        if (boxes == null || boxes.isEmpty()) {
            return result;
        }

        // 1. 过滤顶部状态栏及噪声文本盒
        List<TextBox> cleanBoxes = new ArrayList<>();
        int topCutoff = screenHeight > 0 ? (int) (screenHeight * 0.045) : 0;
        for (TextBox box : boxes) {
            if (box == null || box.text.isEmpty()) continue;
            if (topCutoff > 0 && box.bottom <= topCutoff) continue;
            if (STATUS_BAR_NOISE.matcher(box.text).matches()) continue;
            if (box.text.matches("^[上下]午\\s*\\d{1,2}:\\d{2}$")) continue;
            cleanBoxes.add(box);
        }

        if (cleanBoxes.isEmpty()) {
            return result;
        }

        // 2. 按视觉行分组（行内 left 升序，行间 top 升序）
        List<List<TextBox>> rows = groupIntoVisualRows(cleanBoxes);
        List<String> rowTexts = new ArrayList<>();
        StringBuilder fullTextBuilder = new StringBuilder();
        for (List<TextBox> row : rows) {
            StringBuilder lineSb = new StringBuilder();
            for (TextBox b : row) {
                if (lineSb.length() > 0) lineSb.append(' ');
                lineSb.append(b.text);
            }
            String lineStr = lineSb.toString();
            rowTexts.add(lineStr);
            if (fullTextBuilder.length() > 0) fullTextBuilder.append('\n');
            fullTextBuilder.append(lineStr);
        }
        String fullText = fullTextBuilder.toString();

        // 3. 空间字号加权金额评分
        int medianHeight = computeMedianHeight(cleanBoxes);
        AmountCandidate bestAmount = findBestAmountCandidate(rows, rowTexts, medianHeight, screenHeight);
        if (bestAmount != null) {
            result.amount = bestAmount.amount;
        } else {
            result.amount = extractAmount(fullText);
        }

        // 4. 同行两列 / 跨行键值对提取商户与支付方式
        result.merchant = extractKeyValueFromRows(rows, MERCHANT_KEYS);
        if (result.merchant == null && bestAmount != null) {
            result.merchant = extractMerchantAboveAmount(rows, bestAmount.rowIndex);
        }
        if (result.merchant == null) {
            result.merchant = extractMerchant(fullText);
        }

        result.paymentMethod = extractKeyValueFromRows(rows, PAYMENT_METHOD_KEYS);
        if (result.paymentMethod == null) {
            result.paymentMethod = extractPaymentMethodFallback(fullText);
        }
        result.paymentMethod = normalizePaymentMethod(result.paymentMethod, packageName);

        // 5. 提取日期
        result.date = extractDate(fullText);

        // 6. 判断支出/收入（结合空间主金额正负号）
        boolean isIncome = detectIncome(fullText);
        if (bestAmount != null) {
            if (bestAmount.hasMinus && !containsStrongIncomeKeyword(fullText)) {
                isIncome = false;
            } else if (bestAmount.hasPlus && !containsStrongExpenseKeyword(fullText)) {
                isIncome = true;
            }
        }
        result.type = isIncome ? "income" : "expense";

        // 7. 优先用商户名匹配分类，未命中再用过滤促销广告行后的全文匹配
        String categorySource = (result.merchant != null && !result.merchant.isEmpty())
            ? result.merchant
            : filterPromoLines(fullText);
        Map<String, String[]> targetMap = isIncome ? INCOME_CATEGORY_MAP : EXPENSE_CATEGORY_MAP;
        result.category = matchCategory(categorySource, targetMap);
        if ("其他".equals(result.category)) {
            result.category = matchCategory(filterPromoLines(fullText), targetMap);
        }
        result.icon = resolveIcon(result.category);

        // 8. 生成备注
        result.note = generateNote(fullText, result.merchant);

        // 9. 计算置信度
        result.confidence = calculateConfidence(result);
        return result;
    }

    /**
     * 解析纯 OCR 文本，提取记账要素（支持多行键值及负号金额）
     */
    public static ParseResult parse(String text) {
        ParseResult result = new ParseResult();
        result.source = "ocr";
        if (text == null || text.isEmpty()) {
            result.type = "expense";
            result.category = "其他";
            result.icon = CATEGORY_ICON_MAP.get("其他");
            result.date = getTodayDate();
            result.confidence = 0.0;
            return result;
        }

        text = filterStatusBarNoise(text);
        String[] lines = text.split("\\n");

        // 1. 提取金额
        result.amount = extractAmount(text);

        // 2. 提取商户（优先同行/跨行键值）
        result.merchant = extractMerchant(text);
        if (result.merchant == null) {
            result.merchant = extractMultilineKeyValue(lines, MERCHANT_KEYS);
        }

        // 3. 提取支付方式
        result.paymentMethod = extractPaymentMethodFromText(text, lines);
        result.paymentMethod = normalizePaymentMethod(result.paymentMethod, null);

        // 4. 提取日期
        result.date = extractDate(text);

        // 5. 判断收入/支出（结合主金额前导正负号）并匹配分类
        boolean isIncome = detectIncome(text);
        String signedPrefix = detectPrimaryAmountSign(text);
        if ("-".equals(signedPrefix) && !containsStrongIncomeKeyword(text)) {
            isIncome = false;
        } else if ("+".equals(signedPrefix) && !containsStrongExpenseKeyword(text)) {
            isIncome = true;
        }
        result.type = isIncome ? "income" : "expense";

        Map<String, String[]> targetMap = isIncome ? INCOME_CATEGORY_MAP : EXPENSE_CATEGORY_MAP;
        String cleanForCat = filterPromoLines(text);
        result.category = matchCategory(
            result.merchant != null && !result.merchant.isEmpty() ? result.merchant : cleanForCat,
            targetMap
        );
        if ("其他".equals(result.category)) {
            result.category = matchCategory(cleanForCat, targetMap);
        }
        result.icon = resolveIcon(result.category);

        // 6. 生成备注
        result.note = generateNote(text, result.merchant);

        // 7. 计算置信度
        result.confidence = calculateConfidence(result);

        return result;
    }

    /** 根据分类名解析图标名称（与前端 js/categories.js 对齐） */
    public static String resolveIcon(String category) {
        if (category == null || category.isEmpty()) {
            return "ellipsis-horizontal-outline";
        }
        return CATEGORY_ICON_MAP.getOrDefault(category, "ellipsis-horizontal-outline");
    }

    /** 规范化并严格校验日期字符串为 YYYY-MM-DD，非法值回退今天 */
    public static String normalizeDate(String dateStr) {
        if (dateStr == null || dateStr.trim().isEmpty()) {
            return getTodayDate();
        }
        String s = dateStr.trim();
        Matcher m = DATE_DASH_PATTERN.matcher(s);
        if (m.find()) return formatDate(m.group(1), m.group(2), m.group(3));
        m = DATE_SLASH_PATTERN.matcher(s);
        if (m.find()) return formatDate(m.group(1), m.group(2), m.group(3));
        m = DATE_DOT_PATTERN.matcher(s);
        if (m.find()) return formatDate(m.group(1), m.group(2), m.group(3));
        m = DATE_CN_PATTERN.matcher(s);
        if (m.find()) return formatDate(m.group(1), m.group(2), m.group(3));
        return getTodayDate();
    }

    /**
     * 将 AI 模型（路线 2 Gemma / 路线 3 云端）返回的文本安全解析并合并到规则结果
     * 纯 Java 解析，零 org.json 依赖
     */
    public static ParseResult mergeAiJson(ParseResult fallback, String aiRawOutput, String source) {
        ParseResult merged = copyResult(fallback);
        if (aiRawOutput == null || aiRawOutput.trim().isEmpty()) {
            return merged;
        }

        String json = extractFirstJsonObject(aiRawOutput);
        if (json == null) {
            return merged;
        }

        String amount = extractJsonStringField(json, "amount");
        if (amount != null) {
            String cleaned = amount.replaceAll("[¥￥,\\s+-]", "");
            try {
                double val = Double.parseDouble(cleaned);
                if (val > 0 && val <= 9999999) {
                    merged.amount = String.format(Locale.US, "%.2f", val);
                }
            } catch (NumberFormatException ignored) {}
        }

        String type = extractJsonStringField(json, "type");
        if (type != null) {
            String lower = type.trim().toLowerCase(Locale.US);
            if ("income".equals(lower) || "收入".equals(lower)) {
                merged.type = "income";
            } else if ("expense".equals(lower) || "支出".equals(lower)) {
                merged.type = "expense";
            }
        }

        String category = extractJsonStringField(json, "category");
        if (category != null && !category.trim().isEmpty()) {
            String trimmedCat = category.trim();
            if (CATEGORY_ICON_MAP.containsKey(trimmedCat)) {
                merged.category = trimmedCat;
                merged.icon = resolveIcon(trimmedCat);
            }
        }

        String merchant = extractJsonStringField(json, "merchant");
        if (merchant != null && !merchant.trim().isEmpty()) {
            String cleanMerchant = sanitizeDisplayText(merchant);
            if (cleanMerchant != null) {
                merged.merchant = cleanMerchant;
            }
        }

        String paymentMethod = extractJsonStringField(json, "paymentMethod");
        if (paymentMethod != null && !paymentMethod.trim().isEmpty()) {
            String cleanPm = sanitizeDisplayText(paymentMethod);
            if (cleanPm != null) {
                merged.paymentMethod = cleanPm;
            }
        }

        String date = extractJsonStringField(json, "date");
        if (date != null && !date.trim().isEmpty()) {
            String normalized = normalizeDate(date);
            merged.date = normalized;
        }

        String note = extractJsonStringField(json, "note");
        if (note != null && !note.trim().isEmpty()) {
            String cleanNote = sanitizeDisplayText(note);
            if (cleanNote != null) {
                merged.note = cleanNote;
            }
        } else if ((merged.note == null || merged.note.isEmpty()) && merged.merchant != null) {
            merged.note = merged.merchant;
        }

        merged.source = source != null ? source : merged.source;
        merged.confidence = Math.max(merged.confidence, calculateConfidence(merged));
        if (merged.amount != null && !merged.amount.isEmpty()) {
            merged.confidence = Math.max(merged.confidence, 0.85);
        }
        return merged;
    }

    private static ParseResult copyResult(ParseResult src) {
        ParseResult dst = new ParseResult();
        if (src == null) {
            dst.type = "expense";
            dst.category = "其他";
            dst.icon = resolveIcon("其他");
            dst.date = getTodayDate();
            dst.confidence = 0.0;
            dst.source = "ocr";
            return dst;
        }
        dst.amount = src.amount;
        dst.type = src.type != null ? src.type : "expense";
        dst.category = src.category != null ? src.category : "其他";
        dst.icon = src.icon != null ? src.icon : resolveIcon(dst.category);
        dst.merchant = src.merchant;
        dst.paymentMethod = src.paymentMethod;
        dst.note = src.note;
        dst.date = src.date != null ? src.date : getTodayDate();
        dst.confidence = src.confidence;
        dst.source = src.source;
        return dst;
    }

    static String extractFirstJsonObject(String raw) {
        String cleaned = raw.replaceAll("(?s)```(?:json)?\\s*", "").replace("```", "").trim();
        int start = cleaned.indexOf('{');
        if (start < 0) return null;
        int depth = 0;
        boolean inString = false;
        boolean escaped = false;
        for (int i = start; i < cleaned.length(); i++) {
            char ch = cleaned.charAt(i);
            if (escaped) {
                escaped = false;
                continue;
            }
            if (ch == '\\' && inString) {
                escaped = true;
                continue;
            }
            if (ch == '"') {
                inString = !inString;
                continue;
            }
            if (!inString) {
                if (ch == '{') depth++;
                else if (ch == '}') {
                    depth--;
                    if (depth == 0) {
                        return cleaned.substring(start, i + 1);
                    }
                }
            }
        }
        return null;
    }

    private static String extractJsonStringField(String json, String fieldName) {
        // 匹配字符串值或数字值
        Pattern strPat = Pattern.compile(
            "\"" + Pattern.quote(fieldName) + "\"\\s*:\\s*\"((?:\\\\.|[^\"\\\\])*)\""
        );
        Matcher sm = strPat.matcher(json);
        if (sm.find()) {
            return unescapeJsonString(sm.group(1));
        }
        Pattern numPat = Pattern.compile(
            "\"" + Pattern.quote(fieldName) + "\"\\s*:\\s*(-?\\d+(?:\\.\\d+)?)"
        );
        Matcher nm = numPat.matcher(json);
        if (nm.find()) {
            return nm.group(1);
        }
        return null;
    }

    private static String unescapeJsonString(String s) {
        return s.replace("\\\"", "\"")
            .replace("\\\\", "\\")
            .replace("\\n", " ")
            .replace("\\r", "")
            .replace("\\t", " ");
    }

    // ==================== 空间行分组与金额打分 ====================

    private static List<List<TextBox>> groupIntoVisualRows(List<TextBox> boxes) {
        List<TextBox> sorted = new ArrayList<>(boxes);
        Collections.sort(sorted, (a, b) -> {
            int cmp = Integer.compare(a.centerY(), b.centerY());
            return cmp != 0 ? cmp : Integer.compare(a.left, b.left);
        });

        List<List<TextBox>> rows = new ArrayList<>();
        List<Integer> rowCenterYs = new ArrayList<>();
        List<Integer> rowHeights = new ArrayList<>();

        for (TextBox box : sorted) {
            int bestRow = -1;
            int minDiff = Integer.MAX_VALUE;
            for (int i = 0; i < rows.size(); i++) {
                int tol = Math.max(12, (int) (Math.min(box.height(), rowHeights.get(i)) * 0.6));
                int diff = Math.abs(box.centerY() - rowCenterYs.get(i));
                if (diff <= tol && diff < minDiff) {
                    minDiff = diff;
                    bestRow = i;
                }
            }
            if (bestRow >= 0) {
                List<TextBox> row = rows.get(bestRow);
                row.add(box);
                int sumY = 0;
                int maxH = 0;
                for (TextBox b : row) {
                    sumY += b.centerY();
                    if (b.height() > maxH) maxH = b.height();
                }
                rowCenterYs.set(bestRow, sumY / row.size());
                rowHeights.set(bestRow, maxH);
            } else {
                List<TextBox> newRow = new ArrayList<>();
                newRow.add(box);
                rows.add(newRow);
                rowCenterYs.add(box.centerY());
                rowHeights.add(Math.max(1, box.height()));
            }
        }

        // 行内按 X 升序，行间按平均 Y 升序
        for (List<TextBox> row : rows) {
            Collections.sort(row, Comparator.comparingInt(a -> a.left));
        }
        rows.sort(Comparator.comparingInt(r -> r.get(0).top));
        return rows;
    }

    private static int computeMedianHeight(List<TextBox> boxes) {
        List<Integer> heights = new ArrayList<>();
        for (TextBox b : boxes) {
            if (b.height() > 0) heights.add(b.height());
        }
        if (heights.isEmpty()) return 1;
        Collections.sort(heights);
        return heights.get(heights.size() / 2);
    }

    private static AmountCandidate findBestAmountCandidate(
        List<List<TextBox>> rows,
        List<String> rowTexts,
        int medianHeight,
        int screenHeight
    ) {
        AmountCandidate best = null;
        for (int r = 0; r < rows.size(); r++) {
            List<TextBox> row = rows.get(r);
            String rowText = rowTexts.get(r);
            String prevRowText = r > 0 ? rowTexts.get(r - 1) : "";
            String nextRowText = r + 1 < rowTexts.size() ? rowTexts.get(r + 1) : "";

            for (TextBox box : row) {
                AmountCandidate cand = extractCandidateFromBox(box, r, rowText, prevRowText, nextRowText, medianHeight, screenHeight);
                if (cand == null) continue;
                if (best == null || cand.score > best.score || (cand.score == best.score && cand.boxHeight > best.boxHeight)) {
                    best = cand;
                }
            }
        }
        return (best != null && best.score >= -10) ? best : null;
    }

    private static AmountCandidate extractCandidateFromBox(
        TextBox box,
        int rowIndex,
        String rowText,
        String prevRowText,
        String nextRowText,
        int medianHeight,
        int screenHeight
    ) {
        String text = box.text;
        String sign = null;
        String numStr = null;
        boolean hasCurrencySymbol = false;

        Matcher m = AMOUNT_CNY_PATTERN.matcher(text);
        if (m.find()) {
            sign = m.group(1);
            numStr = m.group(2);
            hasCurrencySymbol = true;
        } else if ((m = AMOUNT_SIGNED_PATTERN.matcher(text)).find()) {
            sign = m.group(1);
            numStr = m.group(2);
        } else if ((m = AMOUNT_GENERIC_PATTERN.matcher(text)).find()) {
            numStr = m.group(1);
        } else if ((m = AMOUNT_SIMPLE_NUMBER_PATTERN.matcher(text)).matches() && box.height() >= medianHeight * 1.35) {
            // 仅对明显放大的独立数字盒子放行（防止把订单号、日期当金额）
            sign = m.group(1);
            numStr = m.group(2);
        }

        if (numStr == null) return null;
        // 过滤明显像时间或日期或极长号码的盒子
        if (text.contains(":") || text.contains("：") && numStr.length() > 8) {
            if (!hasCurrencySymbol) return null;
        }

        double val;
        try {
            val = Double.parseDouble(numStr.replace(",", ""));
        } catch (NumberFormatException e) {
            return null;
        }
        if (val < 0.01 || val > 9999999) return null;

        int score = 0;
        // 字号权重
        if (medianHeight > 0) {
            double ratio = (double) box.height() / medianHeight;
            if (ratio >= 1.6) score += 50;
            else if (ratio >= 1.3) score += 25;
        }
        // 符号权重
        if (hasCurrencySymbol) score += 15;
        if ("-".equals(sign) || "+".equals(sign)) score += 15;
        if (numStr.contains(".")) score += 8;

        // 上下文正负权重
        String nearContext = prevRowText + " " + rowText;
        for (String kw : POSITIVE_AMOUNT_CONTEXT) {
            if (nearContext.contains(kw)) {
                score += 20;
                break;
            }
        }
        // 若是同行噪声词，强惩罚 -80；若仅相邻行有“优惠”，只惩罚该行数值本身更小的情况
        boolean penalized = false;
        for (String neg : NEGATIVE_AMOUNT_CONTEXT) {
            if (rowText.contains(neg)) {
                score -= 80;
                penalized = true;
                break;
            }
        }
        if (!penalized && (text.startsWith("已省") || text.startsWith("优惠"))) {
            score -= 80;
        }
        // 忽略远下方广告/推广行
        if (screenHeight > 0) {
            double yRatio = (double) box.centerY() / screenHeight;
            if (yRatio >= 0.10 && yRatio <= 0.60) {
                score += 10;
            } else if (yRatio > 0.78) {
                score -= 20;
            }
        }
        // 避免“退款/查看”等按钮行干扰
        if (nextRowText.contains("优惠券") && rowText.contains("减")) {
            score -= 40;
        }

        AmountCandidate c = new AmountCandidate();
        c.amount = String.format(Locale.US, "%.2f", val);
        c.value = val;
        c.hasMinus = "-".equals(sign);
        c.hasPlus = "+".equals(sign);
        c.score = score;
        c.rowIndex = rowIndex;
        c.boxHeight = box.height();
        return c;
    }

    private static String extractKeyValueFromRows(List<List<TextBox>> rows, String[] keys) {
        for (int r = 0; r < rows.size(); r++) {
            List<TextBox> row = rows.get(r);
            for (int c = 0; c < row.size(); c++) {
                String cell = cleanColon(row.get(c).text);
                for (String key : keys) {
                    if (cell.equals(key)) {
                        // 优先同行右侧
                        if (c + 1 < row.size()) {
                            String rightVal = cleanValue(row.get(c + 1).text);
                            if (isValidFieldValue(rightVal)) return rightVal;
                        }
                        // 其次下一行
                        if (r + 1 < rows.size() && !rows.get(r + 1).isEmpty()) {
                            String nextVal = cleanValue(rows.get(r + 1).get(0).text);
                            if (isValidFieldValue(nextVal)) return nextVal;
                        }
                    } else if (cell.startsWith(key)) {
                        String rest = cell.substring(key.length()).replaceAll("^[：:\\s]+", "").trim();
                        if (isValidFieldValue(rest)) {
                            return rest;
                        }
                    }
                }
            }
        }
        return null;
    }

    private static String extractMerchantAboveAmount(List<List<TextBox>> rows, int amountRowIndex) {
        for (int r = amountRowIndex - 1; r >= 0 && r >= amountRowIndex - 2; r--) {
            for (TextBox box : rows.get(r)) {
                String t = sanitizeDisplayText(box.text);
                if (t == null || t.length() < 2 || t.length() > 28) continue;
                if (isHeaderStopword(t)) continue;
                if (t.matches("^[\\d.¥￥,+-]+$")) continue;
                if (t.contains("账单") || t.contains("状态")) continue;
                return t;
            }
        }
        return null;
    }

    private static boolean isHeaderStopword(String s) {
        for (String w : UI_HEADER_STOPWORDS) {
            if (s.equals(w)) return true;
        }
        return false;
    }

    private static String extractMultilineKeyValue(String[] lines, String[] keys) {
        for (int i = 0; i < lines.length; i++) {
            String trimmed = cleanColon(lines[i]);
            for (String key : keys) {
                if (trimmed.equals(key) && i + 1 < lines.length) {
                    String next = cleanValue(lines[i + 1]);
                    if (isValidFieldValue(next)) return next;
                }
            }
        }
        return null;
    }

    private static String cleanColon(String s) {
        return s == null ? "" : s.trim().replaceAll("[：:]+$", "").trim();
    }

    /**
     * 清洗展示文本：去除首尾空白和常见界面装饰/导向标点（保留内部引号、括号、连字符如 "快乐"数码 / 7-11 / 卡(8848)）
     * 纯标点或纯数字返回 null，避免填入垃圾符号
     */
    public static String sanitizeDisplayText(String s) {
        if (s == null) return null;
        String edgeChars = "[\\s：:>›»→←|·•…—–\\-_=*#~,，.。;；!！?？/\\\\]+";
        String cleaned = s.replaceAll("^" + edgeChars, "")
            .replaceAll(edgeChars + "$", "")
            .trim();
        if (cleaned.isEmpty()) return null;
        // 至少包含 1 个中文或英文字母，拒绝纯标点/纯数字
        if (!cleaned.matches(".*[\\u4e00-\\u9fa5a-zA-Z].*")) {
            return null;
        }
        return cleaned;
    }

    private static String cleanValue(String s) {
        return sanitizeDisplayText(s);
    }

    private static boolean isValidFieldValue(String v) {
        String cleaned = sanitizeDisplayText(v);
        if (cleaned == null || cleaned.length() > 40) return false;
        if (cleaned.matches("^[¥￥]?\\s*\\d+(?:\\.\\d{1,2})?$")) return false;
        return !isHeaderStopword(cleaned);
    }

    private static String extractPaymentMethodFromText(String text, String[] lines) {
        Matcher m = PAYMENT_KEY_PATTERN.matcher(text);
        if (m.find()) {
            String val = sanitizeDisplayText(m.group(1));
            if (isValidFieldValue(val)) return val;
        }
        String multi = extractMultilineKeyValue(lines, PAYMENT_METHOD_KEYS);
        if (multi != null) return multi;
        return extractPaymentMethodFallback(text);
    }

    private static String extractPaymentMethodFallback(String text) {
        Matcher m = PAYMENT_METHOD_FALLBACK_PATTERN.matcher(text);
        if (m.find()) {
            return sanitizeDisplayText(m.group(1));
        }
        return null;
    }

    private static String normalizePaymentMethod(String method, String packageName) {
        String cleaned = sanitizeDisplayText(method);
        if (cleaned == null) {
            return null;
        }
        cleaned = cleaned.replaceAll("\\s+", "");
        if ("零钱".equals(cleaned) && "com.tencent.mm".equals(packageName)) {
            return "微信零钱";
        }
        if ("余额".equals(cleaned) && "com.eg.android.AlipayGphone".equals(packageName)) {
            return "支付宝余额";
        }
        return cleaned;
    }

    // ==================== 纯文本兼容辅助方法 ====================

    private static String extractAmount(String text) {
        String nonPromo = filterPromoLines(text);
        if (!nonPromo.isEmpty() && !nonPromo.equals(text)) {
            String amt = extractAmountFromSlice(nonPromo);
            if (amt != null) return amt;
        }
        return extractAmountFromSlice(text);
    }

    private static String extractAmountFromSlice(String text) {
        Matcher m = AMOUNT_CNY_PATTERN.matcher(text);
        if (m.find()) {
            String formatted = formatAmount(m.group(2));
            if (formatted != null) return formatted;
        }

        m = AMOUNT_KEYWORD_PATTERN.matcher(text);
        if (m.find()) {
            String formatted = formatAmount(m.group(2));
            if (formatted != null) return formatted;
        }

        m = AMOUNT_SIGNED_PATTERN.matcher(text);
        if (m.find()) {
            String formatted = formatAmount(m.group(2));
            if (formatted != null) return formatted;
        }

        m = AMOUNT_GENERIC_PATTERN.matcher(text);
        String bestAmount = null;
        while (m.find()) {
            String candidate = m.group(1).replace(",", "");
            double val = Double.parseDouble(candidate);
            if (val >= 0.01 && val <= 999999) {
                if (bestAmount == null || val > Double.parseDouble(bestAmount)) {
                    bestAmount = candidate;
                }
            }
        }
        return bestAmount != null ? formatAmount(bestAmount) : null;
    }

    private static String detectPrimaryAmountSign(String text) {
        Matcher m = AMOUNT_CNY_PATTERN.matcher(text);
        if (m.find() && m.group(1) != null) {
            return m.group(1);
        }
        m = AMOUNT_SIGNED_PATTERN.matcher(text);
        if (m.find()) {
            String before = text.substring(Math.max(0, m.start() - 8), m.start());
            if (!before.contains("优惠") && !before.contains("立减") && !before.contains("满减") && !before.contains("抵扣")) {
                return m.group(1);
            }
        }
        return null;
    }

    private static String formatAmount(String amount) {
        if (amount == null) return null;
        try {
            double val = Double.parseDouble(amount.replace(",", "").trim());
            if (val <= 0 || !Double.isFinite(val)) return null;
            return String.format(Locale.US, "%.2f", val);
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private static String extractMerchant(String text) {
        Matcher m = MERCHANT_PATTERN.matcher(text);
        if (m.find()) {
            String merchant = sanitizeDisplayText(m.group(1).replaceAll("[\\s\\n]+", ""));
            if (merchant != null && merchant.length() > 1 && merchant.length() <= 30 && !isHeaderStopword(merchant)) {
                return merchant;
            }
        }
        for (String merchant : KNOWN_MERCHANTS) {
            if (text.contains(merchant)) {
                return merchant;
            }
        }
        return null;
    }

    private static String extractDate(String text) {
        Matcher m = DATE_CN_PATTERN.matcher(text);
        if (m.find()) return formatDate(m.group(1), m.group(2), m.group(3));

        m = DATE_DOT_PATTERN.matcher(text);
        if (m.find()) return formatDate(m.group(1), m.group(2), m.group(3));

        m = DATE_DASH_PATTERN.matcher(text);
        if (m.find()) return formatDate(m.group(1), m.group(2), m.group(3));

        m = DATE_SLASH_PATTERN.matcher(text);
        if (m.find()) return formatDate(m.group(1), m.group(2), m.group(3));

        return getTodayDate();
    }

    private static String formatDate(String year, String month, String day) {
        try {
            int y = Integer.parseInt(year);
            int m = Integer.parseInt(month);
            int d = Integer.parseInt(day);
            if (m < 1 || m > 12 || d < 1 || d > 31) {
                return getTodayDate();
            }
            Calendar cal = Calendar.getInstance();
            cal.setLenient(false);
            cal.set(y, m - 1, d, 0, 0, 0);
            cal.set(Calendar.MILLISECOND, 0);
            cal.getTime();
            return String.format(Locale.US, "%04d-%02d-%02d", y, m, d);
        } catch (Exception e) {
            return getTodayDate();
        }
    }

    private static String getTodayDate() {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
    }

    private static String sanitizeIncomeText(String text) {
        return text
            .replace("收款方", "")
            .replace("收款商户", "")
            .replace("收款账户", "")
            .replace("收款人", "")
            .replace("收款码", "")
            .replace("收款小账本", "")
            .replace("商家已收款", "")
            .replace("商户已收款", "")
            .replace("申请退款", "")
            .replace("可申请退款", "")
            .replace("退款说明", "")
            .replace("退款保障", "")
            .replace("无理由退款", "")
            .replace("极速退款", "")
            .replace("退货退款说明", "")
            .replace("提现免手续费", "")
            .replace("免费提现", "")
            .replace("提现券", "")
            .replace("提现额度", "")
            .replace("余额宝收益", "")
            .replace("零钱通收益", "")
            .replace("七日年化收益", "")
            .replace("年化收益", "")
            .replace("昨日收益", "")
            .replace("消费返还", "")
            .replace("积分返还", "")
            .replace("积分到账", "")
            .replace("已转入商户", "")
            .replace("已转入商家", "")
            .replace("转入零钱通", "")
            .replace("领红包", "")
            .replace("立减红包", "")
            .replace("红包抵扣", "")
            .replace("支付得红包", "")
            .replace("消费红包", "");
    }

    private static String filterPromoLines(String text) {
        if (text == null || text.isEmpty()) return "";
        String[] promoTokens = {
            "领红包", "红包抵扣", "立减红包", "支付得红包", "消费红包",
            "免费提现", "提现券", "提现免手续费", "余额宝", "七日年化",
            "广告", "最高可领", "积分", "提额", "无理由退款", "退款保障"
        };
        StringBuilder sb = new StringBuilder();
        for (String line : text.split("\\n")) {
            String trimmed = line.trim();
            if (trimmed.isEmpty()) continue;
            boolean isPromo = false;
            for (String token : promoTokens) {
                if (trimmed.contains(token)) {
                    isPromo = true;
                    break;
                }
            }
            if (isPromo) continue;
            if (sb.length() > 0) sb.append('\n');
            sb.append(trimmed);
        }
        return sb.toString();
    }

    private static boolean containsStrongIncomeKeyword(String text) {
        String sanitized = sanitizeIncomeText(text);
        String[] strongIncomeKeywords = {
            "退款成功", "退款到账", "已退款", "退回账户",
            "收款成功", "收到转账", "收钱码收款",
            "工资到账", "薪资", "发工资", "报销到账",
            "红包收入", "压岁钱", "分红", "股息", "理财收益", "利息收入"
        };
        for (String keyword : strongIncomeKeywords) {
            if (sanitized.contains(keyword)) return true;
        }
        return false;
    }

    private static boolean containsStrongExpenseKeyword(String text) {
        String sanitized = sanitizeIncomeText(text);
        String[] expenseSignals = {
            "支付成功", "付款成功", "付款给", "实付", "扣款",
            "交易成功", "消费", "支出", "向商户付款"
        };
        for (String sig : expenseSignals) {
            if (sanitized.contains(sig)) return true;
        }
        return false;
    }

    private static boolean detectIncome(String text) {
        String sanitized = sanitizeIncomeText(text);
        if (containsStrongIncomeKeyword(text)) {
            return true;
        }
        if (containsStrongExpenseKeyword(text)) {
            return false;
        }
        String[] incomeKeywords = {
            "收入", "进账", "工资", "奖金", "发薪", "报销",
            "利息", "收益", "退款", "收款"
        };
        for (String keyword : incomeKeywords) {
            if (sanitized.contains(keyword)) return true;
        }
        return false;
    }

    private static String matchCategory(String text, Map<String, String[]> categoryMap) {
        for (Map.Entry<String, String[]> entry : categoryMap.entrySet()) {
            for (String keyword : entry.getValue()) {
                if (text.contains(keyword)) {
                    return entry.getKey();
                }
            }
        }
        return "其他";
    }

    private static String generateNote(String text, String merchant) {
        String cleanMerchant = sanitizeDisplayText(merchant);
        if (cleanMerchant != null) {
            return cleanMerchant;
        }
        String[] lines = text.split("\\n");
        for (String line : lines) {
            String cleaned = sanitizeDisplayText(line);
            if (cleaned == null || cleaned.length() < 2 || cleaned.length() > 30) continue;
            if (STATUS_BAR_NOISE.matcher(cleaned).find()) continue;
            if (isHeaderStopword(cleaned)) continue;
            return cleaned;
        }
        return "";
    }

    private static String filterStatusBarNoise(String text) {
        String[] lines = text.split("\\n");
        StringBuilder sb = new StringBuilder();
        for (String line : lines) {
            String trimmed = line.trim();
            if (trimmed.isEmpty()) continue;
            if (STATUS_BAR_NOISE.matcher(trimmed).matches()) continue;
            if (trimmed.matches("^[上下]午\\s*\\d{1,2}:\\d{2}$")) continue;
            if (sb.length() > 0) sb.append("\n");
            sb.append(trimmed);
        }
        return sb.toString();
    }

    private static double calculateConfidence(ParseResult result) {
        double score = 0.0;
        if (result.amount != null && !result.amount.equals("0.00")) score += 0.45;
        if (result.merchant != null && !result.merchant.isEmpty()) score += 0.25;
        if (result.category != null && !result.category.equals("其他")) score += 0.15;
        if (result.paymentMethod != null && !result.paymentMethod.isEmpty()) score += 0.10;
        if (result.date != null && !result.date.equals(getTodayDate())) score += 0.05;
        return Math.min(1.0, Math.round(score * 100.0) / 100.0);
    }
}
