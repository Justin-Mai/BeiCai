package com.beicai.app;

import android.accessibilityservice.AccessibilityService;
import android.graphics.Bitmap;
import android.graphics.Rect;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.Display;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

/**
 * 无障碍服务 - 用于主动收起通知栏、直读界面文本节点树及静默截图
 * 优先直读 AccessibilityNodeInfo (零延迟、100% 字符准确)，失败时回退 takeScreenshot() (API 30+)
 */
public class AutoBookAccessibilityService extends AccessibilityService {

    private static final String TAG = "AutoBookService";
    private static final int MAX_NODE_DEPTH = 25;
    private static final int MAX_NODE_COUNT = 300;

    private static AutoBookAccessibilityService instance;
    private static final AtomicReference<Bitmap> screenshotResult = new AtomicReference<>(null);
    private static final AtomicReference<String> screenshotError = new AtomicReference<>(null);
    private static CountDownLatch screenshotLatch;

    /** 无障碍窗口文本捕获结果 */
    public static class WindowCaptureResult {
        public final List<TransactionParser.TextBox> boxes;
        public final String packageName;
        public final int screenWidth;
        public final int screenHeight;
        public final String rawText;

        public WindowCaptureResult(
            List<TransactionParser.TextBox> boxes,
            String packageName,
            int screenWidth,
            int screenHeight,
            String rawText
        ) {
            this.boxes = boxes;
            this.packageName = packageName;
            this.screenWidth = screenWidth;
            this.screenHeight = screenHeight;
            this.rawText = rawText;
        }
    }

    @Override
    public void onServiceConnected() {
        super.onServiceConnected();
        instance = this;
        Log.i(TAG, "无障碍服务已连接");
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        // 按需在用户点击“自动记”时主动采集，避免后台常驻消耗
    }

    @Override
    public void onInterrupt() {
        Log.w(TAG, "无障碍服务被中断");
    }

    @Override
    public void onDestroy() {
        super.onDestroy();
        instance = null;
        Log.i(TAG, "无障碍服务已销毁");
    }

    /** 检查无障碍服务是否正在运行 */
    public static boolean isRunning() {
        return instance != null;
    }

    /**
     * 主动收起系统通知栏（Android 12 / API 31+）
     * @return 是否成功触发收起动作
     */
    public static boolean dismissNotificationShade() {
        if (instance == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            return false;
        }
        if (Looper.myLooper() == Looper.getMainLooper()) {
            try {
                return instance.performGlobalAction(GLOBAL_ACTION_DISMISS_NOTIFICATION_SHADE);
            } catch (Exception e) {
                Log.w(TAG, "收起通知栏失败: " + e.getMessage());
                return false;
            }
        }
        AtomicBoolean ok = new AtomicBoolean(false);
        CountDownLatch latch = new CountDownLatch(1);
        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                ok.set(instance.performGlobalAction(GLOBAL_ACTION_DISMISS_NOTIFICATION_SHADE));
            } catch (Exception e) {
                Log.w(TAG, "收起通知栏失败: " + e.getMessage());
            } finally {
                latch.countDown();
            }
        });
        try {
            latch.await(500, TimeUnit.MILLISECONDS);
        } catch (InterruptedException ignored) {}
        return ok.get();
    }

    /**
     * 捕获当前非本应用、非 SystemUI 的顶层应用窗口文本节点树
     * 必须在后台线程调用（内部切至主线程等待最多 2 秒）
     */
    public static WindowCaptureResult captureWindowTextNodes() {
        if (instance == null) {
            return null;
        }
        AtomicReference<WindowCaptureResult> ref = new AtomicReference<>(null);
        CountDownLatch latch = new CountDownLatch(1);

        new Handler(Looper.getMainLooper()).post(() -> {
            AccessibilityNodeInfo targetRoot = null;
            boolean shouldRecycleTarget = false;
            try {
                String ownPkg = instance.getPackageName();
                targetRoot = findTargetWindowRoot(instance, ownPkg);
                shouldRecycleTarget = targetRoot != null;

                if (targetRoot == null) {
                    return;
                }

                String pkgName = targetRoot.getPackageName() != null
                    ? targetRoot.getPackageName().toString()
                    : "";

                DisplayMetrics metrics = new DisplayMetrics();
                WindowManager wm = (WindowManager) instance.getSystemService(WINDOW_SERVICE);
                if (wm != null) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        Rect bounds = wm.getCurrentWindowMetrics().getBounds();
                        metrics.widthPixels = bounds.width();
                        metrics.heightPixels = bounds.height();
                    } else {
                        wm.getDefaultDisplay().getRealMetrics(metrics);
                    }
                }
                if (metrics.widthPixels <= 0 || metrics.heightPixels <= 0) {
                    DisplayMetrics fallback = instance.getResources().getDisplayMetrics();
                    metrics.widthPixels = fallback.widthPixels;
                    metrics.heightPixels = fallback.heightPixels;
                }

                List<TransactionParser.TextBox> boxes = new ArrayList<>();
                int[] visitedCounter = { 0 };
                traverseNodes(targetRoot, 0, visitedCounter, boxes);

                if (boxes.isEmpty()) {
                    return;
                }

                StringBuilder sb = new StringBuilder();
                for (TransactionParser.TextBox box : boxes) {
                    if (sb.length() > 0) sb.append('\n');
                    sb.append(box.text);
                }

                ref.set(new WindowCaptureResult(
                    boxes,
                    pkgName,
                    metrics.widthPixels,
                    metrics.heightPixels,
                    sb.toString()
                ));
            } catch (Exception e) {
                Log.w(TAG, "采集窗口文本节点失败: " + e.getMessage());
            } finally {
                if (shouldRecycleTarget && targetRoot != null) {
                    try {
                        targetRoot.recycle();
                    } catch (Exception ignored) {}
                }
                latch.countDown();
            }
        });

        try {
            latch.await(2, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Log.w(TAG, "采集窗口文本节点被中断");
            return null;
        }
        return ref.get();
    }

    private static AccessibilityNodeInfo findTargetWindowRoot(AccessibilityService service, String ownPkg) {
        AccessibilityNodeInfo active = service.getRootInActiveWindow();
        if (active != null) {
            String pkg = active.getPackageName() != null ? active.getPackageName().toString() : "";
            if (!isIgnoredPackage(pkg, ownPkg)) {
                return active;
            }
            try {
                active.recycle();
            } catch (Exception ignored) {}
        }

        List<AccessibilityWindowInfo> windows = service.getWindows();
        if (windows == null || windows.isEmpty()) {
            return null;
        }

        AccessibilityNodeInfo bestRoot = null;
        long bestArea = -1;
        boolean bestIsActive = false;
        Rect rect = new Rect();

        for (AccessibilityWindowInfo win : windows) {
            if (win == null || win.getType() != AccessibilityWindowInfo.TYPE_APPLICATION) {
                continue;
            }
            AccessibilityNodeInfo root = win.getRoot();
            if (root == null) {
                continue;
            }
            String pkg = root.getPackageName() != null ? root.getPackageName().toString() : "";
            if (isIgnoredPackage(pkg, ownPkg)) {
                try { root.recycle(); } catch (Exception ignored) {}
                continue;
            }

            win.getBoundsInScreen(rect);
            long area = Math.max(0L, (long) rect.width() * rect.height());
            boolean isActive = win.isActive();

            boolean better = (bestRoot == null)
                || (isActive && !bestIsActive)
                || (isActive == bestIsActive && area > bestArea);

            if (better) {
                if (bestRoot != null) {
                    try { bestRoot.recycle(); } catch (Exception ignored) {}
                }
                bestRoot = root;
                bestArea = area;
                bestIsActive = isActive;
            } else {
                try { root.recycle(); } catch (Exception ignored) {}
            }
        }
        return bestRoot;
    }

    private static boolean isIgnoredPackage(String pkg, String ownPkg) {
        if (pkg == null || pkg.isEmpty()) return true;
        if (ownPkg != null && pkg.equals(ownPkg)) return true;
        return "com.android.systemui".equals(pkg);
    }

    private static void traverseNodes(
        AccessibilityNodeInfo node,
        int depth,
        int[] visitedCounter,
        List<TransactionParser.TextBox> outBoxes
    ) {
        if (node == null || depth > MAX_NODE_DEPTH || visitedCounter[0] >= MAX_NODE_COUNT) {
            return;
        }
        visitedCounter[0]++;

        if (node.isVisibleToUser()) {
            CharSequence text = node.getText();
            String value = text != null ? text.toString().trim() : "";
            if (value.isEmpty()) {
                CharSequence desc = node.getContentDescription();
                String descStr = desc != null ? desc.toString().trim() : "";
                if (isUsefulContentDescription(descStr)) {
                    value = descStr;
                }
            }

            if (!value.isEmpty()) {
                Rect rect = new Rect();
                node.getBoundsInScreen(rect);
                if (rect.width() > 0 && rect.height() > 0) {
                    outBoxes.add(new TransactionParser.TextBox(
                        value,
                        rect.left,
                        rect.top,
                        rect.right,
                        rect.bottom
                    ));
                }
            }
        }

        int childCount = node.getChildCount();
        for (int i = 0; i < childCount && visitedCounter[0] < MAX_NODE_COUNT; i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child == null) continue;
            try {
                traverseNodes(child, depth + 1, visitedCounter, outBoxes);
            } finally {
                try {
                    child.recycle();
                } catch (Exception ignored) {}
            }
        }
    }

    private static boolean isUsefulContentDescription(String desc) {
        if (desc == null || desc.isEmpty() || desc.length() > 60) {
            return false;
        }
        // 过滤常见无意义的纯按钮播报描述
        return !"按钮".equals(desc) && !"图片".equals(desc) && !"关闭".equals(desc) && !"返回".equals(desc);
    }

    /**
     * 将 Hardware Bitmap 安全转换为 ARGB_8888 软件位图，避免部分机型裁剪或传入 ML Kit 崩溃
     */
    private static Bitmap toSoftwareBitmap(Bitmap bitmap) {
        if (bitmap == null) return null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && bitmap.getConfig() == Bitmap.Config.HARDWARE) {
            Bitmap software = bitmap.copy(Bitmap.Config.ARGB_8888, false);
            bitmap.recycle();
            return software;
        }
        return bitmap;
    }

    /**
     * 同步截图方法（在后台线程调用）
     * @param timeoutSeconds 超时时间（秒）
     * @return 截图Bitmap，失败返回null
     */
    public static Bitmap takeScreenshotSync(int timeoutSeconds) {
        if (instance == null) {
            Log.e(TAG, "无障碍服务未运行");
            return null;
        }

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            Log.e(TAG, "截图需要 Android 11 (API 30) 或更高版本");
            return null;
        }

        screenshotResult.set(null);
        screenshotError.set(null);
        screenshotLatch = new CountDownLatch(1);

        Handler mainHandler = new Handler(Looper.getMainLooper());
        mainHandler.post(() -> {
            try {
                instance.takeScreenshot(
                    Display.DEFAULT_DISPLAY,
                    instance.getMainExecutor(),
                    new TakeScreenshotCallback() {
                        @Override
                        public void onSuccess(ScreenshotResult result) {
                            try {
                                Bitmap hardware = Bitmap.wrapHardwareBuffer(
                                    result.getHardwareBuffer(), result.getColorSpace()
                                );
                                result.getHardwareBuffer().close();
                                screenshotResult.set(toSoftwareBitmap(hardware));
                            } catch (Exception e) {
                                screenshotError.set("处理截图失败: " + e.getMessage());
                            } finally {
                                screenshotLatch.countDown();
                            }
                        }

                        @Override
                        public void onFailure(int errorCode) {
                            String errorMsg;
                            switch (errorCode) {
                                case 1: // ERROR_DISPLAY_UNAVAILABLE
                                    errorMsg = "屏幕不可用";
                                    break;
                                case 2: // ERROR_INVALID_DISPLAY
                                    errorMsg = "无效的屏幕";
                                    break;
                                case 3: // ERROR_SECURITY
                                    errorMsg = "安全限制，无法截图";
                                    break;
                                default:
                                    errorMsg = "截图失败，错误码: " + errorCode;
                            }
                            screenshotError.set(errorMsg);
                            screenshotLatch.countDown();
                        }
                    }
                );
            } catch (Exception e) {
                screenshotError.set("调用截图失败: " + e.getMessage());
                screenshotLatch.countDown();
            }
        });

        try {
            boolean completed = screenshotLatch.await(timeoutSeconds, TimeUnit.SECONDS);
            if (!completed) {
                Log.e(TAG, "截图超时");
                return null;
            }
        } catch (InterruptedException e) {
            Log.e(TAG, "截图被中断");
            return null;
        }

        Bitmap result = screenshotResult.get();
        if (result == null) {
            String error = screenshotError.get();
            Log.e(TAG, error != null ? error : "截图返回空结果");
        }
        return result;
    }
}
