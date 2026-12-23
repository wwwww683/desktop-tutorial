package cn.edu.xju.schedule;

import android.util.Log;

/**
 * C 核心（native/xju_core）的加载器与原生方法声明。
 *
 * libxju_core.so 由 native/CMakeLists.txt 构建后打进 APK 的 lib/&lt;abi&gt;/；
 * 老安装包或没装 NDK 的构建里没有这个 .so，此时 {@link #available()} 为 false，
 * 网页侧会退回纯 JS 实现（store.js 的 nativeStats 探测失败就走原路径）。
 */
public final class NativeCore {
    private static final String TAG = "XjuCore";
    private static final boolean LOADED;

    static {
        boolean ok;
        try {
            System.loadLibrary("xju_core");
            ok = true;
        } catch (Throwable t) {
            Log.i(TAG, "libxju_core.so 不可用，使用 JS 实现: " + t);
            ok = false;
        }
        LOADED = ok;
    }

    private NativeCore() {
    }

    public static boolean available() {
        return LOADED;
    }

    public static native double nativePoint(double score);

    public static native double nativeGpa(String gradesJson);

    public static native String nativeStatsJson(String gradesJson);

    public static native String version();
}