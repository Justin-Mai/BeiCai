package com.beicai.app;

import org.junit.Test;

import java.text.SimpleDateFormat;
import java.util.Date;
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
}
