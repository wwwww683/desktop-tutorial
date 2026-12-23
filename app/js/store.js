/* ==========================================================================
   新大课表 · XJU Schedule
   store.js — 数据模型、持久化、周次与时间工具、示例数据
   经典脚本（非 ES module），供 WebView / file:// 直接加载。
   ========================================================================== */
(function (global) {
  'use strict';

  var XJU = global.XJU || (global.XJU = {});
  var KEY = 'xju_schedule_v1';
  var SCHEMA = 1;

  var WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
  var WEEKDAY_FULL = ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'];
  var DIARY_MOODS = ['happy', 'calm', 'tired', 'sad', 'excited'];
  var MAX_DIARY_PHOTOS = 6;

  /* 新疆大学 2026—2027 学年作息（北京时间）：每天 10 节，无 11—12 节。
     数据来自教务系统公开的 public/SchoolTimetable.show.jsp，可在「设置」里改。 */
  var DEFAULT_PERIODS = [
    { start: '10:00', end: '10:45' },
    { start: '10:55', end: '11:40' },
    { start: '12:05', end: '12:50' },
    { start: '13:00', end: '13:45' },
    { start: '15:30', end: '16:15' },
    { start: '16:25', end: '17:10' },
    { start: '17:35', end: '18:20' },
    { start: '18:30', end: '19:15' },
    { start: '20:00', end: '20:45' },
    { start: '20:55', end: '21:40' }
  ];

  /* 十种课程色，键名存进数据，亮/暗两套色值在渲染时解析。
     色相取自新疆：新大红、沙金、艾德莱斯翠绿/宝蓝/青莲/桃花红、胡杨橙/绿、天山青、墨。 */
  var PALETTE = {
    red:    { light: ['#961E19', '#FBE8E4', '#7C1310'], dark: ['#E4695F', '#3A201D', '#FFC9C0'] },
    gold:   { light: ['#B4822F', '#FAF0DA', '#7E5710'], dark: ['#D8A94F', '#382D1A', '#F5D79A'] },
    green:  { light: ['#2E6B5E', '#E4F1EC', '#1F4E44'], dark: ['#63A892', '#1D302B', '#A9DCCB'] },
    blue:   { light: ['#2F4F7E', '#E6EDF8', '#243C61'], dark: ['#7FA3CC', '#1E2A37', '#BDD6F0'] },
    purple: { light: ['#63406F', '#F2E8F4', '#4C3057'], dark: ['#A585B8', '#2B2233', '#D8C3E4'] },
    teal:   { light: ['#2B6B78', '#E2F0F3', '#215158'], dark: ['#64B0BC', '#1B2E31', '#B4E2E8'] },
    orange: { light: ['#B05E22', '#FCEBDC', '#87451A'], dark: ['#D08A52', '#33251A', '#F3C79B'] },
    plum:   { light: ['#8A3453', '#F8E5EB', '#69263F'], dark: ['#C47894', '#33212A', '#EFBFD0'] },
    olive:  { light: ['#5F652B', '#EFF0DC', '#474C1C'], dark: ['#A8A85E', '#2B2B1D', '#DCDCAB'] },
    ink:    { light: ['#4A4A52', '#ECECEF', '#34343A'], dark: ['#9A9AA6', '#2A2A2E', '#D6D6DC'] }
  };
  var COLOR_KEYS = Object.keys(PALETTE);

  /* ---------------------------------------------------------------- utils */

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function uid(prefix) {
    var rnd;
    try {
      if (global.crypto && global.crypto.getRandomValues) {
        var buf = new Uint32Array(1);
        global.crypto.getRandomValues(buf);
        rnd = buf[0].toString(36);
      }
    } catch (e) { /* ignore */ }
    if (!rnd) rnd = Math.floor(Math.random() * 0xFFFFFFF).toString(36);
    return (prefix || 'id') + '_' + Date.now().toString(36) + rnd;
  }

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function toInt(v, fallback) {
    var n = parseInt(v, 10);
    return isFinite(n) ? n : fallback;
  }

  function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }

  function parseISO(iso) {
    if (!iso) return null;
    var m = String(iso).match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (!m) return null;
    var y = +m[1], mo = +m[2], da = +m[3];
    var d = new Date(y, mo - 1, da);
    if (isNaN(d.getTime())) return null;
    // 防止 2026-13-40 这类日期被 Date 自动进位成“合法”日期
    if (d.getFullYear() !== y || d.getMonth() !== mo - 1 || d.getDate() !== da) return null;
    return d;
  }

  function isoDate(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function startOfDay(d) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }

  function addDays(d, n) {
    var x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    x.setDate(x.getDate() + n);
    return x;
  }

  function fmtMonthDay(d) {
    return (d.getMonth() + 1) + '月' + d.getDate() + '日';
  }

  function fmtMD(d) {
    return pad(d.getMonth() + 1) + '/' + pad(d.getDate());
  }

  function minutesOf(hhmm) {
    var m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})/);
    if (!m) return 0;
    return (+m[1]) * 60 + (+m[2]);
  }

  function hhmmOf(mins) {
    mins = Math.max(0, Math.min(24 * 60, Math.round(mins)));
    if (mins === 24 * 60) return '24:00';
    return pad(Math.floor(mins / 60)) + ':' + pad(mins % 60);
  }

  function addMinutes(hhmm, delta) {
    return hhmmOf(minutesOf(hhmm) + delta);
  }

  function nowMinutes() {
    var d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /* ----------------------------------------------------------- empty state */

  function defaultSettings() {
    return {
      semesterStart: '2026-09-14',
      totalWeeks: 18,
      currentWeek: 0,          // 0 = 自动按日期计算
      reminderLead: 10,
      theme: 'auto',
      showWeekend: true,
      semesterName: '2026—2027 学年 第一学期',
      studentName: '',
      studentNo: '',
      college: '',
      major: '',
      className: '',
      periods: clone(DEFAULT_PERIODS)
    };
  }

  function emptyState() {
    return {
      schema: SCHEMA,
      courses: [],
      exams: [],
      events: [],
      diary: [],
      grades: [],
      gradeMeta: { source: '', updatedAt: null },
      settings: defaultSettings(),
      meta: { updatedAt: null, source: '', demo: false }
    };
  }

  /* ------------------------------------------------------------- normalize */

  function normalizePeriods(list) {
    if (!Array.isArray(list) || !list.length) return clone(DEFAULT_PERIODS);
    var out = list.slice(0, 16).map(function (p) {
      var start = p && /^\d{1,2}:\d{2}$/.test(p.start) ? p.start : '08:00';
      var end = p && /^\d{1,2}:\d{2}$/.test(p.end) ? p.end : addMinutes(start, 45);
      return { start: start, end: end };
    });
    return out.length ? out : clone(DEFAULT_PERIODS);
  }

  function normalizeCourse(raw, index) {
    if (!raw || !raw.name) return null;
    var sessions = [];
    var list = Array.isArray(raw.sessions) ? raw.sessions : [];
    list.forEach(function (s) {
      if (!s) return;
      var day = clamp(toInt(s.day, 1), 1, 7);
      var start = clamp(toInt(s.start, 1), 1, 16);
      var end = clamp(toInt(s.end, start), start, 16);
      var weeks = parseWeeks(s.weeks, 30);
      if (!weeks.length) weeks = rangeWeeks(1, 20);
      sessions.push({
        day: day,
        start: start,
        end: end,
        weeks: weeks,
        room: s.room ? String(s.room).trim() : ''
      });
    });
    if (!sessions.length) return null;
    sessions.sort(function (a, b) { return a.day - b.day || a.start - b.start; });
    return {
      id: raw.id ? String(raw.id) : uid('c'),
      name: String(raw.name).trim(),
      teacher: raw.teacher ? String(raw.teacher).trim() : '',
      room: raw.room ? String(raw.room).trim() : '',
      color: PALETTE[raw.color] ? raw.color : COLOR_KEYS[index % COLOR_KEYS.length],
      note: raw.note ? String(raw.note).trim() : '',
      textbook: raw.textbook ? String(raw.textbook).trim() : '',
      sessions: sessions
    };
  }

  function normalizeExam(raw) {
    if (!raw || !raw.name) return null;
    var date = raw.date ? String(raw.date).slice(0, 10) : '';
    if (!parseISO(date)) return null;
    var start = /^\d{1,2}:\d{2}$/.test(raw.start) ? raw.start : '09:00';
    var end = /^\d{1,2}:\d{2}$/.test(raw.end) ? raw.end : addMinutes(start, 120);
    return {
      id: raw.id ? String(raw.id) : uid('e'),
      name: String(raw.name).trim(),
      date: date,
      start: start,
      end: end,
      room: raw.room ? String(raw.room).trim() : '',
      seat: raw.seat ? String(raw.seat).trim() : '',
      type: raw.type ? String(raw.type).trim() : '考试',
      note: raw.note ? String(raw.note).trim() : ''
    };
  }

  function normalizeHHMM(v, fallback) {
    var m = String(v || '').match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return fallback;
    var h = +m[1], mi = +m[2];
    if (h > 23 || mi > 59) return fallback;
    return pad(h) + ':' + pad(mi);
  }

  /* 个人日程：自己安排的时间段。weeks 为空数组表示「全学期」，
     时间按周几 + 起止 HH:MM 存，冲突判断就是同一天分钟区间是否重叠。 */
  function normalizeEvent(raw, index) {
    if (!raw) return null;
    var title = raw.title ? String(raw.title).trim() : '';
    if (!title) return null;
    var day = clamp(toInt(raw.day, 1), 1, 7);
    var start = normalizeHHMM(raw.start, '19:00');
    var end = normalizeHHMM(raw.end, addMinutes(start, 60));
    if (minutesOf(end) <= minutesOf(start)) end = addMinutes(start, 60);
    return {
      id: raw.id ? String(raw.id) : uid('ev'),
      title: title,
      day: day,
      start: start,
      end: end,
      weeks: parseWeeks(raw.weeks, 30),
      place: raw.place ? String(raw.place).trim() : '',
      note: raw.note ? String(raw.note).trim() : '',
      color: PALETTE[raw.color] ? raw.color : COLOR_KEYS[(index || 0) % COLOR_KEYS.length]
    };
  }

  /* 日记：按真实日期存，一天可以写多篇。标题可省，正文或照片至少有一个。
     照片只接受本机文件或内嵌图片，杜绝把远程地址写进日记后偷偷联网。 */
  function normalizeDiaryPhoto(raw) {
    var src = raw && raw.src ? String(raw.src) : (typeof raw === 'string' ? raw : '');
    if (!/^(data:image\/(jpeg|jpg|png|webp|svg\+xml);base64,|file:\/\/)/i.test(src)) return null;
    if (src.length > 8 * 1024 * 1024) return null;
    var w = toInt(raw && raw.w, 0);
    var h = toInt(raw && raw.h, 0);
    return { src: src, w: w > 0 ? w : 0, h: h > 0 ? h : 0 };
  }

  function normalizeDiary(raw, index) {
    if (!raw) return null;
    var date = raw.date ? String(raw.date).slice(0, 10) : '';
    if (!parseISO(date)) return null;
    var title = raw.title ? String(raw.title).trim() : '';
    var body = raw.body ? String(raw.body).trim() : '';
    if (title.length > 80) title = title.slice(0, 80);
    if (body.length > 20000) body = body.slice(0, 20000);
    var photos = [];
    (Array.isArray(raw.photos) ? raw.photos : []).forEach(function (p) {
      var n = normalizeDiaryPhoto(p);
      if (n && photos.length < MAX_DIARY_PHOTOS) photos.push(n);
    });
    if (!title && !body && !photos.length) return null;
    var now = Date.now();
    var created = toInt(raw.createdAt, 0) || now;
    var updated = toInt(raw.updatedAt, 0) || created;
    var mood = raw.mood ? String(raw.mood) : '';
    if (DIARY_MOODS.indexOf(mood) < 0) mood = 'calm';
    return {
      id: raw.id ? String(raw.id) : uid('d'),
      date: date,
      title: title,
      body: body,
      mood: mood,
      photos: photos,
      createdAt: created,
      updatedAt: updated
    };
  }

  /* 成绩：一门课一条。credit / point 可能是 null（页面没给），score 保留原文
     （教务系统里有「优秀」「合格」「94」三种写法）。 */
  function normalizeGrade(raw) {
    if (!raw) return null;
    var name = raw.name ? String(raw.name).trim() : '';
    if (!name) return null;
    var score = raw.score == null ? '' : String(raw.score).trim();
    var credit = raw.credit == null || raw.credit === '' ? null : Number(raw.credit);
    if (credit != null && (isNaN(credit) || credit < 0)) credit = null;
    var point = raw.point == null || raw.point === '' ? null : Number(raw.point);
    if (point != null && (isNaN(point) || point < 0)) point = null;
    var term = raw.term ? String(raw.term).trim() : '';
    return {
      id: raw.id ? String(raw.id) : uid('g'),
      name: name,
      credit: credit,
      score: score,
      point: point,
      nature: raw.nature ? String(raw.nature).trim() : '',
      term: term,
      note: raw.note ? String(raw.note).trim() : ''
    };
  }

  /** 成绩分档：excellent / good / pass / fail / text（等级制或空） */
  function scoreLevel(score) {
    var s = String(score == null ? '' : score).trim();
    if (!s) return 'text';
    var n = Number(s);
    if (!isNaN(n) && /^-?\d+(\.\d+)?$/.test(s)) {
      if (n >= 90) return 'excellent';
      if (n >= 80) return 'good';
      if (n >= 60) return 'pass';
      return 'fail';
    }
    // 先判不及格：否则「未通过」会被下面的「通过」吃掉
    if (/不及格|不合格|未通过|缺考|旷考|作弊|^D$|^F$/.test(s)) return 'fail';
    if (/优|^A/.test(s)) return 'excellent';
    if (/良|^B/.test(s)) return 'good';
    if (/中|^C|及格|合格|通过/.test(s)) return 'pass';
    return 'text';
  }

  /* 课程绩点：新疆大学《学籍管理规定》第二十六条 ——
     T =（课程成绩 − 50）÷ 10，T < 1 时取 0（即不足 60 分不计绩点，记 0）。
     百分制满分 100 → 5.0，60 分 → 1.0，70 分 → 2.0，85 分 → 3.5。
     等级制成绩按区间下限折算：A（优 90-100）→ 4.0、B（良 80-89）→ 3.0、
     C（中 70-79）→ 2.0、D（合格 60-69）→ 1.0、E（不合格）→ 0。 */
  function coursePoint(score) {
    var s = String(score == null ? '' : score).trim();
    if (!s) return null;
    if (/^-?\d+(\.\d+)?$/.test(s)) {
      var n = Number(s);
      if (isNaN(n)) return null;
      if (n < 60) return 0;
      var t = (n - 50) / 10;
      if (t < 1) return 0;
      return Math.round(Math.min(t, 5) * 100) / 100;
    }
    if (/不及格|不合格|未通过|缺考|旷考|作弊|^E$|^F$/i.test(s)) return 0;
    if (/优|^A$/i.test(s)) return 4.0;
    if (/良|^B$/i.test(s)) return 3.0;
    if (/中|^C$/i.test(s)) return 2.0;
    if (/合格|及格|通过|^D$/i.test(s)) return 1.0;
    return null;
  }

  /* 有 libxju_core.so 时优先用 C 算（同一套口径，native/test/parity.mjs 对拍过）。
   没有就返回 null，调用方继续走 JS。任何异常都当作"没有"，不让它影响页面。 */
  var coreChecked = false;
  var coreBridge = null;

  function nativeStats(list) {
    if (!coreChecked) {
      coreChecked = true;
      try {
        var b = global.AndroidBridge;
        if (b && typeof b.coreAvailable === 'function' && b.coreAvailable() &&
            typeof b.coreStats === 'function') {
          coreBridge = b;
        }
      } catch (e) {
        coreBridge = null;
      }
    }
    if (!coreBridge) return null;
    try {
      var raw = coreBridge.coreStats(JSON.stringify({ grades: list }));
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (!o || o.ok !== true) return null;
      return {
        count: o.count,
        credits: o.credits,
        earned: o.earned,
        weighted: o.weighted,
        gpa: o.gpa,
        pointSum: o.pointSum,
        pointCredit: o.pointCredit,
        failed: o.failed,
        numeric: o.numeric,
        textOnly: o.textOnly
      };
    } catch (e) {
      return null;
    }
  }

  /** 学分 / 已获学分 / 加权平均分 / 学业绩点 / 不及格门数。只统计能算的项。 */
  function gradeStats(grades) {
    var list = Array.isArray(grades) ? grades : [];
    var native = nativeStats(list);
    if (native) return native;
    var credits = 0, earned = 0, weighted = 0, weightedCredit = 0;
    var points = 0, pointCredit = 0, failed = 0, numeric = 0, textOnly = 0;
    list.forEach(function (g) {
      if (!g) return;
      var credit = typeof g.credit === 'number' ? g.credit : 0;
      var level = scoreLevel(g.score);
      var point = typeof g.point === 'number' ? g.point : coursePoint(g.score);
      var raw = String(g.score == null ? '' : g.score).trim();
      credits += credit;
      if (level === 'fail') failed++;
      else if (level === 'text') textOnly++;
      else if (credit > 0) earned += credit;
      if (/^-?\d+(\.\d+)?$/.test(raw)) {
        numeric++;
        var n = Number(raw);
        if (credit > 0) { weighted += n * credit; weightedCredit += credit; }
      }
      if (point != null && credit > 0) {
        points += point * credit;
        pointCredit += credit;
      }
    });
    return {
      count: list.length,
      credits: Math.round(credits * 10) / 10,
      earned: Math.round(earned * 10) / 10,
      weighted: weightedCredit > 0 ? Math.round(weighted / weightedCredit * 10) / 10 : null,
      gpa: pointCredit > 0 ? Math.round(points / pointCredit * 100) / 100 : null,
      pointSum: Math.round(points * 100) / 100,
      pointCredit: Math.round(pointCredit * 10) / 10,
      failed: failed,
      numeric: numeric,
      textOnly: textOnly
    };
  }

  function normalize(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var state = emptyState();
    var s = raw.settings || {};
    var base = state.settings;
    Object.keys(base).forEach(function (k) {
      if (s[k] !== undefined) base[k] = s[k];
    });
    if (!parseISO(base.semesterStart)) base.semesterStart = '2026-09-14';
    base.totalWeeks = clamp(toInt(base.totalWeeks, 18), 1, 30);
    base.currentWeek = clamp(toInt(base.currentWeek, 0), 0, 30);
    if (['auto', 'light', 'dark'].indexOf(base.theme) < 0) base.theme = 'auto';
    base.showWeekend = base.showWeekend !== false;
    base.reminderLead = clamp(toInt(base.reminderLead, 10), 0, 120);
    base.periods = normalizePeriods(base.periods);

    (Array.isArray(raw.courses) ? raw.courses : []).forEach(function (c, i) {
      var n = normalizeCourse(c, i);
      if (n) state.courses.push(n);
    });
    (Array.isArray(raw.exams) ? raw.exams : []).forEach(function (e) {
      var n = normalizeExam(e);
      if (n) state.exams.push(n);
    });
    (Array.isArray(raw.grades) ? raw.grades : []).forEach(function (g) {
      var n = normalizeGrade(g);
      if (n) state.grades.push(n);
    });
    (Array.isArray(raw.events) ? raw.events : []).forEach(function (ev, i) {
      var n = normalizeEvent(ev, i);
      if (n) state.events.push(n);
    });
    (Array.isArray(raw.diary) ? raw.diary : []).forEach(function (entry, i) {
      var n = normalizeDiary(entry, i);
      if (n) state.diary.push(n);
    });
    if (raw.gradeMeta && typeof raw.gradeMeta === 'object') {
      state.gradeMeta = {
        source: raw.gradeMeta.source ? String(raw.gradeMeta.source) : '',
        updatedAt: raw.gradeMeta.updatedAt || null
      };
    }
    state.courses.sort(function (a, b) { return a.name.localeCompare(b.name, 'zh'); });
    state.exams.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : a.start < b.start ? -1 : 1; });
    state.events.sort(function (a, b) {
      return a.day - b.day || minutesOf(a.start) - minutesOf(b.start);
    });
    state.diary.sort(function (a, b) {
      return a.date < b.date ? 1 : a.date > b.date ? -1 : b.updatedAt - a.updatedAt;
    });
    state.meta = {
      updatedAt: raw.meta && raw.meta.updatedAt ? raw.meta.updatedAt : null,
      source: raw.meta && raw.meta.source ? String(raw.meta.source) : '',
      demo: !!(raw.meta && raw.meta.demo)
    };
    return state;
  }

  /* ------------------------------------------------------------ week utils */

  function parseWeeks(input, totalWeeks) {
    if (input == null || input === '') return [];
    if (Array.isArray(input)) {
      var seen = {};
      return input.map(function (n) { return toInt(n, 0); })
        .filter(function (n) { if (n < 1 || n > (totalWeeks || 30) || seen[n]) return false; seen[n] = 1; return true; })
        .sort(function (a, b) { return a - b; });
    }
    if (typeof input === 'number') return input >= 1 ? [input] : [];
    var s = String(input)
      .replace(/[（(]/g, '').replace(/[)）]/g, '')
      .replace(/[，、;；\s]+/g, ',')
      .replace(/第/g, '')
      .replace(/周/g, '')
      .replace(/星期/g, '');
    var out = {};
    s.split(',').forEach(function (tok) {
      if (!tok) return;
      var parity = 0;
      if (/单/.test(tok)) parity = 1;
      else if (/双/.test(tok)) parity = 2;
      tok = tok.replace(/[单双]/g, '');
      var m = tok.match(/^(\d{1,2})\s*[-~至到]\s*(\d{1,2})$/) || tok.match(/^(\d{1,2})$/);
      if (!m) return;
      var a = +m[1];
      var b = m[2] ? +m[2] : a;
      if (a > b) { var t = a; a = b; b = t; }
      a = Math.max(1, a); b = Math.min(totalWeeks || 30, b);
      for (var w = a; w <= b; w++) {
        if (parity === 1 && w % 2 === 0) continue;
        if (parity === 2 && w % 2 === 1) continue;
        out[w] = 1;
      }
    });
    return Object.keys(out).map(Number).sort(function (a, b) { return a - b; });
  }

  function rangeWeeks(a, b) {
    var out = [];
    for (var i = a; i <= b; i++) out.push(i);
    return out;
  }

  function formatWeeks(weeks) {
    if (!weeks || !weeks.length) return '';
    var list = weeks.slice().sort(function (a, b) { return a - b; });
    var parts = [];
    var i = 0;
    while (i < list.length) {
      var j = i;
      while (j + 1 < list.length && list[j + 1] === list[j] + 1) j++;
      if (j - i >= 2) parts.push(list[i] + '-' + list[j]);
      else if (j - i === 1) { parts.push(String(list[i])); parts.push(String(list[j])); }
      else parts.push(String(list[i]));
      i = j + 1;
    }
    return parts.join(',');
  }

  function weeksToRuns(weeks) {
    if (!weeks || !weeks.length) return [];
    var list = weeks.slice().sort(function (a, b) { return a - b; });
    var runs = [];
    var i = 0;
    while (i < list.length) {
      var j = i;
      while (j + 1 < list.length && list[j + 1] === list[j] + 1) j++;
      runs.push({ from: list[i], to: list[j], parity: 0 });
      i = j + 1;
    }
    return runs;
  }

  /* 当前是第几周（1 起）。date 省略则取今天。 */
  function weekOf(state, date) {
    var start = parseISO(state.settings.semesterStart);
    if (!start) return 1;
    var d = startOfDay(date || new Date());
    var diff = Math.floor((d - start) / 86400000);
    return Math.floor(diff / 7) + 1;
  }

  function currentWeek(state) {
    var manual = toInt(state.settings.currentWeek, 0);
    if (manual > 0) return clamp(manual, 1, state.settings.totalWeeks);
    return clamp(weekOf(state), 1, state.settings.totalWeeks);
  }

  function weekDates(state, week) {
    var start = parseISO(state.settings.semesterStart) || new Date();
    var monday = addDays(start, (week - 1) * 7);
    var out = [];
    for (var i = 0; i < 7; i++) out.push(addDays(monday, i));
    return out;
  }

  function weekRangeLabel(state, week) {
    var d = weekDates(state, week);
    if (week === 1) return '第 1 周 · 开学';
    return '第 ' + week + ' 周';
  }

  function todayDayIndex() {
    var js = new Date().getDay(); // 0 周日
    return js === 0 ? 7 : js;
  }

  /* ----------------------------------------------------------- course utils */

  function colorOf(key, theme) {
    var entry = PALETTE[key] || PALETTE.red;
    var arr = theme === 'dark' ? entry.dark : entry.light;
    return { bar: arr[0], bg: arr[1], fg: arr[2] };
  }

  function periodAt(state, idx) {
    return state.settings.periods[idx - 1] || { start: '08:00', end: '08:45' };
  }

  function sessionTime(state, session) {
    var a = periodAt(state, session.start);
    var b = periodAt(state, session.end);
    return { start: a.start, end: b.end, label: a.start + '–' + b.end };
  }

  function courseRunsOn(course, week) {
    return course.sessions.some(function (s) { return s.weeks.indexOf(week) >= 0; });
  }

  /* 把某一周的课程展开成网格槽位；同一天同一节次的重叠课用 lane 标出并排。 */
  function layoutWeek(state, week) {
    var days = [[], [], [], [], [], [], []];
    state.courses.forEach(function (course) {
      course.sessions.forEach(function (s) {
        if (s.weeks.indexOf(week) < 0) return;
        days[s.day - 1].push({
          course: course,
          session: s,
          start: s.start,
          end: s.end
        });
      });
    });
    days.forEach(function (list) {
      list.sort(function (a, b) { return a.start - b.start || b.end - a.end; });
      // 计算重叠簇与 lane
      var cluster = [];
      var clusterEnd = 0;
      var flush = function () {
        if (!cluster.length) return;
        // 簇内按开始时间贪心分配 lane（允许同一 lane 上下相接）
        var laneEnds = [];
        cluster.forEach(function (item) {
          var lane = 0;
          // 节次是闭区间：上一门课到第 2 节、下一门从第 2 节开始也算重叠
          while (lane < laneEnds.length && laneEnds[lane] >= item.start) lane++;
          item.lane = lane;
          laneEnds[lane] = item.end;
        });
        var lanes = laneEnds.length || 1;
        cluster.forEach(function (item) {
          item.lanes = lanes;
          item.clusterStart = cluster[0].start;
        });
        cluster = [];
      };
      list.forEach(function (item) {
        if (!cluster.length || item.start <= clusterEnd) {
          cluster.push(item);
          clusterEnd = Math.max(clusterEnd, item.end);
        } else {
          flush();
          cluster = [item];
          clusterEnd = item.end;
        }
      });
      flush();
    });
    return days;
  }

  function activeSessionNow(state, course, nowDay, nowMin) {
    return course.sessions.some(function (s) {
      if (s.day !== nowDay) return false;
      var t = sessionTime(state, s);
      return nowMin >= minutesOf(t.start) && nowMin < minutesOf(t.end);
    });
  }

  /* 下一节课：优先今天稍后，其次未来 7 天；返回 {course, session, date, startsIn} */
  function nextCourse(state, week, now) {
    now = now || new Date();
    var today = todayDayIndex();
    var nowMin = now.getHours() * 60 + now.getMinutes();
    var candidates = [];
    for (var offset = 0; offset <= 7; offset++) {
      var dayIdx = ((today - 1 + offset) % 7) + 1;
      var w = week;
      if (offset > 0) {
        // 跨周
        var d = addDays(now, offset);
        w = weekOf(state, d);
      }
      state.courses.forEach(function (course) {
        course.sessions.forEach(function (s) {
          if (s.day !== dayIdx || s.weeks.indexOf(w) < 0) return;
          var t = sessionTime(state, s);
          var startMin = minutesOf(t.start);
          if (offset === 0 && startMin <= nowMin) return;
          candidates.push({ course: course, session: s, dayOffset: offset, week: w, startMin: startMin, date: addDays(now, offset), time: t });
        });
      });
      if (candidates.length) break;
    }
    candidates.sort(function (a, b) { return a.startMin - b.startMin; });
    return candidates[0] || null;
  }

  /* --------------------------------------------------------- personal plan */

  function eventRunsOn(state, event, week) {
    var total = state.settings.totalWeeks || 18;
    if (!event || week < 1 || week > total) return false;
    if (!event.weeks || !event.weeks.length) return true;   // 空 = 全学期
    return event.weeks.indexOf(week) >= 0;
  }

  function eventsOn(state, week, day) {
    return state.events.filter(function (ev) {
      return ev.day === day && eventRunsOn(state, ev, week);
    }).sort(function (a, b) { return minutesOf(a.start) - minutesOf(b.start); });
  }

  /** 一条个人安排和哪些课程时段冲突；周次取交集，按开始时间排序。 */
  function eventConflicts(state, event) {
    var out = [];
    if (!event) return out;
    var start = minutesOf(event.start), end = minutesOf(event.end);
    state.courses.forEach(function (course) {
      course.sessions.forEach(function (s) {
        if (s.day !== event.day) return;
        var t = sessionTime(state, s);
        var cs = minutesOf(t.start), ce = minutesOf(t.end);
        if (start >= ce || end <= cs) return;    // 首尾相接不算冲突
        var weeks = s.weeks.filter(function (w) { return eventRunsOn(state, event, w); });
        if (!weeks.length) return;
        out.push({ course: course, session: s, weeks: weeks, time: t });
      });
    });
    out.sort(function (a, b) { return minutesOf(a.time.start) - minutesOf(b.time.start); });
    return out;
  }

  /** 某一周每天要展示的内容：课程 + 个人安排，按时间排序并互相标注冲突。 */
  function weekAgenda(state, week) {
    var days = [[], [], [], [], [], [], []];
    layoutWeek(state, week).forEach(function (list, di) {
      list.forEach(function (it) {
        var t = sessionTime(state, it.session);
        days[di].push({
          type: 'course',
          course: it.course,
          session: it.session,
          startMin: minutesOf(t.start),
          endMin: minutesOf(t.end),
          time: t,
          room: it.session.room || it.course.room || '',
          colorKey: it.course.color,
          week: week
        });
      });
    });
    state.events.forEach(function (ev) {
      if (!eventRunsOn(state, ev, week)) return;
      days[ev.day - 1].push({
        type: 'event',
        event: ev,
        startMin: minutesOf(ev.start),
        endMin: minutesOf(ev.end),
        time: { start: ev.start, end: ev.end, label: ev.start + '–' + ev.end },
        room: ev.place || '',
        colorKey: ev.color,
        conflicts: [],
        week: week
      });
    });
    days.forEach(function (list) {
      list.sort(function (a, b) {
        return a.startMin - b.startMin || (a.type === 'course' ? -1 : 1);
      });
      list.forEach(function (item) {
        if (item.type !== 'event') return;
        list.forEach(function (other) {
          if (other.type !== 'course') return;
          if (item.startMin >= other.endMin || item.endMin <= other.startMin) return;
          item.conflicts.push({ course: other.course, session: other.session, time: other.time });
          other.conflict = true;
        });
      });
    });
    return days;
  }

  /* --------------------------------------------------------------- diary */

  function diaryOn(state, date) {
    return (state.diary || []).filter(function (e) { return e.date === date; })
      .sort(function (a, b) { return b.updatedAt - a.updatedAt; });
  }

  function diaryStreak(state) {
    var byDate = {};
    (state.diary || []).forEach(function (e) { byDate[e.date] = 1; });
    var d = startOfDay(new Date());
    var today = isoDate(d);
    if (!byDate[today]) d = addDays(d, -1);
    var n = 0;
    while (byDate[isoDate(d)]) {
      n++;
      d = addDays(d, -1);
    }
    return n;
  }

  function diaryWords(entry) {
    var s = ((entry && entry.title) || '') + ((entry && entry.body) || '');
    return s.replace(/\s+/g, '').length;
  }

  /* --------------------------------------------------------------- persist */

  function read() {
    try {
      var raw = global.localStorage.getItem(KEY);
      if (!raw) return null;
      return normalize(JSON.parse(raw));
    } catch (e) {
      return null;
    }
  }

  function write(state) {
    try {
      state.meta.updatedAt = Date.now();
      global.localStorage.setItem(KEY, JSON.stringify(state));
      return true;
    } catch (e) {
      return false;
    }
  }

  function clear() {
    try { global.localStorage.removeItem(KEY); } catch (e) { /* ignore */ }
  }

  /* ------------------------------------------------------------- demo data */

  function demoState() {
    var state = emptyState();
    state.settings.semesterName = '2026—2027 学年 第一学期';
    state.settings.studentName = '王同学';
    state.settings.major = '金属材料工程';
    state.settings.className = '材料 26-1 班';
    state.settings.college = '材料科学与工程学院';

    var C = function (name, teacher, room, color, sessions, note) {
      return normalizeCourse({ name: name, teacher: teacher, room: room, color: color, sessions: sessions, note: note }, 0);
    };
    state.courses = [
      C('高等数学（A）1', '张建国', '1 号教学楼 A201', 'red', [
        { day: 1, start: 1, end: 2, weeks: rangeWeeks(1, 16), room: 'A201' },
        { day: 3, start: 3, end: 4, weeks: rangeWeeks(1, 16), room: 'A201' },
        { day: 5, start: 1, end: 2, weeks: rangeWeeks(1, 16), room: 'A201' }
      ], '期末闭卷，平时分 30%'),
      C('大学英语（一）', '李雪', '2 号教学楼 B305', 'blue', [
        { day: 2, start: 3, end: 4, weeks: rangeWeeks(1, 16), room: 'B305' },
        { day: 4, start: 1, end: 2, weeks: rangeWeeks(1, 16), room: 'B305' }
      ], '需带耳机，四级听力同步训练'),
      C('大学物理', '刘志远', '理科楼 C102', 'teal', [
        { day: 1, start: 5, end: 6, weeks: rangeWeeks(1, 16), room: 'C102' },
        { day: 4, start: 5, end: 6, weeks: rangeWeeks(2, 16), room: 'C102' }
      ]),
      C('工程制图', '陈立', '工程训练中心 204', 'orange', [
        { day: 2, start: 5, end: 6, weeks: rangeWeeks(1, 14), room: '204' },
        { day: 5, start: 3, end: 4, weeks: rangeWeeks(1, 14), room: '204' }
      ], '带 A3 图板、丁字尺'),
      C('无机化学', '古丽娜', '化学楼 D301', 'green', [
        { day: 3, start: 5, end: 6, weeks: rangeWeeks(1, 16), room: 'D301' },
        { day: 5, start: 5, end: 6, weeks: rangeWeeks(2, 16), room: 'D301' }
      ]),
      C('思想道德与法治', '王海燕', '文科楼 401', 'plum', [
        { day: 2, start: 7, end: 8, weeks: rangeWeeks(1, 12), room: '401' }
      ]),
      C('体育（一）', '艾力', '北校区田径场', 'olive', [
        { day: 3, start: 7, end: 8, weeks: rangeWeeks(1, 16), room: '田径场' }
      ], '穿运动鞋，第一周集合点在南门'),
      C('材料科学导论', '赵明', '材料楼 E105', 'gold', [
        { day: 4, start: 7, end: 8, weeks: rangeWeeks(1, 12), room: 'E105' }
      ]),
      C('大学计算机基础', '孙倩', '计算机楼 302', 'purple', [
        { day: 5, start: 7, end: 8, weeks: rangeWeeks(1, 12), room: '302' }
      ]),
      C('军事理论', '马强', '文科楼 201', 'ink', [
        { day: 1, start: 9, end: 10, weeks: rangeWeeks(1, 8), room: '201' }
      ]),
      C('心理健康教育', '周敏', '文科楼 305', 'gold', [
        { day: 3, start: 9, end: 10, weeks: rangeWeeks(1, 8), room: '305' }
      ]),
      C('形势与政策', '王海燕', '文科楼 401', 'red', [
        { day: 2, start: 9, end: 10, weeks: rangeWeeks(9, 16), room: '401' }
      ], '每学期 4 次专题课')
    ];
    // 让色板错开
    state.courses.forEach(function (c, i) { c.color = COLOR_KEYS[i % COLOR_KEYS.length]; });

    state.exams = [
      normalizeExam({ name: '高等数学（A）1', date: '2026-12-28', start: '09:00', end: '11:00', room: '1 号教学楼 A201', seat: '12', type: '考试', note: '闭卷，带学生证' }),
      normalizeExam({ name: '大学英语（一）', date: '2026-12-30', start: '14:30', end: '16:30', room: '2 号教学楼 B305', seat: '08', type: '考试', note: '含听力' }),
      normalizeExam({ name: '大学物理', date: '2027-01-04', start: '09:00', end: '11:00', room: '理科楼 C102', seat: '21', type: '考试', note: '闭卷，可带计算器' }),
      normalizeExam({ name: '工程制图', date: '2027-01-06', start: '14:30', end: '16:30', room: '工程训练中心 204', seat: '15', type: '考试', note: '带绘图工具' }),
      normalizeExam({ name: '无机化学', date: '2027-01-08', start: '09:00', end: '11:00', room: '化学楼 D301', seat: '07', type: '考试', note: '闭卷' }),
      normalizeExam({ name: '思想道德与法治', date: '2027-01-11', start: '14:30', end: '16:30', room: '文科楼 401', seat: '33', type: '考试', note: '开卷，可带教材' })
    ].filter(Boolean);

    // 绩点统一按新大规则由分数换算（不写死），等级制按区间下限折算。
    state.grades = [
      ['高等数学（预科）', 5, '88', null, '必修', '2025—2026 学年 第二学期'],
      ['大学英语（预备级）', 4, '91', null, '必修', '2025—2026 学年 第二学期'],
      ['无机化学实验', 1.5, '优秀', null, '必修', '2025—2026 学年 第二学期'],
      ['材料科学与工程导论', 2, '84', null, '必修', '2025—2026 学年 第二学期'],
      ['体育（预科）', 1, '合格', null, '必修', '2025—2026 学年 第二学期'],
      ['军事技能训练', 2, '92', null, '必修', '2025—2026 学年 第二学期']
    ].map(function (r) {
      return normalizeGrade({ name: r[0], credit: r[1], score: r[2], point: r[3], nature: r[4], term: r[5] });
    }).filter(Boolean);
    state.gradeMeta = { source: 'demo', updatedAt: Date.now() };

    var E = function (title, day, start, end, weeks, place, color) {
      return normalizeEvent({ title: title, day: day, start: start, end: end, weeks: weeks, place: place, color: color }, 0);
    };
    // 特意留了两处和课程重叠的安排（周二、周四 18:00 跑步），用来看冲突提示
    state.events = [
      E('晨读英语', 1, '09:00', '09:50', rangeWeeks(1, 16), '宿舍', 'gold'),
      E('自习 · 高数作业', 1, '20:00', '21:40', rangeWeeks(1, 16), '图书馆 3 楼', 'blue'),
      E('跑步', 2, '18:00', '19:00', rangeWeeks(1, 16), '北校区田径场', 'green'),
      E('自习 · 四级听力', 3, '20:00', '21:30', rangeWeeks(1, 16), '图书馆 2 楼', 'purple'),
      E('跑步', 4, '18:00', '19:00', rangeWeeks(1, 16), '北校区田径场', 'green'),
      E('社团例会', 6, '15:00', '17:00', rangeWeeks(1, 16), '学生活动中心 201', 'orange'),
      E('四级听力训练', 7, '10:00', '11:30', rangeWeeks(1, 16), '宿舍', 'red')
    ].filter(Boolean);

    // 日记示例，两张插画直接内嵌，离线也能看
    var D = function (date, title, body, mood, hour, photos) {
      return normalizeDiary({
        date: date, title: title, body: body, mood: mood,
        createdAt: new Date(date + 'T' + hour + ':00').getTime(),
        updatedAt: new Date(date + 'T' + hour + ':00').getTime(),
        photos: photos || []
      }, 0);
    };
    state.diary = [
      D('2026-11-25', '高数课上的小窗', '今天讲到极限，老师在黑板上画了无穷小的箭头，我盯着窗外那排白杨发了两分钟呆。中午在红湖食堂吃了抓饭，羊肉给得很实在。', 'tired', '22:00', [{ src: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI2MDAiIGhlaWdodD0iNjAwIiB2aWV3Qm94PSIwIDAgNjAwIDYwMCI+CjxkZWZzPgo8bGluZWFyR3JhZGllbnQgaWQ9InNreSIgeDE9IjAiIHkxPSIwIiB4Mj0iMCIgeTI9IjEiPjxzdG9wIG9mZnNldD0iMCIgc3RvcC1jb2xvcj0iI0Y5RDlBMCIvPjxzdG9wIG9mZnNldD0iLjU1IiBzdG9wLWNvbG9yPSIjRUZCMjdBIi8+PHN0b3Agb2Zmc2V0PSIxIiBzdG9wLWNvbG9yPSIjRDk3QzYzIi8+PC9saW5lYXJHcmFkaWVudD4KPGxpbmVhckdyYWRpZW50IGlkPSJ3YXRlciIgeDE9IjAiIHkxPSIwIiB4Mj0iMCIgeTI9IjEiPjxzdG9wIG9mZnNldD0iMCIgc3RvcC1jb2xvcj0iI0M5Nzg2MyIvPjxzdG9wIG9mZnNldD0iMSIgc3RvcC1jb2xvcj0iIzVFNEE1MCIvPjwvbGluZWFyR3JhZGllbnQ+CjwvZGVmcz4KPHJlY3Qgd2lkdGg9IjYwMCIgaGVpZ2h0PSI2MDAiIGZpbGw9InVybCgjc2t5KSIvPgo8Y2lyY2xlIGN4PSI0MjAiIGN5PSIxOTAiIHI9IjU4IiBmaWxsPSIjRkZFOUI4IiBvcGFjaXR5PSIuOTUiLz4KPHBhdGggZD0iTTAgMzMwIDgwIDI1MCAxNTAgMzAwIDIzMCAyMTAgMzIwIDMwMCAzOTAgMjQwIDQ3MCAzMDUgNTQwIDI2MCA2MDAgMzE1VjM4MEgwWiIgZmlsbD0iIzZFNEY1MiIvPgo8cGF0aCBkPSJNMCAzNTUgOTAgMzAwIDE3MCAzNDAgMjUwIDI3NSAzNDAgMzQ1IDQxMCAzMDAgNTAwIDM1MCA1NjAgMzIwIDYwMCAzNDVWMzkwSDBaIiBmaWxsPSIjNEMzQjQ0Ii8+CjxwYXRoIGQ9Ik0yMDUgMjUwIDIzMCAyMTAgMjU4IDI1MiAyNDAgMjQ2IDIzMCAyNjIgMjE4IDI0NVoiIGZpbGw9IiNGNEU3REIiIG9wYWNpdHk9Ii45Ii8+CjxwYXRoIGQ9Ik0zMDAgMjkwIDMyMCAzMDAgMzM4IDI4NSAzMzAgMzEyIDMxMiAzMDZaIiBmaWxsPSIjRjRFN0RCIiBvcGFjaXR5PSIuNyIvPgo8cmVjdCB5PSIzODAiIHdpZHRoPSI2MDAiIGhlaWdodD0iMjIwIiBmaWxsPSJ1cmwoI3dhdGVyKSIvPgo8cGF0aCBkPSJNMCA0MjBoNjAwTTAgNDcwaDYwME0wIDUyNWg2MDAiIHN0cm9rZT0iI0YzQzc5QyIgc3Ryb2tlLW9wYWNpdHk9Ii4xOCIgc3Ryb2tlLXdpZHRoPSIzIi8+CjxnIGZpbGw9IiMyRTJBMzIiPjxwYXRoIGQ9Ik02MCA2MDBjMC03MCA4LTE0MCAxNi0xOTAgMi0xNCA2LTE0IDggMCA4IDUwIDE2IDEyMCAxNiAxOTBaIi8+PHBhdGggZD0iTTU0MCA2MDBjMC02MCA2LTEyMCAxMi0xNjAgMi0xMiA1LTEyIDcgMCA2IDQwIDEyIDEwMCAxMiAxNjBaIi8+PC9nPgo8ZyBzdHJva2U9IiMzQjM1NDAiIHN0cm9rZS13aWR0aD0iMyIgZmlsbD0ibm9uZSIgb3BhY2l0eT0iLjgiPjxwYXRoIGQ9Ik0xMjAgMTIwcTEyLTEwIDI0IDBNMTU4IDEwMHExMC04IDIwIDAiLz48L2c+Cjwvc3ZnPg==', w: 600, h: 600 }]),
      D('2026-11-24', '材料科学导论第一次听懂', '老师讲面心立方和体心立方，我突然想起高中化学的晶胞图。原来金属材料工程，真的是从原子怎么排列开始理解世界的。', 'excited', '22:00'),
      D('2026-11-23', '红湖边的风', '周末和室友绕着红湖走了一圈，风有点凉，天山的雪线看得很清楚。回来路上买了个烤包子，烫手，站在路边吃完才回宿舍。', 'happy', '22:00', [{ src: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI2MDAiIGhlaWdodD0iNjAwIiB2aWV3Qm94PSIwIDAgNjAwIDYwMCI+CjxkZWZzPjxsaW5lYXJHcmFkaWVudCBpZD0id2FsbCIgeDE9IjAiIHkxPSIwIiB4Mj0iMSIgeTI9IjEiPjxzdG9wIG9mZnNldD0iMCIgc3RvcC1jb2xvcj0iI0Y2RUVFMiIvPjxzdG9wIG9mZnNldD0iMSIgc3RvcC1jb2xvcj0iI0U4RDhDMiIvPjwvbGluZWFyR3JhZGllbnQ+CjxsaW5lYXJHcmFkaWVudCBpZD0ibGlnaHQiIHgxPSIwIiB5MT0iMCIgeDI9IjAiIHkyPSIxIj48c3RvcCBvZmZzZXQ9IjAiIHN0b3AtY29sb3I9IiNGRkY2RTIiLz48c3RvcCBvZmZzZXQ9IjEiIHN0b3AtY29sb3I9IiNGQkUzQjgiLz48L2xpbmVhckdyYWRpZW50PjwvZGVmcz4KPHJlY3Qgd2lkdGg9IjYwMCIgaGVpZ2h0PSI2MDAiIGZpbGw9InVybCgjd2FsbCkiLz4KPHJlY3QgeD0iNzAiIHk9IjYwIiB3aWR0aD0iMjUwIiBoZWlnaHQ9IjMwMCIgcng9IjEwIiBmaWxsPSJ1cmwoI2xpZ2h0KSIgc3Ryb2tlPSIjRDlDM0E2IiBzdHJva2Utd2lkdGg9IjgiLz4KPHBhdGggZD0iTTE5NSA2MHYzMDBNNzAgMjEwaDI1MCIgc3Ryb2tlPSIjRDlDM0E2IiBzdHJva2Utd2lkdGg9IjgiLz4KPHJlY3QgeD0iMCIgeT0iNDQwIiB3aWR0aD0iNjAwIiBoZWlnaHQ9IjE2MCIgZmlsbD0iI0I5OEE1QyIvPgo8cmVjdCB4PSIwIiB5PSI0NDAiIHdpZHRoPSI2MDAiIGhlaWdodD0iMTAiIGZpbGw9IiNEM0E1NzMiLz4KPGcgdHJhbnNmb3JtPSJyb3RhdGUoLTcgMzAwIDQ3MCkiPjxyZWN0IHg9IjE1MCIgeT0iMzgwIiB3aWR0aD0iMzAwIiBoZWlnaHQ9IjE5MCIgcng9IjgiIGZpbGw9IiNGRkZERjciIHN0cm9rZT0iI0Q4Q0JCOCIvPjxwYXRoIGQ9Ik0xODAgNDI1aDI0ME0xODAgNDU1aDI0ME0xODAgNDg1aDE4MCIgc3Ryb2tlPSIjRDlDREJEIiBzdHJva2Utd2lkdGg9IjYiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPjxwYXRoIGQ9Ik0xOTAgNDA1aDkwIiBzdHJva2U9IiM5NjFFMTkiIHN0cm9rZS13aWR0aD0iNyIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+PC9nPgo8cmVjdCB4PSI0MzAiIHk9IjM3OCIgd2lkdGg9Ijg2IiBoZWlnaHQ9Ijg4IiByeD0iMTIiIGZpbGw9IiM5NjFFMTkiLz48cGF0aCBkPSJNNTE2IDQwMmMzMCAwIDMwIDQ4IDAgNDgiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzk2MUUxOSIgc3Ryb2tlLXdpZHRoPSIxMiIvPjxwYXRoIGQ9Ik00NDggMzY2cTEwLTIyIDAtNDBNNDc0IDM2NnExMC0yMiAwLTQwIiBzdHJva2U9IiNFOUQ2QkUiIHN0cm9rZS13aWR0aD0iNiIgZmlsbD0ibm9uZSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CjxnIHRyYW5zZm9ybT0icm90YXRlKDE4IDM4MCA0MjApIj48cmVjdCB4PSIzNjAiIHk9IjI1MCIgd2lkdGg9IjE4IiBoZWlnaHQ9IjE5MCIgcng9IjkiIGZpbGw9IiMzQTNCNDQiLz48cGF0aCBkPSJNMzYwIDQ0MGgxOGwtOSAyMloiIGZpbGw9IiNFOEM5QTAiLz48L2c+CjxyZWN0IHg9IjEyMCIgeT0iMTMwIiB3aWR0aD0iMTIwIiBoZWlnaHQ9IjgwIiByeD0iNiIgZmlsbD0iI0Y1RjdGQSIgb3BhY2l0eT0iLjY1Ii8+PGNpcmNsZSBjeD0iMTUwIiBjeT0iMTU1IiByPSI5IiBmaWxsPSIjRDlBNjRBIiBvcGFjaXR5PSIuNyIvPjxwYXRoIGQ9Ik0xMzAgMTk1aDEwMCIgc3Ryb2tlPSIjQzlCOUEyIiBzdHJva2Utd2lkdGg9IjQiLz4KPC9zdmc+', w: 600, h: 600 }]),
      D('2026-11-21', '第一次画零件图', '工程制图课要画一个简单的轴套。铅笔削了三次，橡皮擦得纸都起毛了，最后尺寸还是差了一点。老师说不急，先把线画直。', 'calm', '21:40'),
      D('2026-11-10', '写给三个月后的自己', '四级还有一个月。今天开始每天背 30 个词，晚上听一套听力。目标不高，先把四级过了，再去想雅思和香港的学校。', 'excited', '22:00')
    ].filter(Boolean);

    state.meta = { updatedAt: Date.now(), source: 'demo', demo: true };
    return state;
  }

  /* --------------------------------------------------------------- exports */

  XJU.Store = {
    KEY: KEY,
    SCHEMA: SCHEMA,
    WEEKDAYS: WEEKDAYS,
    WEEKDAY_FULL: WEEKDAY_FULL,
    DEFAULT_PERIODS: DEFAULT_PERIODS,
    PALETTE: PALETTE,
    COLOR_KEYS: COLOR_KEYS,

    emptyState: emptyState,
    demoState: demoState,
    normalize: normalize,
    normalizeGrade: normalizeGrade,
    normalizeEvent: normalizeEvent,
    gradeStats: gradeStats,
    scoreLevel: scoreLevel,
    coursePoint: coursePoint,
    read: read,
    write: write,
    clear: clear,
    uid: uid,
    clone: clone,

    parseWeeks: parseWeeks,
    formatWeeks: formatWeeks,
    rangeWeeks: rangeWeeks,
    weeksToRuns: weeksToRuns,

    parseISO: parseISO,
    isoDate: isoDate,
    startOfDay: startOfDay,
    addDays: addDays,
    fmtMonthDay: fmtMonthDay,
    fmtMD: fmtMD,

    minutesOf: minutesOf,
    hhmmOf: hhmmOf,
    addMinutes: addMinutes,
    nowMinutes: nowMinutes,

    weekOf: weekOf,
    currentWeek: currentWeek,
    weekDates: weekDates,
    weekRangeLabel: weekRangeLabel,
    todayDayIndex: todayDayIndex,

    colorOf: colorOf,
    periodAt: periodAt,
    sessionTime: sessionTime,
    courseRunsOn: courseRunsOn,
    layoutWeek: layoutWeek,
    activeSessionNow: activeSessionNow,
    nextCourse: nextCourse,
    eventRunsOn: eventRunsOn,
    eventsOn: eventsOn,
    eventConflicts: eventConflicts,
    weekAgenda: weekAgenda,

    DIARY_MOODS: DIARY_MOODS,
    MAX_DIARY_PHOTOS: MAX_DIARY_PHOTOS,
    normalizeDiary: normalizeDiary,
    diaryOn: diaryOn,
    diaryStreak: diaryStreak,
    diaryWords: diaryWords,

    escapeHtml: escapeHtml
  };
})(window);
