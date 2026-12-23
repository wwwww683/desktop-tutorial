/* 新大课表 · 解析器与数据层单元测试（Node，无第三方依赖）
 * 运行：node tests/run-parser-tests.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const storeSrc = fs.readFileSync(path.join(ROOT, 'app/js/store.js'), 'utf8');
const parserSrc = fs.readFileSync(path.join(ROOT, 'app/js/parser.js'), 'utf8');

// 最小浏览器环境
global.window = global;
global.localStorage = {
  _v: {},
  getItem(k) { return Object.prototype.hasOwnProperty.call(this._v, k) ? this._v[k] : null; },
  setItem(k, v) { this._v[k] = String(v); },
  removeItem(k) { delete this._v[k]; }
};
global.XJU = {};

vm.runInThisContext(storeSrc, { filename: 'store.js' });
vm.runInThisContext(parserSrc, { filename: 'parser.js' });

const S = global.XJU.Store;
const P = global.XJU.Parser;

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ✓ ' + name);
  } catch (e) {
    failures.push({ name, error: e });
    console.log('  ✗ ' + name + ' — ' + e.message);
  }
}

function eq(actual, expected, msg) {
  assert.deepStrictEqual(actual, expected, msg || (JSON.stringify(actual) + ' ≠ ' + JSON.stringify(expected)));
}

console.log('\n[1] 周次解析');
test('1-16周 → 16 周', () => eq(P.extractWeeks('1-16周').length, 16));
test('1-8,10-16周 → 跳过第 9 周', () => {
  const w = P.extractWeeks('1-8,10-16周');
  eq(w.length, 15);
  assert(!w.includes(9));
});
test('单周 1-16周(单) → 8 周', () => {
  const w = P.extractWeeks('1-16周(单)');
  eq(w.length, 8);
  eq(w[0], 1);
  eq(w[w.length - 1], 15);
});
test('全角数字 １-４周', () => eq(P.extractWeeks('１-４周').length, 4));
test('无周次文本 → 空数组', () => eq(P.extractWeeks('第1-2节'), []));
test('青果 V17：6-17[1-2] → 12 周', () => {
  const w = P.extractWeeks('6-17[1-2]');
  eq(w.length, 12);
  eq(w[0], 6);
  eq(w[w.length - 1], 17);
});
test('青果 V17：6-7, 9-17[3-4] → 11 周', () => {
  const w = P.extractWeeks('6-7, 9-17[3-4]');
  eq(w.length, 11);
  assert(!w.includes(8));
});
test('青果 V17 单周：3,5,7,9,11,13,15 单 [5-6]', () => {
  const w = P.extractWeeks('3,5,7,9,11,13,15 单 [5-6]');
  eq(w.length, 7);
  assert(w.every(n => n % 2 === 1));
});
test('青果 V17 双周：1-16 双 [5-6]', () => {
  const w = P.extractWeeks('1-16 双 [5-6]');
  eq(w.length, 8);
  assert(w.every(n => n % 2 === 0));
});

console.log('\n[2] 节次 / 时间 / 日期');
test('第3-4节', () => eq(P.parsePeriodRange('第3-4节'), { start: 3, end: 4 }));
test('1-2', () => eq(P.parsePeriodRange('1-2'), { start: 1, end: 2 }));
test('第5节', () => eq(P.parsePeriodRange('第5节'), { start: 5, end: 5 }));
test('09:00-11:00', () => eq(P.parseTimeRange('09:00-11:00'), { start: '09:00', end: '11:00' }));
test('单时间补 120 分钟', () => eq(P.parseTimeRange('14:30'), { start: '14:30', end: '16:30' }));
test('2026年12月28日', () => eq(P.parseExamDate('2026年12月28日'), '2026-12-28'));
test('2026-1-5', () => eq(P.parseExamDate('2026-1-5'), '2026-01-05'));
test('12月28日（指定年份）', () => eq(P.parseExamDate('12月28日', 2026), '2026-12-28'));

console.log('\n[3] 文本课表导入');
test('竖线分隔 6 列', () => {
  const r = P.parseText('高等数学 | 王老师 | 博达校区 A101 | 周一 | 1-2节 | 1-16周', { totalWeeks: 20 });
  eq(r.courses.length, 1, '应解析出 1 门课');
  const c = r.courses[0];
  const s = c.sessions[0];
  eq(c.name, '高等数学');
  eq(c.teacher, '王老师');
  eq(s.day, 1);
  eq(s.start, 1);
  eq(s.end, 2);
  eq(s.weeks.length, 16);
});
test('同一课程多个时段合并', () => {
  const r = P.parse([
    '大学物理 | 李老师 | A201 | 周二 | 3-4节 | 1-8周',
    '大学物理 | 李老师 | A201 | 周四 | 5-6节 | 1-8周'
  ].join('\n'), { totalWeeks: 20 });
  eq(r.courses.length, 1);
  eq(r.courses[0].sessions.length, 2);
});

console.log('\n[4] JSON 导入');
test('原生 state 结构', () => {
  const r = P.parse(JSON.stringify({
    courses: [{ name: '材料科学基础', teacher: '赵老师', sessions: [{ day: 3, start: 1, end: 2, weeks: [1, 2, 3], room: 'B301' }] }],
    exams: [{ name: '材料科学基础', date: '2027-01-06', start: '09:00', end: '11:00', room: 'B301' }]
  }));
  assert(r.ok);
  eq(r.courses.length, 1);
  eq(r.exams.length, 1);
  eq(r.exams[0].date, '2027-01-06');
});
test('扁平数组课程', () => {
  const r = P.parse('[{"name":"高等数学","day":1,"start":1,"end":2,"weeks":"1-16"}]');
  assert(r.ok);
  eq(r.courses.length, 1);
  eq(r.courses[0].sessions[0].weeks.length, 16);
});

console.log('\n[5] 数据层');
test('parseWeeks("1-20")', () => eq(S.parseWeeks('1-20').length, 20));
test('weekOf 计算', () => {
  const st = S.emptyState();
  st.settings.semesterStart = '2026-08-31';
  eq(S.weekOf(st, new Date(2026, 7, 31)), 1);
  eq(S.weekOf(st, new Date(2026, 8, 7)), 2);
  eq(S.weekOf(st, new Date(2026, 7, 24)), 0);
});
test('parseISO 拒绝非法日期', () => {
  assert.strictEqual(S.parseISO('2026-13-40'), null);
  assert.strictEqual(S.parseISO('2026-02-30'), null);
  assert(S.parseISO('2026-08-31') instanceof Date);
});
test('normalize 去重 / 修正非法节次', () => {
  const st = S.normalize({
    courses: [{ name: 'A', sessions: [{ day: 1, start: 0, end: 99, weeks: '1-4' }] }],
    exams: [{ name: 'A', date: '2026-13-40' }]
  });
  eq(st.courses.length, 1);
  assert(st.courses[0].sessions[0].start >= 1);
  assert(st.courses[0].sessions[0].end <= 16);
  eq(st.exams.length, 0, '非法日期考试应被过滤');
});
test('layoutWeek 重叠分栏', () => {
  const st = S.emptyState();
  st.courses = [
    S.normalize({ courses: [{ name: 'A', sessions: [{ day: 1, start: 1, end: 2, weeks: '1-4' }] }] }).courses[0],
    S.normalize({ courses: [{ name: 'B', sessions: [{ day: 1, start: 2, end: 3, weeks: '1-4' }] }] }).courses[0]
  ];
  const days = S.layoutWeek(st, 1);
  eq(days.length, 7);
  eq(days[0].length, 2);
  days[0].forEach(it => { eq(it.lanes, 2); assert(it.lane === 0 || it.lane === 1); });
});
test('nextCourse 返回未来课程', () => {
  const st = S.demoState();
  const n = S.nextCourse(st, S.currentWeek(st), new Date());
  assert(n && n.course && n.course.name, '应有下一节课');
});

console.log('\n——————————————');
if (failures.length) {
  console.error(`${failures.length} 个失败 / 共 ${passed + failures.length}`);
  failures.forEach(f => console.error('\n[' + f.name + ']\n' + (f.error.stack || f.error.message)));
  process.exit(1);
}
console.log(`全部通过：${passed} 项`);
