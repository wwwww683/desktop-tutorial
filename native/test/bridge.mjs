#!/usr/bin/env node
/* 验证 App 里的 C 分支：
   1) 没有 AndroidBridge 时，gradeStats 走 JS（基线）；
   2) 有桥且 coreAvailable()=true 时，走 C 返回的 JSON；
   3) 两条分支结果必须一致，且桥抛异常时会安全回落到 JS。 */
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const appRoot = join(root, '..');
const binary = join(root, 'build', process.platform === 'win32' ? 'xju_core.exe' : 'xju_core');
const fixture = join(here, 'fixtures', 'edge.json');

const source = readFileSync(join(appRoot, 'app', 'js', 'store.js'), 'utf8');
const data = JSON.parse(readFileSync(fixture, 'utf8'));

function loadStore(bridge) {
  const store = {};
  const sandbox = {
    console,
    window: { localStorage: store },
    localStorage: store,
    navigator: {},
    setTimeout,
    clearTimeout,
    JSON,
    Math,
    Date,
    Number,
    String,
    Array,
    Object,
    RegExp,
    isNaN,
    parseInt,
    parseFloat
  };
  if (bridge) { sandbox.AndroidBridge = bridge; sandbox.window.AndroidBridge = bridge; }
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'store.js' });
  const xju = sandbox.window.XJU;
  if (!xju || !xju.Store || typeof xju.Store.gradeStats !== 'function') {
    throw new Error('store.js 没有暴露 XJU.Store.gradeStats');
  }
  return xju.Store;
}

const raw = execFileSync(binary, ['gpa', fixture, '--json'], { encoding: 'utf8' });
const cJson = raw.trim().split('\n').pop();
const cOut = JSON.parse(cJson);

const plain = loadStore(null);
const jsResult = plain.gradeStats(data.grades);

let calls = 0;
const native = loadStore({
  coreAvailable: () => true,
  coreStats: (payload) => {
    calls += 1;
    const received = JSON.parse(payload);
    if (received.grades.length !== data.grades.length) throw new Error('传给 C 的课程数不对');
    return cJson;
  }
});
const nativeResult = native.gradeStats(data.grades);

let broken = loadStore({
  coreAvailable: () => true,
  coreStats: () => {
    throw new Error('模拟 JNI 崩溃');
  }
});
const brokenResult = broken.gradeStats(data.grades);

const fields = ['count', 'credits', 'earned', 'weighted', 'gpa', 'pointSum', 'pointCredit', 'failed', 'numeric', 'textOnly'];
let failed = 0;
function same(a, b) {
  if (a === null || b === null) return a === b;
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-9;
  return a === b;
}
console.log('JS  :', JSON.stringify(jsResult));
console.log('C   :', JSON.stringify(nativeResult));
for (const f of fields) {
  const ok = same(jsResult[f], nativeResult[f]) && same(jsResult[f], cOut[f]);
  console.log(`  ${ok ? 'OK  ' : 'DIFF'} ${f}: js=${jsResult[f]} native=${nativeResult[f]} c=${cOut[f]}`);
  if (!ok) failed++;
}
const fallbackOk = same(brokenResult.gpa, jsResult.gpa) && same(brokenResult.earned, jsResult.earned);
console.log(`  ${fallbackOk ? 'OK  ' : 'DIFF'} 桥抛异常时回落 JS：gpa=${brokenResult.gpa}`);
if (!fallbackOk) failed++;
const calledOk = calls > 0;
console.log(`  ${calledOk ? 'OK  ' : 'DIFF'} C 分支确实被调用（${calls} 次）`);
if (!calledOk) failed++;

if (failed) {
  console.error(`\n${failed} 项不一致`);
  process.exit(1);
}
console.log('\nJS / C / 回落三条路径一致。');