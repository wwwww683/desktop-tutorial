# app/ 资源被构建时拷入这里

`android/assets/www/index.html` 是**占位自检页**，只在仓库根目录的 `app/index.html`
还不存在时才会被打进 APK。

正常构建流程（`scripts/build_apk.py` 的 `stage_assets()`）：

1. 把 `../../app/` 整个目录（跳过以 `.` 开头的文件/目录）复制到
   `.toolchain/build/assets/www/`；
2. `aapt2 link -A .toolchain/build/assets` 把它打进 APK 的 `assets/www/...`；
3. `MainActivity` 固定加载 `file:///android_asset/www/index.html`。

因此：

- **不要**把 `app/` 的内容手工拷到这里，改了 `app/` 只需重跑
  `bash scripts/build-apk.sh`，构建产物始终跟着 `app/` 走；
- 这里的占位页只用于「`app/` 还没写」的早期链路验证（会显示 AndroidBridge 是否注入、
  `getVersion()`、`hasCapture()`，并提供打开教务系统/抓取本页的自检按钮）；
- 需要一份固定不随 `app/` 变化的内置页时，可以放到 `android/assets/www-extra/`
  并在构建脚本里额外合并（当前没有这个需求，所以没做）。
