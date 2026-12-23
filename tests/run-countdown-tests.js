#!/usr/bin/env node
/* 重要日子倒数：纯 Node VM 数据与持久化回归，无第三方依赖。 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const sandbox = { console, document: {} };
sandbox.globalThis = sandbox;
sandbox.window = sandbox;
vm.createContext(sandbox);
const source = fs.readFileSync(path.join(__dirname, '../app/js/app.js'), 'utf8');
const moduleSource = source.slice(source.indexOf('/* COUNTDOWN_MODULE_START'), source.indexOf('/* COUNTDOWN_MODULE_END'));
vm.runInContext(moduleSource, sandbox, { filename: 'app.js#Countdown' });
const CD = sandbox.XJU.Countdown;
let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (error) { console.error('  FAIL  ' + name + '\n' + error.stack); process.exitCode = 1; }
}
function memoryStorage() {
  const data = Object.create(null);
  return {
    data,
    getItem(key) { return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null; },
    setItem(key, value) { data[key] = String(value); },
    removeItem(key) { delete data[key]; }
  };
}
function date(text) { return new Date(text + 'T12:00:00+08:00'); }
function custom(input) {
  return Object.assign({ title: '寒假开始', category: 'vacation', start: '2027-01-18', end: '2027-01-18', custom: true }, input || {});
}

console.log('重要日子 · Countdown');
test('默认收录四级、七个法定节假日与两个新疆地方节日', () => {
  const list = CD.defaults();
  assert.strictEqual(list.length, 10);
  assert.ok(list.some(x => x.id === 'holiday-2026-eid-fitr' && x.start === '2026-03-20' && x.end === '2026-03-22'));
  assert.ok(list.some(x => x.id === 'holiday-2026-eid-adha' && x.start === '2026-05-27' && x.end === '2026-05-31'));
  assert.ok(list.filter(x => x.id.indexOf('holiday-2026-eid-') === 0).every(x => x.sourceURL === 'https://www.xinjiang.gov.cn/xinjiang/tzgg/202512/aaece21b6906443e8d50b981070764a8.shtml'));
  assert.strictEqual(list[0].start, '2026-12-12');
  assert.ok(list.every(x => /^https:\/\//.test(x.sourceURL)));
  assert.ok(list.every(x => x.verifiedAt === '2026-11-26'));
});
test('自然日差按 UTC 计算，跨闰日也稳定', () => {
  assert.strictEqual(CD.daysBetween('2028-02-28', '2028-03-01'), 2);
  assert.strictEqual(CD.daysBetween('2026-11-26', '2026-12-12'), 16);
});
test('未来、当天、进行中、已结束四种状态', () => {
  assert.strictEqual(CD.status(custom({ start: '2027-01-18', end: '2027-01-18' }), date('2027-01-17')).kind, 'upcoming');
  assert.strictEqual(CD.status(custom({ start: '2027-01-18', end: '2027-01-18' }), date('2027-01-18')).kind, 'today');
  const ongoing = CD.status(custom({ start: '2027-02-05', end: '2027-02-13' }), date('2027-02-07'));
  assert.deepStrictEqual([ongoing.kind, ongoing.current, ongoing.total], ['ongoing', 3, 9]);
  assert.strictEqual(CD.status(custom(), date('2027-01-20')).days, 2);
});
test('列表按未来、进行中、已结束排序并可筛选', () => {
  const rows = CD.list(CD.defaults(), 'holiday', date('2027-02-07'));
  assert.strictEqual(rows.length, 9);
  assert.strictEqual(rows[0].id, 'holiday-2027-spring');
  assert.strictEqual(rows[0].status.kind, 'ongoing');
  assert.ok(rows.every(x => x.category === 'holiday'));
});
test('创建会裁切文本、默认单日结束并保留自定义标记', () => {
  const result = CD.create([], custom({ title: '  英语四级  ', end: '', note: '  带准考证  ' }));
  assert.ok(result.ok);
  assert.strictEqual(result.items[0].title, '英语四级');
  assert.strictEqual(result.items[0].end, '2027-01-18');
  assert.strictEqual(result.items[0].note, '带准考证');
  assert.strictEqual(result.items[0].custom, true);
});
test('非法日期、结束早于开始都拒绝且不修改原数组', () => {
  const original = [];
  assert.ok(!CD.create(original, custom({ start: '2027-02-30' })).ok);
  assert.ok(!CD.create(original, custom({ start: '2027-02-10', end: '2027-02-09' })).ok);
  assert.strictEqual(original.length, 0);
});
test('空名称和超长名称被拒绝，未知分类安全回退自定义', () => {
  assert.ok(!CD.create([], custom({ title: '   ' })).ok);
  assert.ok(!CD.create([], custom({ title: '长'.repeat(41) })).ok);
  const fallback = CD.create([], custom({ category: 'other' }));
  assert.ok(fallback.ok);
  assert.strictEqual(fallback.items[0].category, 'custom');
});
test('来源链接只允许 http/https', () => {
  assert.ok(!CD.create([], custom({ sourceURL: 'javascript:alert(1)' })).ok);
  assert.ok(!CD.create([], custom({ sourceURL: 'file:///C:/private.txt' })).ok);
  assert.ok(CD.create([], custom({ sourceURL: 'https://www.xju.edu.cn/' })).ok);
});
test('编辑保留 id 和默认项属性，删除不修改入参数组', () => {
  const base = CD.defaults();
  const updated = CD.update(base, base[0].id, { title: '四级笔试', start: '2026-12-12', end: '2026-12-12', category: 'exam' });
  assert.ok(updated.ok);
  assert.strictEqual(updated.items[0].id, base[0].id);
  assert.strictEqual(updated.items[0].custom, false);
  const removed = CD.remove(updated.items, base[0].id);
  assert.strictEqual(removed.length, base.length - 1);
  assert.strictEqual(updated.items.length, base.length);
});
test('恢复默认会保留用户自己的寒假与自定义日子', () => {
  const created = CD.create(CD.defaults(), custom()).items;
  const removed = CD.remove(created, 'cet-2026-12');
  const restored = CD.restoreDefaults(removed);
  assert.ok(restored.some(x => x.id === 'cet-2026-12'));
  assert.ok(restored.some(x => x.title === '寒假开始' && x.custom));
});
test('localStorage 写入后可完整重载', () => {
  const storage = memoryStorage();
  const items = CD.create([], custom({ sourceName: '新疆大学校历', sourceURL: 'https://ehall.xju.edu.cn/' })).items;
  assert.ok(CD.save(storage, items));
  const loaded = CD.load(storage);
  assert.strictEqual(loaded.length, 1);
  assert.strictEqual(loaded[0].title, '寒假开始');
  assert.strictEqual(loaded[0].sourceName, '新疆大学校历');
});
test('无存储、损坏 JSON 和结构异常都回退默认', () => {
  assert.strictEqual(CD.load(null).length, 10);
  const storage = memoryStorage();
  storage.setItem('xju_countdowns_v1', '{broken');
  assert.strictEqual(CD.load(storage).length, 10);
  storage.setItem('xju_countdowns_v1', JSON.stringify({ version: 1, items: 'wrong' }));
  assert.strictEqual(CD.load(storage).length, 10);
});
test('存储写入抛错不崩溃，并给出可读错误', () => {
  const bad = { setItem() { throw new Error('quota'); } };
  assert.strictEqual(CD.save(bad, CD.defaults()), false);
  assert.ok(CD.getLastError().includes('存储空间'));
});
test('保存采用版本化 JSON，不写入无关课表键', () => {
  const storage = memoryStorage();
  CD.save(storage, CD.defaults());
  const raw = JSON.parse(storage.getItem('xju_countdowns_v1'));
  assert.strictEqual(raw.version, 1);
  assert.strictEqual(raw.items.length, 10);
  assert.strictEqual(storage.getItem('xju_schedule_v1'), null);
});
console.log('\n' + passed + ' passed');
