#!/usr/bin/env node
/* 随机对拍：批量生成成绩，逐份跑 parity.mjs。
   node test/fuzz.mjs [轮数]   —— 任一份不一致就退出 1。 */
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const rounds = Number(process.argv[2] || 20);
const tmp = mkdtempSync(join(tmpdir(), 'xju-fuzz-'));
const labels = ['优秀', '良', '中等', '合格', '不合格', '免修', 'A', 'B', 'C', 'D', 'E'];

let seed = 20261208;
function rnd() {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}
function pick(arr) { return arr[Math.floor(rnd() * arr.length)]; }

let failed = 0;
for (let r = 0; r < rounds; r++) {
  const n = 1 + Math.floor(rnd() * 12);
  const grades = [];
  for (let i = 0; i < n; i++) {
    const roll = rnd();
    let score;
    if (roll < 0.45) score = Math.round(rnd() * 1000) / 10;      // 0–100 一位小数
    else if (roll < 0.6) score = String(Math.round(rnd() * 100)); // 字符串数字
    else if (roll < 0.85) score = pick(labels);                   // 等级制
    else if (roll < 0.92) score = null;                           // 缺分数
    else score = Math.round(rnd() * 1300) / 10;                   // 越界 100–130
    const g = { name: `课程${i + 1}`, credit: Math.round(rnd() * 8 * 10) / 10 };
    if (score !== null) g.score = score;
    if (rnd() < 0.15) g.point = Math.round(rnd() * 50) / 10;      // 教务已给绩点
    grades.push(g);
  }
  const file = join(tmp, `case${r}.json`);
  writeFileSync(file, JSON.stringify({ version: '1.0', grades }, null, 2));
  try {
    execFileSync(process.execPath, [join(here, 'parity.mjs'), file], { stdio: 'pipe' });
  } catch (e) {
    failed++;
    console.error(`\n[case ${r}] 不一致：`);
    console.error(e.stdout?.toString() || e.message);
  }
}
rmSync(tmp, { recursive: true, force: true });
console.log(`\n随机对拍 ${rounds} 轮：${failed === 0 ? '全部一致' : `${failed} 轮不一致`}`);
process.exit(failed === 0 ? 0 : 1);