#!/usr/bin/env node
/* 本地助手：六类意图、确定性回答、设置与无模型回退。无第三方依赖。 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const memory = Object.create(null);
const context = {
  console, Promise, Date, JSON, Math, Uint8Array, ArrayBuffer, Blob, URL,
  setTimeout, clearTimeout,
  localStorage: {
    getItem(k) { return Object.prototype.hasOwnProperty.call(memory, k) ? memory[k] : null; },
    setItem(k, v) { memory[k] = String(v); },
    removeItem(k) { delete memory[k]; }
  }
};
context.window = context;
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'app/js/store.js'), 'utf8'), context, { filename: 'store.js' });
vm.runInContext(fs.readFileSync(path.join(ROOT, 'app/js/assistant.js'), 'utf8'), context, { filename: 'assistant.js' });
const S = context.XJU.Store;
const AI = context.XJU.Assistant;
let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed++; console.log('PASS ' + name); }
  catch (e) { failures.push(name + ': ' + e.message); console.error('FAIL ' + name + '\n  ' + e.stack); }
}
function eq(actual, expected) { if (actual !== expected) throw new Error(JSON.stringify(actual) + ' !== ' + JSON.stringify(expected)); }
function ok(value, detail) { if (!value) throw new Error(detail || '断言失败'); }
function demo() { return S.demoState(); }
function answer(state, intent, now, slots) {
  return AI.answer({ intent, slots: slots || { day: 'unknown' } }, {
    store: S, state, now: now || new Date(2026, 10, 26, 8, 0), assistantSettings: AI.settings()
  });
}

const cases = [
  ['下一节课上什么，在哪上？', 'next_course'],
  ['还有多少天考四级？', 'cet_countdown'],
  ['明天有什么课？', 'day_courses'],
  ['现在第几周？', 'current_week'],
  ['最近一场考试是什么？', 'nearest_exam'],
  ['我的时间冲突有哪些？', 'time_conflicts']
];
cases.forEach(([question, intent]) => test('意图识别：' + question, () => eq(AI.classify(question).intent, intent)));

test('下一节课使用本地课程、时间和地点', () => {
  const state = demo();
  const a = answer(state, 'next_course', new Date());
  ok(a.text.includes('下一节是') && a.text.includes('在') && a.source.includes('本地课表'), a.text);
  ok(a.view === 'schedule' && a.mode === '规则回答');
});
test('四级按设置日期做自然日倒数并标来源', () => {
  const a = answer(demo(), 'cet_countdown');
  ok(a.text.includes('2026-12-12 09:00–11:20') && a.text.includes('还有 16 天'), a.text);
  eq(a.source, 'https://cet-kw.neea.edu.cn/');
});
test('今天与明天课程由 Store.layoutWeek 展开', () => {
  const state = demo();
  const today = answer(state, 'day_courses', undefined, { day: 'today' });
  const tomorrow = answer(state, 'day_courses', undefined, { day: 'tomorrow' });
  ok(today.text.includes('2026年11月26日') && today.text.includes('大学英语'), today.text);
  ok(tomorrow.text.includes('2026年11月27日') && tomorrow.text.includes('次课'), tomorrow.text);
});
test('周次优先尊重用户手动设置', () => {
  const state = demo(); state.settings.currentWeek = 11;
  const a = answer(state, 'current_week');
  ok(a.text.includes('第 11 周') && a.text.includes('手动周次'), a.text);
});
test('最近考试合并本地考试与四级设置', () => {
  const a = answer(demo(), 'nearest_exam');
  ok(a.text.includes('最近一场是') && /还有 \d+ 天/.test(a.text), a.text);
  eq(a.view, 'exams');
});
test('时间冲突复用 Store.eventConflicts', () => {
  const state = demo();
  const course = state.courses[0], session = course.sessions[0], time = S.sessionTime(state, session);
  state.events.push({ id: 'conflict-test', title: '班级会议', day: session.day, start: time.start, end: time.end, weeks: [11] });
  const a = answer(state, 'time_conflicts');
  ok(a.text.includes('班级会议') && a.text.includes(course.name) && a.text.includes('冲突'), a.text);
  eq(a.view, 'plan');
});
test('数据不足明确回答没查到', () => {
  const a = AI.answer({ intent: 'next_course', slots: {} }, { store: S, state: S.emptyState(), now: new Date() });
  ok(a.text.includes('没查到'), a.text);
});
test('四级自定义设置优先且能持久化', () => {
  const saved = AI.saveCET({ date: '2027-06-12', start: '09:00', end: '11:20' });
  ok(saved.ok);
  const a = answer(demo(), 'cet_countdown', new Date(2027, 5, 1));
  ok(a.text.includes('2027-06-12') && a.text.includes('还有 11 天') && a.text.includes('你的设置'), a.text);
});
test('非法四级日期与时间拒绝保存', () => {
  ok(!AI.saveCET({ date: '2027-02-30', start: '09:00', end: '11:20' }).ok);
  ok(!AI.saveCET({ date: '2027-06-12', start: '12:00', end: '11:20' }).ok);
});
test('三款模型保留精确字节数且不在 App 包内自动下载', () => {
  eq(AI.MODELS.length, 3);
  eq(AI.MODELS[0].sizeBytes, 396705472);
  eq(AI.MODELS[1].sizeBytes, 270590880);
  eq(AI.MODELS[2].sizeBytes, 260027424);
  ok(AI.MODELS.every(m => m.url.startsWith('https://hf-mirror.com/')));
});
test('GBNF 只约束 intent 与 slots，不允许模型计算事实', () => {
  ok(AI.GBNF.includes('intent') && AI.GBNF.includes('slots') && AI.GBNF.includes('next_course'));
  ok(!AI.GBNF.includes('answer') && !AI.GBNF.includes('date'));
});

(async () => {
  try {
    AI.updateSettings({ modelEnabled: false });
    let a = await AI.ask('今天有什么课？', { store: S, state: demo(), assistantSettings: AI.settings(), now: new Date(2026, 10, 26, 8) });
    eq(a.mode, '规则回答');
    console.log('PASS 禁用模型仍走确定性规则'); passed++;
    AI.updateSettings({ modelEnabled: true });
    a = await AI.ask('一句规则听不懂的话', { store: S, state: demo(), assistantSettings: AI.settings(), now: new Date() });
    eq(a.mode, '规则回答');
    ok(a.text.includes('没查到'));
    console.log('PASS 模型未下载或加载失败自动回退'); passed++;
  } catch (e) { failures.push('异步回退: ' + e.message); console.error(e.stack); }
  console.log(JSON.stringify({ passed, failed: failures.length, total: passed + failures.length }));
  if (failures.length) { console.error(failures.join('\n')); process.exitCode = 1; }
})();
