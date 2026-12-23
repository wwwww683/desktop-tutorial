# xju_core —— 新大课表的 C 核心

把 App 里**除界面以外的逻辑**用 C11 重写了一遍：JSON、成绩与绩点换算、周课表重叠分道。
界面仍然是 WebView（HTML/CSS/JS）——原因和替代方案见文末「没有迁移的部分」。

## 目录

```
native/
├── include/xju_core.h    对外接口（唯一的头文件）
├── src/json.c            递归下降 JSON 解析器（对象/数组/字符串/\uXXXX/数字/布尔/null）
├── src/grade.c           百分制→绩点、等级制折算、加权平均、已获学分
├── src/layout.c          重叠课程分道（区间图贪心着色）
├── src/main.c            CLI：selftest / gpa / bench
├── jni/xju_jni.c         JNI 桥（需要 NDK 才能编成 .so，本机未验证）
├── CMakeLists.txt        Android 构建
├── Makefile              主机构建 + 自测
└── test/
    ├── parity.mjs        与 Web 版逐字段对拍
    ├── fuzz.mjs          随机 30 轮对拍
    └── fixtures/         正常样例 + 边界样例（免修/缺分/59/120/字符串分数）
```

## 构建与验证

```bash
export PATH="/d/DevTools/w64devkit/bin:$PATH"   # 本机 gcc 在 w64devkit
cd native
make            # 编译，0 warning（-Wall -Wextra -Wpedantic -Wshadow）
make test       # 75 项断言
make gpa        # 用样例算一份成绩
make bench      # 基准
make check      # 断言 + 两份样例对拍 + 30 轮随机对拍
```

实测（GCC 16.2.0，`-O2`，Windows x64）：

| 项目 | 结果 |
| --- | --- |
| 编译告警 | 0 |
| 断言 | 75 / 75 通过 |
| 与 JS 对拍（正常样例） | 8 个字段 + 逐门绩点全部一致 |
| 与 JS 对拍（边界样例） | 一致（免修/缺分不参与绩点、59 记 0、120 截到 5.0） |
| 随机对拍 | 30 轮全部一致 |
| `xju_course_point` | ≈3 ns/次（200 万次） |
| 5 门课汇总 | ≈15 ns/次（20 万次） |

## 口径（与 `app/js/store.js` 完全一致）

| 规则 | 实现 |
| --- | --- |
| 百分制绩点 | `T =（成绩 - 50）/ 10`，`T < 1` 记 0，上限 5.00，两位小数 |
| 等级制折算 | 优/A 4.0、良/B 3.0、中/C 2.0、合格/D 1.0、不合格/E 0；其余标签**不参与**绩点 |
| 学业绩点 | `Σ(绩点 × 学分) ÷ Σ学分`，只统计有绩点的课程 |
| 加权平均分 | `Σ(分数 × 学分) ÷ Σ学分`，只统计百分制 |
| 已获学分 | 百分制且 ≥60 的学分（等级制不计） |
| 缺分数 | 计入课程数与学分，但不参与绩点与均分 |
| 教务已给绩点 | `point` 字段优先，覆盖本地换算 |

## 两条判定为什么并存（别顺手合并）

`app/js/store.js` 里 `scoreLevel()` 和 `coursePoint()` 对同一个等级字符串的处理并不同：

| 成绩 | `scoreLevel` | `coursePoint` | 结果 |
| --- | --- | --- | --- |
| `D` | `fail`（正则含 `^D$`） | `1.0` | 记一门挂科，但绩点仍按 1.0 进 GPA |
| `E` | `text`（不在挂科名单里） | `0` | 不算挂科，但绩点为 0 且计入 GPA 分母 |

C 版照抄了这个行为（`xju_score_level()` + `xju_point_from_label()` 两个函数、`xju_course.level` 字段）。
**要合并成一套判定，先改 store.js，再跑 `make check` 的 fuzz**——否则 parity 与 fuzz 会立刻报 `failed`/`earned` 差一。

## Android 接入现状（1.9.7 起已真正打进 APK）

- `jni/xju_jni.c` 实现 `cn.edu.xju.schedule.core.NativeCore` 的四个方法：`nativePoint`、`nativeGpa`、`nativeStatsJson`、`version`。
- `scripts/build_apk.py` 的 `build_native_core()` 会用 NDK 的 clang 编两个 ABI，`repack()` 把 `lib/<abi>/libxju_core.so` 写进 APK：
  - `lib/arm64-v8a/libxju_core.so`（ELF64 AArch64）
  - `lib/armeabi-v7a/libxju_core.so`（ELF32 ARM）
- Java 侧 `NativeCore.java` 静态 `System.loadLibrary("xju_core")`（失败只记日志，不崩）；`MainActivity` 的 `Bridge` 暴露 `coreAvailable/coreVersion/coreStats/corePoint`。
- JS 侧 `store.js` 的 `gradeStats()` 先试 `AndroidBridge.coreStats(JSON.stringify({grades:list}))`，成功且 `ok===true` 才用 C 的结果，否则**回落纯 JS**——所以浏览器预览、老包、缺 ABI 的机器都不会坏。
- 两个坑（下次改构建脚本会再遇到）：
  1. NDK 的 `clang.exe` 在 Windows 上不能往大多数目录写输出与临时文件（`Permission denied`），可用目录实测为 `app/`、`dist/`、`work/`、`.toolchain/build/`；构建脚本已把输出放 `.toolchain/build/native/<abi>/`。
  2. clang 需要 `TMPDIR/TMP/TEMP` 指向可写目录，否则每个源文件报 `unable to make temporary file`；脚本里设为 `.toolchain/build/tmp-native`。

### 跑一遍验证

```bash
cd native
make clean && make          # 主机 gcc，应 0 warning
make check                  # selftest 77 通过 + parity×2 + bridge（三次调用）+ fuzz 30 轮
```

`make check` 需要 `node` 在 PATH 里（Node.js 18+）。

## 没有迁移的部分（重要）

界面（HTML/CSS/JS 渲染）没有换成 C。不是偷懒，是三条硬约束：

1. **渲染栈**：现在的界面是 WebView 里的 HTML。用 C 画界面要自己实现一套布局 + 文本排版 + 中文断行 + 手势 + 无障碍，等于重写一个浏览器子集；成熟路线是 Skia/SDL，体积与工期都是另一个量级。
2. **平台胶水**：Activity、通知、权限、文件选择、WebView 之外的系统能力都在 Java/Kotlin 侧，C 只能通过 JNI 调，胶水代码不会消失，只是换了语言。
3. **收益为零**：实测 `DOMContentLoaded` 111ms、切 Tab 3–26ms、DOM 1,471 节点、JS 堆 10MB——没有性能热点需要 C 来救。

所以这次的做法是：**热点之外的纯逻辑全部 C 化并可被 JNI 调用，界面保持 WebView**。如果确实要"整包 C"，可行路径只有两条：改用 Kotlin + Compose（仍是 JVM，但界面是原生控件），或用 C + SDL/Skia 自研渲染（不建议，且不能复用现有 UI）。这两条都需要重新立项，不是一次改动。