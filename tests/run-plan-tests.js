/* 新大课表 · 个人日程与冲突检测单元测试（Node，无第三方依赖）
 * 运行：node tests/run-plan-tests.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const storeSrc = fs.readFileSync(path.join(ROOT, 'app/js/store.js'), 'utf8');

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

const S = global.XJU.Store;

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

/** 造一个可预测的状态：周二第 3-4 节（12:05-13:45）高数，1-16 周。 */
function makeState(events) {
  return S.normalize({
    settings: { totalWeeks: 18, semesterStart: '2026-09-14' },
    courses: [{
      name: '高等数学（A）1', color: 'red',
      sessions: [{ day: 2, start: 3, end: 4, weeks: S.rangeWeeks(1, 16), room: 'A201' }]
    }],
    events: events || []
  });
}

console.log('\n[1] 个人安排的归一化');
test('没有名称的安排会被丢弃', () => {
  eq(S.normalizeEvent({ title: '   ' }), null);
  eq(S.normalizeEvent(null), null);
});
test('缺省开始 19:00、结束比开始晚 60 分钟', () => {
  const ev = S.normalizeEvent({ title: '自习' });
  eq(ev.start, '19:00');
  eq(ev.end, '20:00');
  eq(ev.day, 1);
  eq(ev.weeks, []);
});
test('结束早于开始 → 自动顺延 60 分钟', () => {
  const ev = S.normalizeEvent({ title: '夜跑', start: '21:00', end: '20:00' });
  eq(ev.start, '21:00');
  eq(ev.end, '22:00');
});
test('时间补零、星期越界收敛', () => {
  const ev = S.normalizeEvent({ title: '社团', day: 99, start: '9:05', end: '10:05' });
  eq(ev.day, 7);
  eq(ev.start, '09:05');
  eq(ev.end, '10:05');
});
test('未知颜色回退到色板', () => {
  const ev = S.normalizeEvent({ title: '跑步', color: 'neon' }, 2);
  assert(S.COLOR_KEYS.indexOf(ev.color) >= 0);
  eq(ev.color, S.COLOR_KEYS[2]);
});
test('旧数据没有 events 字段也能读，且 events 为数组', () => {
  const st = S.normalize({ courses: [], exams: [], grades: [] });
  eq(Array.isArray(st.events), true);
  eq(st.events.length, 0);
});
test('normalize 保留并按星期/开始时间排序', () => {
  const st = makeState([
    { title: '晚自习', day: 3, start: '20:00', end: '21:30' },
    { title: '晨读', day: 1, start: '09:00', end: '09:50' },
    { title: '午休', day: 1, start: '12:30', end: '13:00' }
  ]);
  eq(st.events.map(e => e.title), ['晨读', '午休', '晚自习']);
});

console.log('\n[2] 周次范围');
test('weeks 为空 = 全学期', () => {
  const st = makeState([{ title: '跑步', day: 2, start: '18:00', end: '19:00' }]);
  const ev = st.events[0];
  eq(S.eventRunsOn(st, ev, 1), true);
  eq(S.eventRunsOn(st, ev, 18), true);
  eq(S.eventRunsOn(st, ev, 19), false);
  eq(S.eventRunsOn(st, ev, 0), false);
});
test('指定周次之外不出现', () => {
  const st = makeState([{ title: '实验', day: 2, start: '18:00', end: '19:00', weeks: [3, 4, 5] }]);
  const ev = st.events[0];
  eq(S.eventRunsOn(st, ev, 3), true);
  eq(S.eventRunsOn(st, ev, 5), true);
  eq(S.eventRunsOn(st, ev, 6), false);
});

console.log('\n[3] 与课程的冲突');
test('部分重叠算冲突，返回课程与周次交集', () => {
  const st = makeState([{ title: '班会', day: 2, start: '13:00', end: '14:00', weeks: [2, 3, 4] }]);
  const list = S.eventConflicts(st, st.events[0]);
  eq(list.length, 1);
  eq(list[0].course.name, '高等数学（A）1');
  eq(list[0].weeks, [2, 3, 4]);
});
test('首尾相接不算冲突', () => {
  const st = makeState([
    { title: '前一节', day: 2, start: '11:05', end: '12:05' },
    { title: '后一节', day: 2, start: '13:45', end: '14:45' }
  ]);
  eq(S.eventConflicts(st, st.events[0]).length, 0);
  eq(S.eventConflicts(st, st.events[1]).length, 0);
});
test('周次没有交集不算冲突', () => {
  const st = makeState([{ title: '复习', day: 2, start: '13:00', end: '14:00', weeks: [17, 18] }]);
  eq(S.eventConflicts(st, st.events[0]).length, 0);
});
test('不同星期不算冲突', () => {
  const st = makeState([{ title: '复习', day: 3, start: '13:00', end: '14:00' }]);
  eq(S.eventConflicts(st, st.events[0]).length, 0);
});
test('完全覆盖课程时段只报一次', () => {
  const st = makeState([{ title: '全天自习', day: 2, start: '08:00', end: '18:00' }]);
  eq(S.eventConflicts(st, st.events[0]).length, 1);
});

console.log('\n[4] 一周合并视图');
test('课程与个人安排按时间合并，双向标记冲突', () => {
  const st = makeState([{ title: '班会', day: 2, start: '13:00', end: '14:00' }]);
  const days = S.weekAgenda(st, 3);
  const list = days[1];
  eq(list.length, 2);
  eq(list[0].type, 'course');
  eq(list[1].type, 'event');
  eq(list[1].conflicts.length, 1);
  eq(list[0].conflict, true);
});
test('没有冲突时 event.conflicts 为空、课程不带标记', () => {
  const st = makeState([{ title: '晚自习', day: 2, start: '20:00', end: '21:30' }]);
  const list = S.weekAgenda(st, 3)[1];
  eq(list[1].conflicts.length, 0);
  eq(list[0].conflict, undefined);
});
test('指定周次外的事件不出现在该周', () => {
  const st = makeState([{ title: '实验', day: 2, start: '18:00', end: '19:00', weeks: [5] }]);
  eq(S.weekAgenda(st, 3)[1].length, 1);
  eq(S.weekAgenda(st, 5)[1].length, 2);
});

console.log('\n[5] 示例数据');
test('示例数据含个人安排，且第 11 周有 2 处冲突', () => {
  const st = S.demoState();
  eq(st.events.length, 7);
  let clashes = 0;
  S.weekAgenda(st, 11).forEach(list => list.forEach(it => {
    if (it.type === 'event') clashes += it.conflicts.length;
  }));
  eq(clashes, 2);
});
test('第 13 周课程已结束，冲突消失但安排仍在', () => {
  const st = S.demoState();
  let clashes = 0;
  let events = 0;
  S.weekAgenda(st, 13).forEach(list => list.forEach(it => {
    if (it.type === 'event') { events++; clashes += it.conflicts.length; }
  }));
  eq(clashes, 0);
  eq(events, 7);
});

console.log('\n----------------------------------------');
console.log(passed + ' passed, ' + failures.length + ' failed');
if (failures.length) {
  failures.forEach(f => {
    console.log('\n✗ ' + f.name);
    console.log(f.error && f.error.stack ? f.error.stack : f.error);
  });
  process.exit(1);
}
