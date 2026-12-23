#!/usr/bin/env python3
"""Build, sign and verify dist/xju-schedule.apk without Gradle / Android Studio.

Pipeline (all tools live inside .toolchain/):
  1. stage assets:  <repo>/app  ->  .toolchain/build/assets/www   (falls back to
     android/assets/www when app/ has no index.html yet)
  2. aapt2 compile  res/            -> build/res.zip (.flat entries)
  3. aapt2 link     res.zip + manifest + assets -> build/base.apk (+ gen/R.java)
  4. javac          java/ + gen/R.java -> build/classes (android.jar on classpath)
  5. d8             build/classes.jar -> build/dex/classes.dex
  6. repack         base.apk + classes.dex -> build/unsigned.apk (resources.arsc stored)
  7. zipalign -f 4  -> build/aligned.apk
  8. apksigner sign -> dist/xju-schedule.apk (+ sha256, badging, verify evidence)

Usage:
    python scripts/build_apk.py [--no-clean] [--skip-verify] [--variant debug|release]

Environment overrides: XJU_APP_DIR, XJU_DIST_DIR, XJU_BUILD_DIR
"""
import argparse
import hashlib
import os
import re
import shutil
import subprocess
import sys
import time
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TC = ROOT / ".toolchain"
JDK = TC / "jdk"
SDK = TC / "android-sdk"
BUILD_TOOLS = SDK / "build-tools" / "34.0.0"
PLATFORM_JAR = SDK / "platforms" / "android-34" / "android.jar"
ANDROID_DIR = ROOT / "android"
APP_DIR = Path(os.environ.get("XJU_APP_DIR", ROOT / "app"))
DIST_DIR = Path(os.environ.get("XJU_DIST_DIR", ROOT / "dist"))
BUILD_DIR = Path(os.environ.get("XJU_BUILD_DIR", TC / "build"))

# C 核心（native/）：有 NDK 就编成 libxju_core.so 一起打进 APK，没有就跳过，
# 网页侧 store.js 会探测到没有桥、自动退回 JS 实现。
NDK_DIR = TC / "android-ndk-r26b"
NDK_LLVM = NDK_DIR / "toolchains" / "llvm" / "prebuilt" / "windows-x86_64"
NDK_CLANG = NDK_LLVM / "bin" / ("clang.exe" if os.name == "nt" else "clang")
NDK_SYSROOT = NDK_LLVM / "sysroot"
NATIVE_DIR = ROOT / "native"
NATIVE_TARGETS = (("arm64-v8a", "aarch64-linux-android23"),
                  ("armeabi-v7a", "armv7a-linux-androideabi23"))
NATIVE_SO_NAME = "libxju_core.so"

PKG = "cn.edu.xju.schedule"
APP_NAME = "新大课表"
VERSION_CODE = 30
VERSION_NAME = "1.9.7"
MIN_SDK = 23
TARGET_SDK = 34
APK_NAME = "xju-schedule.apk"

JAVA = JDK / "bin" / "java.exe"
JAVAC = JDK / "bin" / "javac.exe"
JAR = JDK / "bin" / "jar.exe"
KEYTOOL = JDK / "bin" / "keytool.exe"
AAPT2 = BUILD_TOOLS / "aapt2.exe"
ZIPALIGN = BUILD_TOOLS / "zipalign.exe"
D8_JAR = BUILD_TOOLS / "lib" / "d8.jar"
APKSIGNER_JAR = BUILD_TOOLS / "lib" / "apksigner.jar"

KEYSTORE = DIST_DIR / "debug.keystore"
KS_PASS = "android"
KEY_ALIAS = "xju"


def log(msg: str = "") -> None:
    try:
        print(msg, flush=True)
    except UnicodeEncodeError:
        enc = sys.stdout.encoding or "utf-8"
        print(msg.encode(enc, "replace").decode(enc, "replace"), flush=True)


def die(msg: str) -> "None":
    log(f"ERROR: {msg}")
    raise SystemExit(1)


def run(cmd: list, cwd: Path = ROOT, stdin_data: str = "", timeout: int = 1800,
        desc: str = "") -> str:
    """Run a child process with file-redirected stdio (this sandbox denies pipes)."""
    logs = BUILD_DIR / "logs"
    logs.mkdir(parents=True, exist_ok=True)
    out_path = logs / f"{desc or 'cmd'}.log".replace("/", "_").replace(" ", "_")
    in_path = logs / f"{desc or 'cmd'}.stdin".replace("/", "_").replace(" ", "_")
    in_path.write_text(stdin_data, encoding="utf-8")
    shown = " ".join(str(c) for c in cmd)
    log(f"$ {shown}")
    t0 = time.time()
    with open(out_path, "wb") as out, open(in_path, "rb") as stdin:
        proc = subprocess.run([str(c) for c in cmd], stdin=stdin, stdout=out,
                              stderr=subprocess.STDOUT, cwd=str(cwd), timeout=timeout)
    text = out_path.read_text(encoding="utf-8", errors="replace")
    log(f"  exit={proc.returncode} in {time.time() - t0:.1f}s")
    if proc.returncode != 0:
        tail = "\n".join(text.strip().splitlines()[-40:])
        die(f"command failed ({desc}): {shown}\n{tail}")
    return text


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def check_toolchain() -> None:
    missing = [str(p) for p in (JAVA, JAVAC, JAR, KEYTOOL, AAPT2, ZIPALIGN, D8_JAR,
                                APKSIGNER_JAR, PLATFORM_JAR) if not p.exists()]
    if missing:
        die("toolchain incomplete, run `python scripts/setup_toolchain.py` first.\nMissing:\n  "
            + "\n  ".join(missing))
    for p in (BUILD_DIR, DIST_DIR):
        p.mkdir(parents=True, exist_ok=True)


def stage_assets() -> tuple:
    """Copy the web app (or the built-in placeholder) into the aapt2 -A asset dir."""
    assets = BUILD_DIR / "assets"
    www = assets / "www"
    if www.exists():
        shutil.rmtree(www, ignore_errors=True)
    www.mkdir(parents=True, exist_ok=True)
    source = APP_DIR
    mode = "app/"
    if not (APP_DIR / "index.html").is_file():
        source = ANDROID_DIR / "assets" / "www"
        mode = "android/assets/www (placeholder)"
        log("NOTE: app/index.html not found -> using built-in placeholder page")
    if not (source / "index.html").is_file():
        die(f"no index.html in {source}")
    count = 0
    for item in sorted(source.rglob("*")):
        rel = item.relative_to(source)
        if item.is_dir():
            (www / rel).mkdir(parents=True, exist_ok=True)
            continue
        if item.name.startswith("."):
            continue
        (www / rel).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(item, www / rel)
        count += 1
    total = sum(p.stat().st_size for p in www.rglob("*") if p.is_file())
    log(f"assets: copied {count} files ({total / 1024:.0f} KB) from {mode}")
    return assets, mode, count, total


def aapt2_compile() -> Path:
    res_zip = BUILD_DIR / "res.zip"
    if res_zip.exists():
        res_zip.unlink()
    run([AAPT2, "compile", "--dir", ANDROID_DIR / "res", "-o", res_zip],
        desc="aapt2-compile")
    log(f"aapt2 compile ok ({res_zip.stat().st_size / 1024:.0f} KB of .flat entries)")
    return res_zip


def aapt2_link(res_zip: Path, assets: Path) -> Path:
    base_apk = BUILD_DIR / "base.apk"
    gen = BUILD_DIR / "gen"
    for p in (base_apk, gen):
        if p.is_dir():
            shutil.rmtree(p, ignore_errors=True)
        elif p.exists():
            p.unlink()
    gen.mkdir(parents=True, exist_ok=True)
    # aapt2 does not override explicit version attributes already present in the
    # source manifest. Stage a generated copy so constants and shipped APK agree.
    manifest_text = (ANDROID_DIR / "AndroidManifest.xml").read_text(encoding="utf-8")
    manifest_text, code_count = re.subn(r'android:versionCode="[^"]*"',
                                        f'android:versionCode="{VERSION_CODE}"', manifest_text, count=1)
    manifest_text, name_count = re.subn(r'android:versionName="[^"]*"',
                                        f'android:versionName="{VERSION_NAME}"', manifest_text, count=1)
    if code_count != 1 or name_count != 1:
        die("AndroidManifest.xml must contain exactly one versionCode and versionName")
    manifest = BUILD_DIR / "AndroidManifest.xml"
    manifest.write_text(manifest_text, encoding="utf-8")
    run([AAPT2, "link",
         "-o", base_apk,
         "-I", PLATFORM_JAR,
         "--manifest", manifest,
         "-A", assets,
         "--java", gen,
         "--min-sdk-version", str(MIN_SDK),
         "--target-sdk-version", str(TARGET_SDK),
         "--version-code", str(VERSION_CODE),
         "--version-name", VERSION_NAME,
         "--no-version-vectors",
         res_zip], desc="aapt2-link")
    log(f"aapt2 link ok ({base_apk.stat().st_size / 1024:.0f} KB base.apk)")
    return base_apk


def compile_java(gen: Path) -> Path:
    classes = BUILD_DIR / "classes"
    if classes.exists():
        shutil.rmtree(classes, ignore_errors=True)
    classes.mkdir(parents=True, exist_ok=True)
    sources = sorted(str(p) for p in (ANDROID_DIR / "java").rglob("*.java"))
    sources += sorted(str(p) for p in gen.rglob("*.java"))
    if not sources:
        die("no java sources found")
    log(f"javac: {len(sources)} source files")
    # NB: JDK 17 forbids -bootclasspath together with -target 11 ("option --boot-class-path
    # not allowed with target 11"), so android.jar is only on the class path; d8 desugars
    # whatever bytecode that produces against --lib android.jar.
    run([JAVAC, "-encoding", "UTF-8", "-source", "11", "-target", "11",
         "-classpath", PLATFORM_JAR,
         "-Xlint:-options", "-nowarn", "-d", classes] + sources, desc="javac")
    class_files = list(classes.rglob("*.class"))
    if not class_files:
        die("javac produced no class files")
    class_jar = BUILD_DIR / "classes.jar"
    if class_jar.exists():
        class_jar.unlink()
    run([JAR, "cf", class_jar, "-C", classes, "."], desc="jar")
    log(f"javac ok: {len(class_files)} classes -> {class_jar.name}"
        f" ({class_jar.stat().st_size / 1024:.0f} KB)")
    return class_jar


def dex(class_jar: Path) -> Path:
    dex_dir = BUILD_DIR / "dex"
    if dex_dir.exists():
        shutil.rmtree(dex_dir, ignore_errors=True)
    dex_dir.mkdir(parents=True, exist_ok=True)
    run([JAVA, "-Xmx1024m", "-cp", D8_JAR, "com.android.tools.r8.D8",
         "--release", "--min-api", str(MIN_SDK), "--lib", PLATFORM_JAR,
         "--output", dex_dir, class_jar], desc="d8")
    out = dex_dir / "classes.dex"
    if not out.exists():
        die("d8 did not produce classes.dex")
    log(f"d8 ok: classes.dex {out.stat().st_size / 1024:.0f} KB")
    return out


def build_native_core() -> "list[Path]":
    """Compile native/ into lib/<abi>/libxju_core.so with the NDK, if present."""
    built: "list[Path]" = []
    if not NATIVE_DIR.is_dir():
        log("native core: native/ not found, skipping")
        return built
    if not NDK_CLANG.exists():
        log("native core: NDK clang not found, skipping (the web layer falls back to JS)")
        return built
    # clang 的临时文件必须落在可写目录里，否则会报 "unable to make temporary file"
    tmp = BUILD_DIR / "tmp-native"
    tmp.mkdir(parents=True, exist_ok=True)
    old_env = {k: os.environ.get(k) for k in ("TMPDIR", "TMP", "TEMP")}
    for k in old_env:
        os.environ[k] = str(tmp)
    try:
        for abi, triple in NATIVE_TARGETS:
            out = BUILD_DIR / "lib" / abi / NATIVE_SO_NAME
            out.parent.mkdir(parents=True, exist_ok=True)
            if out.exists():
                out.unlink()
            run([NDK_CLANG, f"--target={triple}", f"--sysroot={NDK_SYSROOT}",
                 "-shared", "-fPIC", "-O2", "-std=c11", "-Wall", "-Wextra",
                 "-I", str(NATIVE_DIR / "include"), "-o", str(out),
                 str(NATIVE_DIR / "src" / "json.c"),
                 str(NATIVE_DIR / "src" / "grade.c"),
                 str(NATIVE_DIR / "src" / "layout.c"),
                 str(NATIVE_DIR / "jni" / "xju_jni.c"),
                 "-llog"], cwd=NATIVE_DIR, desc=f"clang-native-{abi}")
            log(f"native core ok: {abi}/{NATIVE_SO_NAME} {out.stat().st_size / 1024:.0f} KB")
            built.append(out)
    finally:
        for k, v in old_env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
    return built


def repack(base_apk: Path, dex_file: Path, native_libs: "list[Path] | None" = None) -> Path:
    """Insert classes.dex into the aapt2 output, keeping resources.arsc uncompressed."""
    unsigned = BUILD_DIR / "unsigned.apk"
    if unsigned.exists():
        unsigned.unlink()
    with zipfile.ZipFile(base_apk) as src, zipfile.ZipFile(unsigned, "w") as dst:
        # classes.dex first so it is easy to find for the ART dex reader
        dst.write(dex_file, "classes.dex", compress_type=zipfile.ZIP_DEFLATED)
        for so in native_libs or []:
            if so.exists():
                dst.write(so, f"lib/{so.parent.name}/{so.name}",
                          compress_type=zipfile.ZIP_DEFLATED)
        for info in src.infolist():
            if info.filename == "classes.dex":
                continue
            data = src.read(info.filename)
            compress = zipfile.ZIP_STORED if info.filename == "resources.arsc" \
                else zipfile.ZIP_DEFLATED
            zi = zipfile.ZipInfo(info.filename, date_time=info.date_time)
            zi.compress_type = compress
            zi.external_attr = info.external_attr
            zi.internal_attr = info.internal_attr
            zi.create_system = info.create_system
            dst.writestr(zi, data)
    log(f"repack ok: unsigned.apk {unsigned.stat().st_size / 1024:.0f} KB")
    return unsigned


def zipalign(unsigned: Path) -> Path:
    aligned = BUILD_DIR / "aligned.apk"
    if aligned.exists():
        aligned.unlink()
    run([ZIPALIGN, "-f", "-p", "4", unsigned, aligned], desc="zipalign")
    log(f"zipalign ok: aligned.apk {aligned.stat().st_size / 1024:.0f} KB")
    return aligned


def ensure_keystore() -> None:
    if KEYSTORE.exists():
        return
    log("generating debug keystore")
    run([KEYTOOL, "-genkeypair", "-keystore", KEYSTORE, "-storetype", "PKCS12",
         "-alias", KEY_ALIAS, "-keyalg", "RSA", "-keysize", "2048",
         "-validity", "10000", "-storepass", KS_PASS, "-keypass", KS_PASS,
         "-dname", "CN=XJU Schedule, OU=Student Project, O=Xinjiang University, L=Urumqi, C=CN"],
        desc="keytool")


def sign(aligned: Path) -> Path:
    ensure_keystore()
    apk = DIST_DIR / APK_NAME
    if apk.exists():
        apk.unlink()
    run([JAVA, "-jar", APKSIGNER_JAR, "sign",
         "--ks", KEYSTORE, "--ks-pass", f"pass:{KS_PASS}",
         "--key-pass", f"pass:{KS_PASS}", "--ks-key-alias", KEY_ALIAS,
         "--min-sdk-version", str(MIN_SDK),
         "--v4-signing-enabled", "false",
         "--out", apk, aligned], desc="apksigner-sign")
    log(f"signed: {apk}")
    return apk


def verify(apk: Path) -> dict:
    evidence = {}
    certs = run([JAVA, "-jar", APKSIGNER_JAR, "verify", "--print-certs", apk],
                desc="apksigner-verify-certs")
    evidence["certs"] = certs
    (DIST_DIR / "apksigner-verify.txt").write_text(certs, encoding="utf-8")
    verbose = run([JAVA, "-jar", APKSIGNER_JAR, "verify", "--verbose", apk],
                  desc="apksigner-verify-verbose")
    (DIST_DIR / "apksigner-verify-verbose.txt").write_text(verbose, encoding="utf-8")
    badging = run([AAPT2, "dump", "badging", apk], desc="aapt2-badging")
    (DIST_DIR / "aapt2-badging.txt").write_text(badging, encoding="utf-8")
    evidence["badging"] = badging
    if "Verifies" not in verbose:
        die("apksigner verify reported a problem:\n" + verbose[-2000:])
    return evidence


def summarise_badging(badging: str) -> dict:
    out = {}
    for line in badging.splitlines():
        if line.startswith("package:"):
            for part in line.split():
                if part.startswith("name="):
                    out["package"] = part.split("=", 1)[1].strip("'")
                elif part.startswith("versionCode="):
                    out["versionCode"] = part.split("=", 1)[1].strip("'")
                elif part.startswith("versionName="):
                    out["versionName"] = part.split("=", 1)[1].strip("'")
        elif line.startswith("sdkVersion:"):
            out["minSdk"] = line.split(":", 1)[1].strip().strip("'")
        elif line.startswith("targetSdkVersion:"):
            out["targetSdk"] = line.split(":", 1)[1].strip().strip("'")
        elif line.startswith("application-label:"):
            out["label"] = line.split(":", 1)[1].strip().strip("'")
        elif line.startswith("launchable-activity:"):
            out["launchable"] = line.split(":", 1)[1].strip()
    return out


def main() -> int:
    ap = argparse.ArgumentParser(description="Build the xju-schedule APK without Gradle")
    ap.add_argument("--no-clean", action="store_true", help="keep previous build/intermediate files")
    ap.add_argument("--skip-verify", action="store_true", help="skip apksigner verify evidence")
    ap.add_argument("--variant", default="debug", choices=["debug", "release"],
                    help="debug (default) uses the bundled debug keystore")
    args = ap.parse_args()

    t0 = time.time()
    check_toolchain()
    if not args.no_clean:
        for name in ("classes", "dex", "gen", "assets", "logs", "lib"):
            p = BUILD_DIR / name
            if p.is_dir():
                shutil.rmtree(p, ignore_errors=True)
        for name in ("base.apk", "res.zip", "classes.jar", "unsigned.apk", "aligned.apk"):
            p = BUILD_DIR / name
            if p.exists():
                p.unlink()

    log("=" * 68)
    log(f"building {PKG} {VERSION_NAME} ({VERSION_CODE}), minSdk {MIN_SDK}, targetSdk {TARGET_SDK}")
    log("=" * 68)
    assets, mode, count, total = stage_assets()
    res_zip = aapt2_compile()
    base_apk = aapt2_link(res_zip, assets)
    class_jar = compile_java(BUILD_DIR / "gen")
    dex_file = dex(class_jar)
    native_libs = build_native_core()
    unsigned = repack(base_apk, dex_file, native_libs)
    aligned = zipalign(unsigned)
    apk = sign(aligned)

    evidence = {}
    summary = {}
    if not args.skip_verify:
        log("verifying signature and manifest")
        evidence = verify(apk)
        summary = summarise_badging(evidence["badging"])
        expected = {"package": PKG, "versionCode": str(VERSION_CODE), "versionName": VERSION_NAME,
                    "minSdk": str(MIN_SDK), "targetSdk": str(TARGET_SDK)}
        mismatches = [f"{key}: expected {value!r}, got {summary.get(key)!r}"
                      for key, value in expected.items() if summary.get(key) != value]
        if mismatches:
            die("APK manifest mismatch:\n" + "\n".join(mismatches))
        log("--- apksigner verify --print-certs ---")
        log(evidence["certs"].strip())
        log("--- aapt2 dump badging (summary) ---")
        for k in ("package", "versionCode", "versionName", "minSdk", "targetSdk", "label",
                  "launchable"):
            if k in summary:
                log(f"  {k:12s} {summary[k]}")

    digest = sha256_file(apk)
    size = apk.stat().st_size
    (DIST_DIR / (APK_NAME + ".sha256")).write_text(f"{digest}  {APK_NAME}\n", encoding="utf-8")
    manifest = {
        "apk": str(apk),
        "size_bytes": size,
        "size_mb": round(size / 1024 / 1024, 2),
        "sha256": digest,
        "package": summary.get("package", PKG),
        "version_code": VERSION_CODE,
        "version_name": VERSION_NAME,
        "min_sdk": MIN_SDK,
        "target_sdk": TARGET_SDK,
        "app_name": APP_NAME,
        "assets_source": str(APP_DIR if mode == "app/" else ANDROID_DIR / "assets" / "www"),
        "assets_mode": mode.strip(),
        "asset_files": count,
        "asset_bytes": total,
        "keystore": str(KEYSTORE),
        "key_alias": KEY_ALIAS,
        "built_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        "build_seconds": round(time.time() - t0, 1),
        "toolchain": {"jdk": "Microsoft OpenJDK 17.0.21.1", "build_tools": "34.0.0",
                      "platform": "android-34", "cmdline_tools": "12.0"},
    }
    import json
    (DIST_DIR / "build-report.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2),
                                                encoding="utf-8")
    log("=" * 68)
    log(f"APK      {apk}")
    log(f"size     {size} bytes ({manifest['size_mb']} MB)")
    log(f"sha256   {digest}")
    log(f"elapsed  {manifest['build_seconds']}s")
    log("=" * 68)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
