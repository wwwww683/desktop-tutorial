#!/usr/bin/env node
/* Todo、课程教材与 ICS 的纯本地回归；无第三方依赖。 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const memory = Object.create(null);
const context = {
  console, Date, JSON, Math, Uint8Array, ArrayBuffer,
  localStorage: {
    getItem(k) { return Object.prototype.hasOwnProperty.call(memory, k) ? memory[k] : null; },
    setItem(k, v) { memory[k] = String(v); },
    removeItem(k) { delete memory[k]; }
  }
};
context.window = context;
vm.createContext(context);
['store.js', 'todo.js', 'assistant.js'].forEach(file => vm.runInContext(fs.readFileSync(path.join(ROOT, 'app/js', file), 'utf8'), context, { filename: file }));
const S = context.XJU.Store, TD = context.XJU.Todo, ICS = context.XJU.ICS, AI = context.XJU.Assistant;
let passed = 0;
const failures = [];
function test(name, fn) { try { fn(); passed++; console.log('PASS ' + name); } catch (e) { failures.push(name); console.error('FAIL ' + name + '\n  ' + e.stack); } }
function ok(value, detail) { if (!value) throw new Error(detail || '断言失败'); }
function eq(a, b) { if (a !== b) throw new Error(JSON.stringify(a) + ' !== ' + JSON.stringify(b)); }

TD.clear();
test('Todo 创建并按真实日期读取', () => {
  const r = TD.create({ title: '复习四级听力', date: '2026-11-26', start: '19:00', end: '20:00', note: '30 分钟' });
  ok(r.ok); eq(TD.listOn('2026-11-26').length, 1); eq(TD.listOn('2026-11-27').length, 0);
});
test('Todo 拒绝非法日期、空标题和倒置时间', () => {
  eq(TD.create({ title: '', date: '2026-11-26' }).ok, false);
  eq(TD.create({ title: '错误', date: '2026-02-30' }).ok, false);
  eq(TD.create({ title: '错误', date: '2026-11-26', start: '20:00', end: '19:00' }).ok, false);
});
test('Todo 完成、编辑、删除与 localStorage 持久化', () => {
  const item = TD.listOn('2026-11-26')[0];
  ok(TD.toggle(item.id).ok && TD.listOn(item.date)[0].done);
  ok(TD.create(Object.assign({}, item, { title: '复习四级阅读', done: false })).ok);
  ok((memory.xju_todos_v1 || '').includes('复习四级阅读'));
  ok(TD.remove(item.id).ok); eq(TD.listOn('2026-11-26').length, 0);
});
test('Todo 冲突复用课程和周次计算', () => {
  TD.clear();
  const state = S.demoState(), week = 11;
  const dates = S.weekDates(state, week), days = S.layoutWeek(state, week);
  let found;
  days.forEach((list, i) => { if (!found && list.length) found = { item: list[0], day: i }; });
  const session = found.item.session;
  const time = S.sessionTime(state, session);
  const item = TD.create({ title: '冲突待办', date: S.isoDate(dates[found.day]), start: time.start, end: time.end }).item;
  const conflicts = TD.conflicts(item, state, S);
  ok(conflicts.length > 0 && conflicts[0].course.name === found.item.course.name, JSON.stringify(conflicts));
  TD.clear();
});
test('课程教材经 normalize 保留，旧数据默认空字符串', () => {
  const state = S.demoState();
  const id = state.courses[0].id, name = state.courses[0].name;
  state.courses[0].textbook = '大学英语综合教程';
  const normalized = S.normalize(state);
  eq(normalized.courses.filter(c => c.id === id)[0].textbook, '大学英语综合教程');
  delete state.courses[0].textbook;
  eq(S.normalize(state).courses.filter(c => c.name === name)[0].textbook, '');
});
test('ICS 展开每门课程的每周时段和全部考试', () => {
  const state = S.demoState();
  const expected = state.courses.reduce((n, c) => n + c.sessions.reduce((m, s) => m + s.weeks.length, 0), 0) + state.exams.length;
  const ics = ICS.build(state, new Date(2026, 10, 26, 8, 0));
  eq((ics.match(/BEGIN:VEVENT/g) || []).length, expected);
  ok(ics.startsWith('BEGIN:VCALENDAR\r\n') && ics.endsWith('END:VCALENDAR\r\n'));
  ok(ics.includes('SUMMARY:') && ics.includes('DTSTART:') && ics.includes('LOCATION:') && ics.includes('UID:'));
});
test('ICS 使用课程周日期和作息，不误用当前选择周', () => {
  const state = S.demoState(), course = state.courses[0], session = course.sessions[0];
  const week = session.weeks[0], date = S.weekDates(state, week)[session.day - 1];
  const time = S.sessionTime(state, session);
  const expected = S.isoDate(date).replace(/-/g, '') + 'T' + time.start.replace(':', '') + '00';
  ok(ICS.build(state).includes('DTSTART:' + expected), expected);
});
test('ICS 文本转义且只有 CRLF 换行', () => {
  const state = S.emptyState();
  state.courses.push({ id: 'x', name: '数学;测验', color: 'jade', sessions: [{ day: 1, start: 1, end: 2, weeks: [1] }] });
  const ics = ICS.build(S.normalize(state));
  ok(ics.includes('SUMMARY:数学\\;测验'));
  ok(!/[^\r]\n/.test(ics));
});
test('AI 多轮消息持久化并限制为 60 条', () => {
  AI.clearChat();
  for (let i = 0; i < 65; i++) AI.appendChat({ role: i % 2 ? 'assistant' : 'user', text: '消息' + i });
  const chat = AI.loadChat();
  eq(chat.length, 60); eq(chat[0].text, '消息5'); eq(chat[59].text, '消息64');
  ok((memory.xju_assistant_chat_v1 || '').includes('消息64'));
  AI.clearChat(); eq(AI.loadChat().length, 0);
});
test('课程、考试与倒计时回答生成数据卡片和跳转', () => {
  const state = S.demoState();
  const course = AI.answer({ intent: 'next_course', slots: {} }, { store: S, state, now: new Date() });
  const cet = AI.answer({ intent: 'cet_countdown', slots: {} }, { store: S, state, now: new Date(2026, 10, 26) });
  const exam = AI.answer({ intent: 'nearest_exam', slots: {} }, { store: S, state, now: new Date(2026, 10, 26) });
  ok(AI.cardsForResult(course)[0].title === '课程安排' && course.view === 'schedule');
  ok(AI.cardsForResult(cet)[0].title === '四级倒计时');
  ok(AI.cardsForResult(exam)[0].title === '考试安排' && exam.view === 'exams');
});
test('模型流式协议使用 stream:true 且可见文本受确定性 GBNF 限制', () => {
  const source = fs.readFileSync(path.join(ROOT, 'app/js/assistant.js'), 'utf8');
  ok(source.includes('stream: true'));
  ok(source.includes("candidates.map(function (s) { return JSON.stringify(s); }).join(' | ')"));
  ok(source.includes('candidates.indexOf(draft) < 0'));
  ok(source.includes('polished.text = draft'));
});

console.log(JSON.stringify({ passed, failed: failures.length, total: passed + failures.length }));
if (failures.length) process.exitCode = 1;
