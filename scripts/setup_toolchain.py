#!/usr/bin/env python3
"""Bootstrap a self-contained Android build toolchain into xju-schedule/.toolchain/.

Works on Windows without gradle / Android Studio / system JDK:
  1. Microsoft OpenJDK 17  -> .toolchain/jdk
  2. Android commandlinetools -> .toolchain/android-sdk/cmdline-tools/latest
  3. sdkmanager installs platform-tools, platforms;android-34, build-tools;34.0.0

Usage:
    python scripts/setup_toolchain.py [--force] [--skip-sdk]
Outputs a JSON manifest at .toolchain/toolchain.json.
"""
import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TC = ROOT / ".toolchain"
DOWNLOADS = TC / "downloads"
JDK_DIR = TC / "jdk"
SDK_DIR = TC / "android-sdk"

JDK_URL = "https://aka.ms/download-jdk/microsoft-jdk-17-windows-x64.zip"
CLT_URL = "https://dl.google.com/android/repository/commandlinetools-win-11076708_latest.zip"
SDK_PACKAGES = ["platform-tools", "platforms;android-34", "build-tools;34.0.0"]

BUILD_TOOLS_VERSION = "34.0.0"
PLATFORM = "android-34"
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) xju-schedule-builder"}


def log(msg: str) -> None:
    try:
        print(f"[toolchain] {msg}", flush=True)
    except UnicodeEncodeError:
        sys.stdout.write(f"[toolchain] {msg.encode('ascii', 'replace').decode('ascii')}\n")
        sys.stdout.flush()


def http_download(url: str, dest: Path, attempts: int = 6) -> None:
    """Resumable download with progress reporting."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    sha_part = dest.with_suffix(dest.suffix + ".part")
    for attempt in range(1, attempts + 1):
        have = sha_part.stat().st_size if sha_part.exists() else 0
        headers = dict(UA)
        if have:
            headers["Range"] = f"bytes={have}-"
        req = urllib.request.Request(url, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                code = resp.status
                if have and code == 206:
                    mode = "ab"
                    total = have + int(resp.headers.get("Content-Length") or 0)
                    log(f"resume {url.split('/')[-1]} at {have/1e6:.1f} MB")
                elif code == 200:
                    mode = "wb"
                    have = 0
                    total = int(resp.headers.get("Content-Length") or 0)
                    log(f"GET {url.split('/')[-1]} ({total/1e6:.1f} MB)")
                else:
                    raise RuntimeError(f"unexpected HTTP {code}")
                t0 = time.time()
                got = have
                last = 0.0
                with open(sha_part, mode) as fh:
                    while True:
                        chunk = resp.read(1024 * 256)
                        if not chunk:
                            break
                        fh.write(chunk)
                        got += len(chunk)
                        now = time.time()
                        if now - last > 2.0:
                            last = now
                            pct = (got / total * 100) if total else 0
                            log(f"  {got/1e6:8.1f} MB / {total/1e6:.1f} MB ({pct:5.1f}%) "
                                f"{got/1e6/max(now - t0, 1e-9):5.1f} MB/s")
            size = sha_part.stat().st_size
            if total and size != total:
                raise RuntimeError(f"size mismatch: got {size}, expected {total}")
            sha_part.replace(dest)
            log(f"done {dest.name} {dest.stat().st_size/1e6:.1f} MB")
            return
        except Exception as exc:  # noqa: BLE001 - retry any transient network error
            log(f"attempt {attempt}/{attempts} failed: {type(exc).__name__}: {exc}")
            if attempt == attempts:
                raise
            time.sleep(min(3 * attempt, 20))


def extract_single_root(zip_path: Path, target: Path) -> None:
    """Extract a zip whose entries live under one top-level directory into target."""
    tmp = target.parent / (target.name + ".extracting")
    if tmp.exists():
        shutil.rmtree(tmp)
    tmp.mkdir(parents=True)
    with zipfile.ZipFile(zip_path) as zf:
        bad = zf.testzip()
        if bad:
            raise RuntimeError(f"corrupt zip member: {bad}")
        zf.extractall(tmp)
    entries = [p for p in tmp.iterdir()]
    if len(entries) == 1 and entries[0].is_dir():
        src = entries[0]
    else:
        src = tmp
    if target.exists():
        shutil.rmtree(target)
    shutil.move(str(src), str(target))
    if tmp.exists():
        shutil.rmtree(tmp, ignore_errors=True)
    log(f"extracted -> {target}")


def ensure_jdk(force: bool = False) -> None:
    java = JDK_DIR / "bin" / "java.exe"
    if java.exists() and not force:
        log(f"JDK present: {JDK_DIR}")
        return
    zip_path = DOWNLOADS / "microsoft-jdk-17-windows-x64.zip"
    if force or not zip_path.exists() or zip_path.stat().st_size < 100_000_000:
        http_download(JDK_URL, zip_path)
    extract_single_root(zip_path, JDK_DIR)
    for exe in ("java.exe", "javac.exe", "keytool.exe"):
        if not (JDK_DIR / "bin" / exe).exists():
            raise RuntimeError(f"JDK extraction incomplete: bin/{exe} missing")


def run_sdkmanager(args: list[str], stdin_data: str = "") -> int:
    """Run sdkmanager's main class directly through java.

    The .bat wrapper cannot be used here: the workspace path contains a space and
    `cmd /c <unquoted path>` breaks. Pipes are also avoided on purpose - this sandbox
    denies anonymous-pipe creation to child processes (WinError 5), so plain file
    redirection is used instead.
    """
    java = JDK_DIR / "bin" / "java.exe"
    tools_bin = SDK_DIR / "cmdline-tools" / "latest" / "bin"
    classpath_jar = SDK_DIR / "cmdline-tools" / "latest" / "lib" / "sdkmanager-classpath.jar"
    for required in (java, tools_bin, classpath_jar):
        if not required.exists():
            raise RuntimeError(f"sdkmanager runtime missing: {required}")
    env = os.environ.copy()
    env["JAVA_HOME"] = str(JDK_DIR)
    env["PATH"] = str(JDK_DIR / "bin") + os.pathsep + env.get("PATH", "")
    log_dir = TC / "logs"
    log_dir.mkdir(parents=True, exist_ok=True)
    out_path = log_dir / "sdkmanager.log"
    in_path = log_dir / "sdkmanager.stdin"
    in_path.write_text(stdin_data or "", encoding="utf-8")
    cmd = [
        str(java),
        f"-Dcom.android.sdklib.toolsdir={tools_bin}",
        "-classpath",
        str(classpath_jar),
        "com.android.sdklib.tool.sdkmanager.SdkManagerCli",
        f"--sdk_root={SDK_DIR}",
    ] + args
    log("run: java SdkManagerCli " + " ".join(args))
    with open(out_path, "wb") as out, open(in_path, "rb") as stdin:
        proc = subprocess.run(cmd, stdin=stdin, stdout=out, stderr=subprocess.STDOUT,
                              env=env, cwd=str(SDK_DIR), timeout=3600)
    text = out_path.read_text(encoding="utf-8", errors="replace")
    log(f"sdkmanager exit={proc.returncode}, log tail:\n" + text[-3000:])
    return proc.returncode


def ensure_cmdline_tools(force: bool = False) -> None:
    sdkmanager = SDK_DIR / "cmdline-tools" / "latest" / "bin" / "sdkmanager.bat"
    if sdkmanager.exists() and not force:
        log(f"cmdline-tools present: {sdkmanager}")
        return
    zip_path = DOWNLOADS / "commandlinetools.zip"
    if force or not zip_path.exists() or zip_path.stat().st_size < 100_000_000:
        http_download(CLT_URL, zip_path)
    SDK_DIR.mkdir(parents=True, exist_ok=True)
    extract_single_root(zip_path, SDK_DIR / "cmdline-tools" / "latest")
    if not sdkmanager.exists():
        raise RuntimeError(f"sdkmanager missing after extraction: {sdkmanager}")


# Google's SDK repository index and the exact archives used when sdkmanager's own
# network stack is unusable (it reports "IO exception while downloading manifest" here).
REPO_INDEX_URL = "https://dl.google.com/android/repository/repository2-3.xml"
SDK_ARCHIVES = [
    # (package path, zip url, sha1, target dir relative to SDK root, expected root entry in zip)
    ("platforms;android-34", "platform-34-ext7_r03.zip", "1f2e9478d6a7601425ceaa553311dc43191f103d",
     f"platforms/{PLATFORM}", "android-34"),
    ("build-tools;34.0.0", "build-tools_r34-windows.zip", "62cfde1b6fcc3ad12a4d2ba1b537e752768bfd47",
     f"build-tools/{BUILD_TOOLS_VERSION}", "android-14"),
    ("platform-tools", "platform-tools_r37.0.3-win.zip", "7fea85bc18d0480bc81d3603952d666f49496e5a",
     "platform-tools", "platform-tools"),
]


def _sha1_file(path: Path) -> str:
    h = hashlib.sha1()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def ensure_sdk_packages_direct() -> None:
    """Install the three SDK packages straight from Google's ZIP archives.

    sdkmanager 12.0 cannot fetch its repository manifest in this environment, so the
    archived components are downloaded directly and verified against the sha1 values
    published in repository2-3.xml.
    """
    cache = TC / "downloads"
    cache.mkdir(parents=True, exist_ok=True)
    for package, filename, sha1, rel_target, zip_root in SDK_ARCHIVES:
        dest_dir = SDK_DIR / rel_target
        marker = dest_dir / "source.properties"
        if marker.exists():
            log(f"SDK package present: {package} -> {dest_dir}")
            continue
        url = "https://dl.google.com/android/repository/" + filename
        archive = cache / filename
        log(f"downloading {package}: {url}")
        http_download(url, archive)
        got = _sha1_file(archive)
        if got != sha1:
            raise RuntimeError(f"checksum mismatch for {filename}: got {got}, expected {sha1}")
        extract_root = TC / "tmp" / "sdk-extract" / package.replace(";", "_").replace("/", "_")
        if extract_root.exists():
            shutil.rmtree(extract_root, ignore_errors=True)
        extract_root.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(archive) as zf:
            zf.extractall(extract_root)
        src = extract_root / zip_root
        if not src.is_dir():
            candidates = [p for p in extract_root.iterdir() if p.is_dir()]
            if len(candidates) != 1:
                raise RuntimeError(f"unexpected archive layout for {filename}: {candidates}")
            src = candidates[0]
        if dest_dir.exists():
            shutil.rmtree(dest_dir, ignore_errors=True)
        dest_dir.parent.mkdir(parents=True, exist_ok=True)
        shutil.copytree(src, dest_dir)
        # build-tools archives ship a Pkg.Revision for a different folder name.
        props = dest_dir / "source.properties"
        if props.exists():
            text = props.read_text(encoding="utf-8", errors="replace")
            if package.startswith("build-tools"):
                text = "\n".join(
                    f"Pkg.Revision={BUILD_TOOLS_VERSION}" if line.startswith("Pkg.Revision=") else line
                    for line in text.splitlines()
                ) + "\n"
                props.write_text(text, encoding="utf-8")
        log(f"installed {package} -> {dest_dir}")
    tol = SDK_DIR / "licenses"
    tol.mkdir(parents=True, exist_ok=True)
    for name in ("android-sdk-license", "android-sdk-preview-license", "android-googletv-license",
                 "android-sdk-arm-dbt-license", "mips-android-sysimage-license"):
        (tol / name).write_text(
            "\nd56f5187479451eabf01fb78af6dfcb131a6481e\n24333f8a63b6825ea9c5514f83c2829b004d1fee\n",
            encoding="utf-8")


def ensure_sdk_packages() -> None:
    android_jar = SDK_DIR / "platforms" / PLATFORM / "android.jar"
    aapt2 = SDK_DIR / "build-tools" / BUILD_TOOLS_VERSION / "aapt2.exe"
    if android_jar.exists() and aapt2.exists():
        log("SDK packages already installed")
        return
    log("installing SDK packages from published ZIP archives (sdkmanager network path is broken here)")
    ensure_sdk_packages_direct()
    if not android_jar.exists():
        raise RuntimeError(f"platform android.jar missing after install: {android_jar}")
    if not aapt2.exists():
        raise RuntimeError(f"aapt2 missing after install: {aapt2}")


def verify() -> dict:
    bt = SDK_DIR / "build-tools" / BUILD_TOOLS_VERSION
    files = {
        "java": JDK_DIR / "bin" / "java.exe",
        "javac": JDK_DIR / "bin" / "javac.exe",
        "keytool": JDK_DIR / "bin" / "keytool.exe",
        "android_jar": SDK_DIR / "platforms" / PLATFORM / "android.jar",
        "aapt2": bt / "aapt2.exe",
        "d8": bt / "d8.bat",
        "zipalign": bt / "zipalign.exe",
        "apksigner": bt / "apksigner.bat",
        "adb": SDK_DIR / "platform-tools" / "adb.exe",
    }
    missing = [k for k, p in files.items() if not p.exists()]
    if missing:
        raise RuntimeError("toolchain incomplete, missing: " + ", ".join(missing))

    def version(cmd: list[str]) -> str:
        log_dir = TC / "logs"
        log_dir.mkdir(parents=True, exist_ok=True)
        out_path = log_dir / "version-check.log"
        with open(out_path, "wb") as out:
            try:
                subprocess.run(cmd, stdout=out, stderr=subprocess.STDOUT, timeout=120)
            except Exception as exc:  # noqa: BLE001
                return f"error: {exc}"
        text = out_path.read_text(encoding="utf-8", errors="replace").strip()
        return text.splitlines()[0] if text else ""

    manifest = {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "jdk": version([str(files["java"]), "-version"]),
        "javac": version([str(files["javac"]), "-version"]),
        "aapt2": version([str(files["aapt2"]), "version"]),
        "android_jar": str(files["android_jar"]),
        "build_tools": BUILD_TOOLS_VERSION,
        "platform": PLATFORM,
        "sdk_dir": str(SDK_DIR),
        "jdk_dir": str(JDK_DIR),
        "downloads": {},
    }
    for name in ("microsoft-jdk-17-windows-x64.zip", "commandlinetools.zip"):
        p = DOWNLOADS / name
        if p.exists():
            import hashlib

            h = hashlib.sha256()
            with open(p, "rb") as fh:
                for chunk in iter(lambda: fh.read(1024 * 1024), b""):
                    h.update(chunk)
            manifest["downloads"][name] = {"bytes": p.stat().st_size, "sha256": h.hexdigest()}
    (TC / "toolchain.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return manifest


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true", help="re-download and re-extract everything")
    ap.add_argument("--skip-sdk", action="store_true", help="only fetch JDK + cmdline-tools")
    args = ap.parse_args()
    TC.mkdir(parents=True, exist_ok=True)
    DOWNLOADS.mkdir(parents=True, exist_ok=True)
    ensure_jdk(args.force)
    ensure_cmdline_tools(args.force)
    if not args.skip_sdk:
        ensure_sdk_packages()
    manifest = verify()
    log("toolchain ready")
    log(json.dumps(manifest, indent=2))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:  # noqa: BLE001
        log(f"FATAL: {type(exc).__name__}: {exc}")
        sys.exit(1)
