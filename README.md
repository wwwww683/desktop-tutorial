# 新大课表 · 新疆大学

<p align="center">
  <b>一个为新疆大学同学做的离线优先课表 App</b><br>
  课表、成绩与绩点、日程、考试、倒计时、日记、待办，以及跑在本机的 AI 助手
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-9B1B1E"></a>
  <img alt="Platform: Android 6.0+" src="https://img.shields.io/badge/platform-Android%206.0%2B-3E6B57">
  <img alt="Version: 1.9.7" src="https://img.shields.io/badge/version-1.9.7-C6A15B">
  <img alt="No trackers" src="https://img.shields.io/badge/trackers-0-3E6B57">
</p>

> 非新疆大学官方项目，与学校及各学院无关。成绩、绩点等计算结果仅作个人参考，请以教务系统和学院通知为准。

---

## 免费下载

- **Android 安装包**：[`dist/xju-schedule.apk`](dist/xju-schedule.apk)（v1.9.7，3.7 MB，Android 6.0 及以上）
- **校验值**：`6d90eb4a04450680a8cf08104610452f7c40fe92880e2e0ea43e4c5f87c41eeb`
- 也可以把 [`app/`](app/) 部署到任意 HTTPS 静态站点，用手机浏览器打开后「添加到主屏幕」当作 PWA 使用；本地预览只需启动一个静态服务器。

> APK 使用调试签名，未上架应用商店，部分手机需要手动允许安装未知来源应用。安装前请核对上方 SHA-256。

## 界面

| 今日课表 | 周课表 · 深色 | 功能宫格 |
| :---: | :---: | :---: |
| ![今日课表](docs/screenshots/schedule-day-light.png) | ![深色周课表](docs/screenshots/schedule-week-dark.png) | ![功能宫格](docs/screenshots/features-light.png) |
| **成绩与绩点** | **端侧 AI 助手** | **重要日子** |
| ![成绩与绩点](docs/screenshots/grades-light.png) | ![AI 助手](docs/screenshots/assistant-light.png) | ![重要日子](docs/screenshots/days-light.png) |

> 截图使用内置示例数据；界面采用暖纸、新大红、雪线与深色玻璃的主题语言，支持浅色 / 深色自动跟随系统。

## 功能

### 课表与学习

- **每日列表 / 周课表**：默认按天展示当前或下一节课、上课时间与教室，也可切换 7 天网格；支持切换周次、一键回到本周，当前课程高亮。
- **教务导入**：在 APK 内置的教务 WebView 中自行登录学校教务系统，进入课表 / 考试页后点「抓取本页」即可导入；网页版支持导入另存的 HTML、粘贴文本或示例数据。
- **考试成绩与绩点**：从教务成绩页抓取或粘贴成绩后，自动识别课程、学分、成绩与绩点，统计已修学分、加权平均分和平均绩点；保留优秀 / 合格这类等级制原文，并内置按新疆大学《学籍管理规定》第二十六条换算的绩点计算器。
- **上课提醒**：课前 5 / 10 / 15 / 30 分钟推送通知（课程名、第几节、教室），重启手机后自动恢复；Android 13+ 首次使用会申请通知权限。
- **课表导出**：生成宽 1120px 的周课表 PNG，Android 上直接保存到相册；课程与考试还可导出为 `.ics` 交给系统日历。
- **课程资料**：在备注之外可记录教材，编辑、详情和重载后都会保留。

### 校园生活

- **考试安排**：最近一场考试倒计时、日期、时间、地点、座位号，7 天内红点提醒。
- **个人日程**：在课表之外添加自习、社团、四六级训练等，按星期与周次重复，和当天课程合并为一条时间线；时间重叠时标红「冲突」，新建或修改时先弹提醒（首尾相接不算冲突）。
- **待办事项**：按真实日期增删改、勾选完成，与当天课程同屏；和课程重叠时标红冲突。独立存储，不混入个人日程。
- **重要日子倒数**：四六级、法定节假日与新疆地方节假日，按年分组并附来源与核对日期；未公布的日期不按历法猜测，可由用户自己补录。
- **日记本**：按真实日期记录，一天可写多篇；五档心情、搜索、按月归档、连续记录天数；每篇最多 6 张照片（长边自动压到 1024），数据只存在本机。
- **常用链接**：新大官网、教务系统、WebVPN、图书馆、办事大厅集中管理，可增删改；只允许 `http(s)`，且必须主动点击才打开。

### 端侧 AI 助手

- **规则优先，模型兜底**：没下载模型也能用，课表 / 考试 / 倒计时 / CET 等问题由确定性规则回答，并标注「规则回答」；模型只负责规则没覆盖到的问法，事实仍来自本地计算。
- **完全本地推理**：运行时为 `@wllama/wllama 4.0.0`（MIT，WebAssembly），界面与推理不调用云端 API。模型不随 APK 分发，可在应用内按需下载（Qwen3 0.6B / SmolLM2 360M / Gemma 3 270M 可选），下载时校验字节数、GGUF 魔数与完整 SHA-256，再存入 IndexedDB。
- **多轮对话**：用户 / 助手气泡、快捷问题、课程与考试数据卡；会话最多保存 60 条，可随时在设置中查看或删除。

### 数据与隐私

- **本地优先**：没有账号体系、统计、广告或推送 SDK；不读取登录页密码框、不记录学号、不上传课表 / 成绩 / 日记 / 照片 / Todo。只有主动下载模型、登录教务或点击来源链接时才联网。
- **加密备份**：主课表支持设置密码导出 AES-GCM 256 加密备份（PBKDF2-SHA256，210,000 次迭代，随机 salt / IV）；密码错误、密文被篡改或结构异常时拒绝导入。
- **教务登录信息不经手**：账号、密码、验证码只提交给学校教务系统；应用只解析已加载页面的 HTML。教务 WebView 仅允许 `xju.edu.cn` 及其子域；遇到证书异常会显示主机与 SHA-256 指纹，只允许本次会话、同主机同指纹放行。
- **本地存储不是保险箱**：课表、日记、Todo 等默认保存在 `localStorage` / 本地数据库，卸载应用或清除数据会删除；敏感内容请使用加密备份，并给手机设置锁屏。

## 从教务系统导入课表

新疆大学教务系统基于青果（KINGOSOFT）平台，入口为 `https://jwxt.xju.edu.cn/xjdxjw/`。系统没有开放 JSON API，因此本项目采用「登录后抓取当前页面 HTML」的方式，不接触账号密码。

1. 打开 **功能 → 教务导入 → 打开教务系统**。校外流量环境先点顶部「校外入口」，用学校账号登录 WebVPN，再从资源列表进入教务系统。
2. 在教务系统页面自行登录，依次进入 **教学安排 → 学生个人课表**，等表格显示完整。
3. 回到抓取栏点「抓取本页」，预览确认后导入即可。
4. 考试安排：进入 **课程考试 → 考试安排表**，选择学年学期与考试轮次并点「检索」，再抓取本页。
5. 如果页面嵌在同源 iframe 中会一并读取；跨域 iframe 受浏览器限制无法读取。找不到菜单时可使用应用内的「页面入口」辅助定位。

**不用 APK 也可以**：在电脑上登录教务系统，把课表页另存为「网页，仅 HTML」，传到手机后在导入弹层中选择该文件；也可以复制课表文本直接粘贴。

```text
高等数学（A）1 | 张老师 | A201 | 周一 | 1-2节 | 1-16周
大学英语（一） | 李老师 | B305 | 周三 | 3-4节 | 1-16周
```

解析器同时兼容青果 V17 二维表单元格与旧版列表页格式；具体规格见 [`app/js/parser.js`](app/js/parser.js)。

## 技术栈

这不是纯 Java 应用，而是一个「原生壳 + Web 前端 + C 核心」的混合 Android 应用：

| 层 | 技术 | 说明 |
| --- | --- | --- |
| Android 壳 | **Java**（9 个文件，约 1.7k 行） | `MainActivity`、`JwxtActivity`、`WebViewSetup`、提醒广播、图片保存、`NativeCore` 等 |
| 界面与业务 | **HTML / CSS / 原生 JavaScript**（无框架、无构建步骤） | 课表、成绩、AI 助手、日记、Todo 等全部在 `app/`；通过 `@JavascriptInterface` 与壳通信 |
| 核心算法 | **C**（JNI，`libxju_core.so`，arm64-v8a / armeabi-v7a） | 绩点、加权、成绩统计、课表分道等；系统加载失败时自动回退到等价的 JavaScript 实现 |
| 端侧 AI | `@wllama/wllama` + GGUF 模型 | WebAssembly 运行时随包携带；模型按需下载、校验并存入 IndexedDB |
| 构建 | Python 脚本 + Android build-tools | 不依赖 Gradle：`aapt2` → `javac` → `d8` → 重打包 → `zipalign` → `apksigner` |

## 项目结构

```text
xju-schedule/
├─ app/                      # PWA：可直接部署到静态站点
│  ├─ index.html
│  ├─ manifest.webmanifest / sw.js
│  ├─ css/app.css            # 主题令牌、布局、组件与动效
│  ├─ js/app.js              # 页面与交互
│  ├─ js/store.js            # 数据模型、周次与成绩 / 绩点计算
│  ├─ js/parser.js           # 教务 HTML / JSON / 文本解析
│  ├─ js/assistant.js        # 规则回答、会话与模型管理
│  ├─ js/todo.js             # Todo、课程冲突、ICS 纯函数
│  ├─ js/security.js         # URL 白名单、AES-GCM 备份、安全自检
│  ├─ vendor/wllama/         # wllama ESM、WASM 与 MIT 许可证（不含模型）
│  └─ icons/                 # 应用图标
├─ android/                  # Java 源码、AndroidManifest、资源与布局
├─ native/                   # C 核心、JNI、宿主机测试与一致性对拍
├─ scripts/
│  ├─ setup_toolchain.py     # 下载 JDK 17、Android SDK / build-tools
│  ├─ build_apk.py           # 打包、签名并校验 APK（首次运行会生成本地调试密钥）
│  └─ gen_icons.py
├─ tests/                    # Node 单元测试（无第三方依赖）
├─ docs/screenshots/         # README 使用的界面截图
├─ dist/xju-schedule.apk     # 已签名安装包 + .sha256
├─ LICENSE                   # MIT
└─ README.md
```

## 本地开发

### 直接看网页版

`app/` 是纯静态前端，不需要 npm install：

```bash
cd xju-schedule
python -m http.server 8000
# 浏览器打开 http://127.0.0.1:8000/app/
```

调试参数：`?demo=1` 载入示例数据；`?view=schedule|features|grades|import|settings|...` 指定初始页面；`?theme=dark|light` 强制主题；`?week=11` 指定周次。首次打开也可以点「先看看示例」。

> 端侧 AI 需要浏览器支持 WebAssembly；普通 PWA 在 HTTPS 或 localhost 下可用，没有跨源隔离时会自动使用单线程。

### 运行单元测试

需要 Node.js 18+，不需要安装任何依赖：

```bash
node tests/run-parser-tests.js      # 解析器与数据层
node tests/run-plan-tests.js        # 个人日程与冲突检测
node tests/run-diary-tests.js       # 日记数据层
node tests/run-countdown-tests.js   # 倒数日
node tests/run-assistant-tests.js   # 助手意图与规则回答
node tests/run-features-tests.js    # Todo、教材、ICS
node tests/run-security-tests.js    # URL 白名单、加密备份、模型摘要
```

C 核心可在宿主机用 `make` 自测（见 [`native/README.md`](native/README.md)）：

```bash
cd native
make && make check
```

## 构建 Android APK

构建脚本面向 **Windows + Python 3.10+**，全程下载到仓库内的 `.toolchain/`，不会修改系统环境：

```powershell
python scripts/setup_toolchain.py     # 首次：下载 Microsoft OpenJDK 17、Android cmdline-tools、android-34、build-tools 34.0.0
python scripts/build_apk.py           # 约 5–10 秒：打包 app/、编译 Java、d8、签名并校验
```

- 产物为 `dist/xju-schedule.apk`；环境变量 `XJU_DIST_DIR` / `XJU_BUILD_DIR` / `XJU_APP_DIR` 可改写输出目录。
- 仓库不包含任何签名密钥。首次构建时脚本会调用 `keytool` 在 `dist/debug.keystore` 自动生成本地调试密钥（口令为公开的调试口令 `android`，**请勿用于正式发布**），并在 `.gitignore` 中被忽略。
- C 核心需要 Android NDK r26b 解压在 `.toolchain/android-ndk-r26b/`；没有 NDK 时脚本会跳过 `.so` 编译，APK 仍可运行（核心计算回退到 JS）。
- 本项目不使用 Gradle 工程；想用 Android Studio 打开需要自行添加 Gradle 配置。构建脚本中的版本号（`VERSION_CODE` / `VERSION_NAME`）位于 `scripts/build_apk.py` 顶部。

## 已知限制

- **调试签名**：APK 使用本地调试密钥签名，未上架应用商店；不同密钥签名的包不能直接互相覆盖，请保留自己的数据备份。
- **教务页面结构**：解析规则按青果 V17 的通用表格结构编写，如果学校页面改版可能需要补充规则；跨域 iframe 无法读取。考试表需先选择学期并检索。
- **证书与网络**：教务系统使用 WoTrus 证书，部分安卓系统默认不信任；证书错误页会显示指纹，仅在用户确认后放行本次会话。校外无法直连时请使用 WebVPN 或导入另存 HTML。
- **端侧 AI**：模型较大，下载与加载取决于网络、WebView / WASM 和可用内存；Android 上未对所有机型做流式与内存基准。模型只做意图识别与受限表达，不会改写日期、课程、地点等事实；输出异常时回退规则回答。
- **日期数据**：内置节假日、校历等是静态快照，不会后台联网更新；未公布的寒假起止日不猜测，需按学校正式通知手动补录。
- **成绩与绩点**：计算规则可能随学校规定调整，请以教务系统显示和学院通知为准。
- **安全边界**：暂未启用严格 CSP；以 URL 白名单、输出转义、WebView 隔离和输入大小上限作为防线。C 核心与 JS 实现用对拍测试保持一致，但未在所有 Android 机型上验证 JNI 加载。

## 贡献

欢迎提 Issue 或 Pull Request：

1. Fork 本仓库并从 `main` 创建分支；
2. 改动前先运行上面的单元测试，改动解析器 / 绩点 / 数据模型时请同步补充测试；
3. 涉及界面的改动请附浅色与深色模式截图，并确认没有破坏 320 / 375 / 414 / 768px 下的布局；
4. 提交时请不要带上自己或他人的真实课表、成绩、学号、教务截图、模型文件与签名密钥。

## 隐私与免责声明

- 本项目与新疆大学官方无关，不代表学校立场；校名仅用于说明适用的学校场景。
- 应用不收集、不上传任何个人数据；所有数据保存在你的设备上，卸载即删除。
- 成绩、绩点、考试、节假日等信息仅供参考，最终以学校教务系统、学生手册和正式通知为准。

## 许可证

本项目代码以 [MIT License](LICENSE) 开源，Copyright © 2026 wwwww683。

第三方组件：[`@wllama/wllama`](app/vendor/wllama/LICENSE) 采用 MIT 许可证；其内嵌的 `llama.cpp` 及其他上游组件遵循各自许可证。模型文件由各自发布者提供，不包含在本仓库中，下载使用时请遵守对应的模型许可。
