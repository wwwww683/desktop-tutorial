# 主机（Windows/MinGW 或 Linux/macOS）上编译与自测。
# Android 的构建请看 CMakeLists.txt（需要 NDK，本机未安装）。

CC      ?= gcc
CFLAGS  ?= -O2 -std=c11 -Wall -Wextra -Wpedantic -Wshadow -Iinclude
LDFLAGS ?=
SRC     := src/json.c src/grade.c src/layout.c src/main.c
BIN     := build/xju_core

all: $(BIN)

$(BIN): $(SRC) | build
	$(CC) $(CFLAGS) -o $@ $(SRC) $(LDFLAGS) -lm

build:
	mkdir -p build

test: $(BIN)
	./$(BIN) selftest

gpa: $(BIN)
	./$(BIN) gpa test/fixtures/grades.json

bench: $(BIN)
	./$(BIN) bench 2000000

check: $(BIN)
	./$(BIN) selftest
	node test/parity.mjs
	node test/parity.mjs test/fixtures/edge.json
	node test/bridge.mjs
	node test/fuzz.mjs 30

clean:
	rm -rf build

.PHONY: all test gpa bench check clean