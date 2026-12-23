#!/usr/bin/env node
/* 日记本数据层测试：归一化、照片白名单、字数、连续天数、读写往返。
   运行：node tests/run-diary-tests.js */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');

global.window = global;
global.localStorage = {
  _v: {},
  getItem(k) { return Object.prototype.hasOwnProperty.call(this._v, k) ? this._v[k] : null; },
  setItem(k, v) { this._v[k] = String(v); },
  removeItem(k) { delete this._v[k]; }
};
global.XJU = {};
vm.runInThisContext(fs.readFileSync(path.join(root, 'app/js/store.js'), 'utf8'), { filename: 'store.js' });
const S = global.XJU.Store;

let pass = 0;
let fail = 0;
function test(name, fn) {
  try {
    fn();
    pass++;
    console.log('  ok   ' + name);
  } catch (e) {
    fail++;
    console.log('  FAIL ' + name + '\n       ' + e.message);
  }
}
function eq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error((label || 'value') + ': expected ' + b + ' but got ' + a);
}
function ok(value, label) {
  if (!value) throw new Error(label || 'expected truthy');
}

const PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA==';

console.log('日记本 · store');

test('非法日期被丢弃', () => {
  eq(S.normalizeDiary({ date: '2026-13-40', body: 'x' }), null);
  eq(S.normalizeDiary({ date: '', body: 'x' }), null);
});

test('标题、正文、照片全空则丢弃', () => {
  eq(S.normalizeDiary({ date: '2026-11-25' }), null);
  eq(S.normalizeDiary({ date: '2026-11-25', title: '   ', body: '\n' }), null);
});

test('只有照片也算一篇', () => {
  const d = S.normalizeDiary({ date: '2026-11-25', photos: [{ src: PHOTO, w: 300, h: 400 }] });
  ok(d, 'photo-only diary');
  eq(d.photos.length, 1);
  eq(d.photos[0].w, 300);
});

test('标题截到 80 字、正文截到 20000 字', () => {
  const d = S.normalizeDiary({ date: '2026-11-25', title: '题'.repeat(120), body: '字'.repeat(20050) });
  eq(d.title.length, 80);
  eq(d.body.length, 20000);
});

test('照片最多 6 张', () => {
  const photos = [];
  for (let i = 0; i < 9; i++) photos.push({ src: PHOTO });
  const d = S.normalizeDiary({ date: '2026-11-25', body: 'x', photos });
  eq(d.photos.length, S.MAX_DIARY_PHOTOS);
  eq(S.MAX_DIARY_PHOTOS, 6);
});

test('只接受内嵌图片和本机文件地址', () => {
  const d = S.normalizeDiary({
    date: '2026-11-25', body: 'x',
    photos: [
      { src: 'https://example.com/a.jpg' },
      { src: 'javascript:alert(1)' },
      { src: 'file:///storage/emulated/0/a.jpg' },
      { src: 'data:image/png;base64,iVBORw0KGgo=' },
      { src: 'data:image/svg+xml;base64,PHN2Zy8+' }
    ]
  });
  eq(d.photos.length, 3);
  eq(d.photos.map(p => p.src.slice(0, 18)), ['file:///storage/em', 'data:image/png;bas', 'data:image/svg+xml']);
});

test('未知心情回落到平静', () => {
  eq(S.normalizeDiary({ date: '2026-11-25', body: 'x', mood: 'angry' }).mood, 'calm');
  eq(S.normalizeDiary({ date: '2026-11-25', body: 'x', mood: 'happy' }).mood, 'happy');
});

test('缺 id 时自动生成，已有 id 保留', () => {
  const a = S.normalizeDiary({ date: '2026-11-25', body: 'x' });
  ok(/^d_/.test(a.id), 'generated id: ' + a.id);
  eq(S.normalizeDiary({ id: 'd_keep', date: '2026-11-25', body: 'x' }).id, 'd_keep');
});

test('normalize 合并日记并按日期倒序、同日按更新时间倒序', () => {
  const st = S.normalize({
    diary: [
      { id: 'a', date: '2026-11-20', body: '早', updatedAt: 100 },
      { id: 'b', date: '2026-11-25', body: '今', updatedAt: 50 },
      { id: 'c', date: '2026-11-25', body: '今二', updatedAt: 80 },
      { id: 'bad', date: 'nope', body: 'x' }
    ]
  });
  eq(st.diary.map(e => e.id), ['c', 'b', 'a']);
});

test('旧数据没有 diary 字段也能读', () => {
  const st = S.normalize({ courses: [], exams: [], grades: [] });
  eq(st.diary, []);
});

test('diaryOn 取同一天并优先最近更新', () => {
  const st = S.normalize({ diary: [
    { id: 'a', date: '2026-11-25', body: '一', updatedAt: 10 },
    { id: 'b', date: '2026-11-25', body: '二', updatedAt: 20 },
    { id: 'c', date: '2026-11-24', body: '三', updatedAt: 30 }
  ] });
  eq(S.diaryOn(st, '2026-11-25').map(e => e.id), ['b', 'a']);
  eq(S.diaryOn(st, '2026-11-26').length, 0);
});

test('diaryWords 统计标题加正文的非空白字符', () => {
  eq(S.diaryWords({ title: '今天', body: '写了 一段 话' }), 7);
  eq(S.diaryWords({ title: '', body: '' }), 0);
});

test('连续记录：今天、昨天、前天都有则为 3', () => {
  const d0 = S.startOfDay(new Date());
  const st = S.normalize({ diary: [
    { date: S.isoDate(d0), body: 'x', updatedAt: 3 },
    { date: S.isoDate(S.addDays(d0, -1)), body: 'x', updatedAt: 2 },
    { date: S.isoDate(S.addDays(d0, -2)), body: 'x', updatedAt: 1 }
  ] });
  eq(S.diaryStreak(st), 3);
});

test('今天没写但昨天写了，连续天数从昨天算', () => {
  const d0 = S.startOfDay(new Date());
  const st = S.normalize({ diary: [
    { date: S.isoDate(S.addDays(d0, -1)), body: 'x' },
    { date: S.isoDate(S.addDays(d0, -2)), body: 'x' }
  ] });
  eq(S.diaryStreak(st), 2);
});

test('中间断一天，连续记录归零', () => {
  const d0 = S.startOfDay(new Date());
  const st = S.normalize({ diary: [
    { date: S.isoDate(S.addDays(d0, -2)), body: 'x' }
  ] });
  eq(S.diaryStreak(st), 0);
});

test('写进 localStorage 再读出来，照片与心情都在', () => {
  const st = S.emptyState();
  st.diary.push(S.normalizeDiary({
    id: 'd_round', date: '2026-11-25', title: '往返', body: '照片测试',
    mood: 'excited', photos: [{ src: PHOTO, w: 600, h: 600 }]
  }));
  ok(S.write(st), 'write should succeed');
  const back = S.read();
  eq(back.diary.length, 1);
  eq(back.diary[0].mood, 'excited');
  eq(back.diary[0].photos[0].src, PHOTO);
  eq(back.diary[0].title, '往返');
});

test('示例数据带 5 篇日记，其中 2 篇有照片', () => {
  const demo = S.demoState();
  eq(demo.diary.length, 5);
  eq(demo.diary.filter(e => e.photos.length).length, 2);
  eq(demo.diary[0].date, '2026-11-25');
});

test('日记不会被 normalize 丢掉标题里的中文和换行', () => {
  const body = '第一行\n第二行，带标点。';
  const d = S.normalizeDiary({ date: '2026-11-25', title: '红湖', body });
  eq(d.title, '红湖');
  eq(d.body, body);
});

console.log('\n' + pass + ' passed, ' + fail + ' failed');
if (fail) process.exit(1);
