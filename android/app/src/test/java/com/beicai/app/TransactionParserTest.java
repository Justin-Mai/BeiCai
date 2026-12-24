package com.beicai.app;

import org.junit.Test;

import java.text.SimpleDateFormat;
import java.util.Arrays;
import java.util.Date;
import java.util.List;
import java.util.Locale;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;

public class TransactionParserTest {

    @Test
    public void wechatPaymentWithPayeeLabelIsParsedAsExpense() {
        String text = "12:30\n5G\n支付成功\n收款方：星巴克咖啡\n¥38.00\n2026年12月20日";
        TransactionParser.ParseResult res = TransactionParser.parse(text);
        assertEquals("expense", res.type);
        assertEquals("38.00", res.amount);
        assertEquals("餐饮", res.category);
        assertEquals("restaurant-outline", res.icon);
        assertEquals("2026-12-20", res.date);
    }

    @Test
    public void alipayRefundSuccessIsParsedAsIncome() {
        String text = "退款成功\n已退款至支付宝余额\n¥128.50\n2026-12-21";
        TransactionParser.ParseResult res = TransactionParser.parse(text);
        assertEquals("income", res.type);
        assertEquals("128.50", res.amount);
        assertEquals("退款", res.category);
        assertEquals("arrow-undo-outline", res.icon);
        assertEquals("2026-12-21", res.date);
    }

    @Test
    public void thousandsSeparatorAmountIsParsedProperly() {
        String text = "支付成功\n实付：¥1,280.50\n京东商城";
        TransactionParser.ParseResult res = TransactionParser.parse(text);
        assertEquals("expense", res.type);
        assertEquals("1280.50", res.amount);
        assertEquals("购物", res.category);
    }

    @Test
    public void invalidDateFallsBackToToday() {
        String today = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
        String text = "支付成功\n¥15.00\n2026-99-99";
        TransactionParser.ParseResult res = TransactionParser.parse(text);
        assertEquals(today, res.date);

        String overflow = "支付成功\n¥15.00\n2026-02-30";
        assertEquals(today, TransactionParser.parse(overflow).date);
    }

    @Test
    public void statusBarNoiseDoesNotStripNormalMerchantNames() {
        String text = "5G\n85%\n3条未读\n分享\n分享小馆\n¥45.00";
        TransactionParser.ParseResult res = TransactionParser.parse(text);
        assertEquals("45.00", res.amount);
        assertEquals("分享小馆", res.note);
    }

    @Test
    public void merchantWithQuotesAndIconsAlignedWithFrontend() {
        String text = "付款成功\n商户：\"快乐\"数码\n¥299.00";
        TransactionParser.ParseResult res = TransactionParser.parse(text);
        assertEquals("expense", res.type);
        assertEquals("\"快乐\"数码", res.merchant);
        assertEquals("数码", res.category);
        assertEquals("phone-portrait-outline", res.icon);

        TransactionParser.ParseResult salary = TransactionParser.parse("工资到账\n¥8,000.00");
        assertEquals("income", salary.type);
        assertEquals("8000.00", salary.amount);
        assertEquals("工资", salary.category);
        assertEquals("wallet-outline", salary.icon);

        TransactionParser.ParseResult snack = TransactionParser.parse("支付成功\n良品铺子零食\n¥22.00");
        assertNotNull(snack.icon);
        assertEquals("ice-cream-outline", snack.icon);
    }

    @Test
    public void paymentWithRefundTipRemainsExpense() {
        String text = "支付成功\n收款方：肯德基\n订单有疑问可申请退款\n¥36.00";
        TransactionParser.ParseResult res = TransactionParser.parse(text);
        assertEquals("expense", res.type);
        assertEquals("36.00", res.amount);
        assertEquals("餐饮", res.category);
    }

    @Test
    public void spatialScoringPrefersLargeMainAmountOverCouponAndBalance() {
        List<TransactionParser.TextBox> boxes = Arrays.asList(
            new TransactionParser.TextBox("支付成功", 360, 260, 720, 320),
            new TransactionParser.TextBox("¥38.50", 300, 420, 780, 560),
            new TransactionParser.TextBox("优惠立减", 80, 700, 300, 745),
            new TransactionParser.TextBox("-¥10.00", 800, 700, 1000, 745),
            new TransactionParser.TextBox("可用余额", 80, 800, 300, 845),
            new TransactionParser.TextBox("¥2340.00", 780, 800, 1000, 845),
            new TransactionParser.TextBox("收款方", 80, 900, 280, 945),
            new TransactionParser.TextBox("麦当劳", 780, 900, 1000, 945),
            new TransactionParser.TextBox("支付方式", 80, 1000, 280, 1045),
            new TransactionParser.TextBox("零钱", 860, 1000, 1000, 1045)
        );
        TransactionParser.ParseResult res = TransactionParser.parseBoxes(
            boxes, 1080, 2400, "com.tencent.mm", "accessibility"
        );
        assertEquals("expense", res.type);
        assertEquals("38.50", res.amount);
        assertEquals("麦当劳", res.merchant);
        assertEquals("餐饮", res.category);
        assertEquals("微信零钱", res.paymentMethod);
        assertEquals("accessibility", res.source);
    }

    @Test
    public void wechatBillDetailWithNegativeLargeAmountAndBankCard() {
        List<TransactionParser.TextBox> boxes = Arrays.asList(
            new TransactionParser.TextBox("账单详情", 420, 160, 660, 210),
            new TransactionParser.TextBox("瑞幸咖啡", 400, 340, 680, 400),
            new TransactionParser.TextBox("-56.80", 300, 460, 780, 580),
            new TransactionParser.TextBox("当前状态", 80, 720, 260, 765),
            new TransactionParser.TextBox("支付成功", 800, 720, 1000, 765),
            new TransactionParser.TextBox("支付方式", 80, 820, 260, 865),
            new TransactionParser.TextBox("招商银行信用卡(8848)", 520, 820, 1000, 865),
            new TransactionParser.TextBox("2026-12-22 14:20:00", 560, 920, 1000, 965)
        );
        TransactionParser.ParseResult res = TransactionParser.parseBoxes(
            boxes, 1080, 2400, "com.tencent.mm", "ocr"
        );
        assertEquals("expense", res.type);
        assertEquals("56.80", res.amount);
        assertEquals("瑞幸咖啡", res.merchant);
        assertEquals("餐饮", res.category);
        assertEquals("招商银行信用卡(8848)", res.paymentMethod);
        assertEquals("2026-12-22", res.date);
    }

    @Test
    public void alipayMultilineKeyValueParsesMerchantAndHuabei() {
        String text = "付款成功\n¥19.90\n收款方\n瑞幸咖啡\n付款方式\n花呗";
        TransactionParser.ParseResult res = TransactionParser.parse(text);
        assertEquals("expense", res.type);
        assertEquals("19.90", res.amount);
        assertEquals("瑞幸咖啡", res.merchant);
        assertEquals("餐饮", res.category);
        assertEquals("花呗", res.paymentMethod);
    }

    @Test
    public void mergeAiJsonHandlesMarkdownFenceAndFallbacks() {
        TransactionParser.ParseResult base = TransactionParser.parse("¥10.00");
        String aiOutput = "```json\n{\"amount\":\"42.50\",\"type\":\"expense\",\"category\":\"交通\",\"merchant\":\"滴滴出行\",\"paymentMethod\":\"花呗\",\"date\":\"2026-99-99\",\"note\":\"打车回家\"}\n```";
        TransactionParser.ParseResult merged = TransactionParser.mergeAiJson(base, aiOutput, "local_gemma");
        String today = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());

        assertEquals("42.50", merged.amount);
        assertEquals("expense", merged.type);
        assertEquals("交通", merged.category);
        assertEquals("bus-outline", merged.icon);
        assertEquals("滴滴出行", merged.merchant);
        assertEquals("花呗", merged.paymentMethod);
        assertEquals(today, merged.date);
        assertEquals("打车回家", merged.note);
        assertEquals("local_gemma", merged.source);
    }

    @Test
    public void stripsLeadingTrailingPunctuationAndRejectsPureSymbols() {
        String text = "付款成功\n---\n···\n>>\n收款方：星巴克咖啡 >\n付款方式：花呗 ›\n¥28.00";
        TransactionParser.ParseResult res = TransactionParser.parse(text);
        assertEquals("expense", res.type);
        assertEquals("28.00", res.amount);
        assertEquals("星巴克咖啡", res.merchant);
        assertEquals("星巴克咖啡", res.note);
        assertEquals("花呗", res.paymentMethod);

        String onlyNoiseNote = "---\n···\n>>\n:::";
        TransactionParser.ParseResult noiseRes = TransactionParser.parse(onlyNoiseNote);
        assertEquals("", noiseRes.note);
    }

    @Test
    public void promoAndWalletTextDoNotMisclassifyExpenseTypeOrCategory() {
        String text = "老乡鸡\n-28.00\n商家已收款\n零钱钱包\n红包抵扣¥2.00\n免费提现\n余额宝七日年化收益\n7天无理由退款";
        TransactionParser.ParseResult res = TransactionParser.parse(text);
        assertEquals("expense", res.type);
        assertEquals("28.00", res.amount);
        assertEquals("餐饮", res.category);
    }
}
