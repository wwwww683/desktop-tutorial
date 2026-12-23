#!/usr/bin/env node
/* 一致性对拍：直接加载真正的 app/js/store.js（不是重写一份公式），
   用 XJU.gradeStats / XJU.coursePoint 的结果与 C 的实现逐字段比。
   node test/parity.mjs [fixture]   —— 退出码 0 表示完全一致。 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const storePath = join(root, '..', 'app', 'js', 'store.js');
const fixture = process.argv[2] || join(here, 'fixtures', 'grades.json');
const bin = join(root, 'build', process.platform === 'win32' ? 'xju_core.exe' : 'xju_core');

/* ---- 在沙箱里跑 store.js，拿到真正的 XJU ---- */
const sandbox = { window: {}, console };
sandbox.window.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
sandbox.localStorage = sandbox.window.localStorage;
vm.createContext(sandbox);
vm.runInContext(readFileSync(storePath, 'utf8'), sandbox, { filename: 'store.js' });
const XJU = sandbox.window.XJU && sandbox.window.XJU.Store ? sandbox.window.XJU.Store : null;
if (!XJU || typeof XJU.gradeStats !== 'function') {
  console.error('无法从 store.js 拿到 XJU.gradeStats');
  process.exit(2);
}

const data = JSON.parse(readFileSync(fixture, 'utf8'));
const grades = Array.isArray(data.grades) ? data.grades : [];
const s = XJU.gradeStats(grades);
const want = {
  count: s.count,
  numeric: s.numeric,
  failed: s.failed,
  textOnly: s.textOnly,
  credits: s.credits,
  earned: s.earned,
  weighted: s.weighted,
  gpa: s.gpa,
  pointSum: s.pointSum,
  points: grades.map((g) => (typeof g.point === 'number' ? g.point : XJU.coursePoint(g.score)))
};

const raw = execFileSync(bin, ['gpa', fixture, '--json'], { encoding: 'utf8' });
const got = JSON.parse(raw.trim().split('\n').pop());

const fields = ['count', 'numeric', 'failed', 'textOnly', 'credits', 'earned', 'weighted', 'gpa', 'pointSum'];
let failed = 0;
const show = (v) => (v === null || v === undefined ? 'null' : v);
console.log(`C  : ${JSON.stringify(got)}`);
console.log(`JS : ${JSON.stringify(want)}`);
for (const f of fields) {
  let same;
  if (got[f] === null || want[f] === null) {
    same = got[f] === null && want[f] === null;
  } else {
    same = Math.abs(Number(got[f]) - Number(want[f])) < 1e-6;
  }
  console.log(`  ${same ? 'OK  ' : 'DIFF'} ${f}: ${show(got[f])} vs ${show(want[f])}`);
  if (!same) failed += 1;
}
const ptsSame = got.points.length === want.points.length &&
  got.points.every((p, i) => (p === null || want.points[i] === null)
    ? p === want.points[i]
    : Math.abs(p - want.points[i]) < 1e-6);
console.log(`  ${ptsSame ? 'OK  ' : 'DIFF'} points: [${got.points.map(show)}] vs [${want.points.map(show)}]`);
if (!ptsSame) failed += 1;

if (failed) {
  console.error(`\n不一致字段：${failed}`);
  process.exit(1);
}
console.log('\nC 与 store.js 口径一致。');