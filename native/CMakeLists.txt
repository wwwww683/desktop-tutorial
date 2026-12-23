# Android 侧构建（需要 NDK：本机未安装，所以 .so 尚未产出）
#
#   cmake -DCMAKE_TOOLCHAIN_FILE=$NDK/build/cmake/android.toolchain.cmake \
#         -DANDROID_ABI=arm64-v8a -DANDROID_PLATFORM=android-23 -B build-android
#   cmake --build build-android
#
# 产出的 libxju_core.so 需要被 scripts/build_apk.py 一起打进 APK 的 lib/arm64-v8a/。

cmake_minimum_required(VERSION 3.22)
project(xju_core C)

set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)

add_library(xju_core SHARED
  src/json.c
  src/grade.c
  src/layout.c
  jni/xju_jni.c
)

target_include_directories(xju_core PRIVATE include)
target_compile_options(xju_core PRIVATE -O2 -Wall -Wextra)
target_link_libraries(xju_core log m)