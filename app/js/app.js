/* ==========================================================================
   新大课表 · XJU Schedule
   app.js — 渲染、交互、导入、设置、原生桥接
   ES5 语法，保证旧版 Android WebView 也能跑。
   ========================================================================== */

/* 低端机降级：大面积 backdrop-filter 在 4GB 内存或小核机上会掉帧，
   直接退化为实色底栏/顶栏，动画同步降级。桌面与高端机不受影响。 */
(function () {
  'use strict';
  var mem = navigator.deviceMemory || 8;
  var cores = navigator.hardwareConcurrency || 8;
  var touch = (navigator.maxTouchPoints || 0) > 0;
  if (mem <= 4 || (touch && cores <= 4)) document.documentElement.classList.add('is-lite');
})();

/* COUNTDOWN_MODULE_START — 独立本地数据模块，不改动课表 Store。 */
(function (global) {
  'use strict';

  var XJU = global.XJU || (global.XJU = {});
  var KEY = 'xju_countdowns_v1';
  var GOV_URL = 'https://www.gov.cn/zhengce/content/202611/content_7085101.htm';
  var CET_URL = 'https://cet-kw.neea.edu.cn/';
  var XJ_HOLIDAY_URL = 'https://www.xinjiang.gov.cn/xinjiang/tzgg/202512/aaece21b6906443e8d50b981070764a8.shtml';
  var VERIFIED = '2026-11-26';
  var lastError = '';
  var CATEGORIES = { exam: '考试', vacation: '假期', holiday: '节日', custom: '自定义' };
  var DEFAULTS = [
    { id: 'cet-2026-12', title: '大学英语四级（CET‑4）', category: 'exam', start: '2026-12-12', end: '2026-12-12', note: '笔试 9:00–11:20；12月1日9时起可打印准考证，场次以本人准考证为准。', sourceName: '教育部教育考试院', sourceURL: CET_URL, verifiedAt: VERIFIED, custom: false, pinned: true },
    { id: 'holiday-2027-newyear', title: '元旦假期', category: 'holiday', start: '2027-01-01', end: '2027-01-03', note: '1月1日至3日放假，共3天。', sourceName: '国务院办公厅', sourceURL: GOV_URL, verifiedAt: VERIFIED, custom: false },
    { id: 'holiday-2027-spring', title: '春节假期', category: 'holiday', start: '2027-02-05', end: '2027-02-13', note: '2月5日至13日放假调休，共9天；1月31日、2月14日上班。', sourceName: '国务院办公厅', sourceURL: GOV_URL, verifiedAt: VERIFIED, custom: false },
    { id: 'holiday-2027-qingming', title: '清明节假期', category: 'holiday', start: '2027-04-03', end: '2027-04-05', note: '4月3日至5日放假，共3天。', sourceName: '国务院办公厅', sourceURL: GOV_URL, verifiedAt: VERIFIED, custom: false },
    { id: 'holiday-2027-labor', title: '劳动节假期', category: 'holiday', start: '2027-05-01', end: '2027-05-05', note: '5月1日至5日放假调休，共5天；5月8日上班。', sourceName: '国务院办公厅', sourceURL: GOV_URL, verifiedAt: VERIFIED, custom: false },
    { id: 'holiday-2027-dragon', title: '端午节假期', category: 'holiday', start: '2027-06-09', end: '2027-06-09', note: '6月9日放假，共1天。', sourceName: '国务院办公厅', sourceURL: GOV_URL, verifiedAt: VERIFIED, custom: false },
    { id: 'holiday-2027-midautumn', title: '中秋节假期', category: 'holiday', start: '2027-09-15', end: '2027-09-15', note: '9月15日放假，共1天。', sourceName: '国务院办公厅', sourceURL: GOV_URL, verifiedAt: VERIFIED, custom: false },
    { id: 'holiday-2027-national', title: '国庆节假期', category: 'holiday', start: '2027-10-01', end: '2027-10-07', note: '10月1日至7日放假调休，共7天；9月26日、10月9日上班。', sourceName: '国务院办公厅', sourceURL: GOV_URL, verifiedAt: VERIFIED, custom: false },
    { id: 'holiday-2026-eid-fitr', title: '肉孜节假期', category: 'holiday', start: '2026-03-20', end: '2026-03-22', note: '3月21日为肉孜节，3月20日至22日放假，共3天。', sourceName: '新疆维吾尔自治区人民政府', sourceURL: XJ_HOLIDAY_URL, verifiedAt: VERIFIED, custom: false },
    { id: 'holiday-2026-eid-adha', title: '古尔邦节假期', category: 'holiday', start: '2026-05-27', end: '2026-05-31', note: '5月27日为古尔邦节，5月27日至31日放假，共5天。', sourceName: '新疆维吾尔自治区人民政府', sourceURL: XJ_HOLIDAY_URL, verifiedAt: VERIFIED, custom: false }
  ];

  function clone(value) { return JSON.parse(JSON.stringify(value)); }
  function text(value) { return value === null || value === undefined ? '' : String(value).trim(); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function parts(iso) {
    var m = text(iso).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3];
    var date = new Date(y, mo - 1, d);
    if (isNaN(date.getTime()) || date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null;
    return { y: y, m: mo, d: d };
  }
  function isoDate(date) {
    if (typeof date === 'string') return parts(date) ? date : '';
    if (!date || isNaN(date.getTime())) return '';
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
  }
  function daysBetween(a, b) {
    var pa = parts(a), pb = parts(b);
    if (!pa || !pb) return null;
    return Math.round((Date.UTC(pb.y, pb.m - 1, pb.d) - Date.UTC(pa.y, pa.m - 1, pa.d)) / 86400000);
  }
  function uid() {
    return 'cd_' + Date.now().toString(36) + '_' + Math.floor(Math.random() * 0xFFFFFF).toString(36);
  }
  function safeURL(value) {
    var url = text(value);
    if (!url) return '';
    if (XJU.Security) return XJU.Security.safeHttpURL(url) ? url : '';
    return /^https?:\/\//i.test(url) ? url : '';
  }
  function normalize(input, isCustom) {
    input = input || {};
    var title = text(input.title);
    var start = text(input.start);
    var end = text(input.end) || start;
    var category = text(input.category) || 'custom';
    var sourceURL = text(input.sourceURL);
    if (!title) return { ok: false, error: '请填写日子名称' };
    if (title.length > 40) return { ok: false, error: '名称最多 40 个字' };
    if (!parts(start)) return { ok: false, error: '开始日期格式不正确' };
    if (!parts(end)) return { ok: false, error: '结束日期格式不正确' };
    if (daysBetween(start, end) < 0) return { ok: false, error: '结束日期不能早于开始日期' };
    if (!CATEGORIES[category]) category = 'custom';
    if (sourceURL && !safeURL(sourceURL)) return { ok: false, error: '来源链接需以 http:// 或 https:// 开头' };
    if (text(input.note).length > 200) return { ok: false, error: '备注最多 200 个字' };
    return { ok: true, item: {
      id: text(input.id) || uid(),
      title: title,
      category: category,
      start: start,
      end: end,
      note: text(input.note),
      sourceName: text(input.sourceName).slice(0, 60),
      sourceURL: sourceURL.slice(0, 500),
      verifiedAt: parts(input.verifiedAt) ? input.verifiedAt : '',
      custom: isCustom === true || input.custom === true,
      pinned: input.pinned === true
    } };
  }
  function defaults() { return clone(DEFAULTS); }
  function load(storage) {
    lastError = '';
    if (!storage) return defaults();
    var raw;
    try { raw = storage.getItem(KEY); } catch (e) { lastError = '本地存储不可读，当前使用默认日期'; return defaults(); }
    if (!raw) return defaults();
    try {
      var data = JSON.parse(raw);
      var rows = Array.isArray(data) ? data : data.items;
      if (!Array.isArray(rows)) throw new Error('invalid countdown payload');
      var clean = [];
      rows.forEach(function (row) {
        var result = normalize(row, row && row.custom === true);
        if (result.ok) clean.push(result.item);
      });
      return clean;
    } catch (e) {
      lastError = '倒数日本地数据损坏，已回退到默认日期';
      return defaults();
    }
  }
  function save(storage, items) {
    lastError = '';
    if (!storage) { lastError = '本地存储不可用'; return false; }
    try { storage.setItem(KEY, JSON.stringify({ version: 1, items: items })); return true; }
    catch (e) { lastError = '保存失败：本地存储空间可能不足'; return false; }
  }
  function create(items, input) {
    var result = normalize(input, true);
    if (!result.ok) return result;
    var next = items.slice();
    next.push(result.item);
    return { ok: true, items: next, item: result.item };
  }
  function update(items, id, input) {
    var found = false;
    var next = items.map(function (item) {
      if (item.id !== id) return item;
      found = true;
      var result = normalize(input, item.custom === true);
      if (!result.ok) return item;
      result.item.id = id;
      item = result.item;
      return item;
    });
    if (!found) return { ok: false, error: '没有找到这个日子' };
    var checked = normalize(input, items.filter(function (x) { return x.id === id; })[0].custom === true);
    if (!checked.ok) return checked;
    checked.item.id = id;
    return { ok: true, items: next, item: checked.item };
  }
  function remove(items, id) { return items.filter(function (item) { return item.id !== id; }); }
  function restoreDefaults(items) {
    var custom = items.filter(function (item) { return item.custom === true; });
    return defaults().concat(custom);
  }
  function status(item, now) {
    var today = isoDate(now || new Date());
    var end = item.end || item.start;
    var toStart = daysBetween(today, item.start);
    var toEnd = daysBetween(today, end);
    if (toStart === null || toEnd === null) return { kind: 'invalid', days: 0, label: '日期待修正' };
    if (toStart > 0) return { kind: 'upcoming', days: toStart, label: toStart + ' 天后' };
    if (toEnd < 0) return { kind: 'past', days: -toEnd, label: '已结束 ' + (-toEnd) + ' 天' };
    if (item.start === end) return { kind: 'today', days: 0, label: '就是今天' };
    var total = daysBetween(item.start, end) + 1;
    var current = daysBetween(item.start, today) + 1;
    return { kind: 'ongoing', days: 0, current: current, total: total, progress: current / total, label: '进行中 · 第 ' + current + ' / ' + total + ' 天' };
  }
  function list(items, category, now) {
    var rows = items.filter(function (item) { return !category || category === 'all' || item.category === category; }).map(function (item) {
      var copy = clone(item);
      copy.status = status(copy, now || new Date());
      return copy;
    });
    var rank = { ongoing: 0, today: 0, upcoming: 1, past: 2, invalid: 3 };
    rows.sort(function (a, b) {
      var d = rank[a.status.kind] - rank[b.status.kind];
      if (d) return d;
      if (a.status.kind === 'upcoming' && a.status.days !== b.status.days) return a.status.days - b.status.days;
      if (a.status.kind === 'past' && a.status.days !== b.status.days) return a.status.days - b.status.days;
      return a.start < b.start ? -1 : a.start > b.start ? 1 : 0;
    });
    return rows;
  }

  XJU.Countdown = {
    KEY: KEY, CATEGORIES: clone(CATEGORIES), defaults: defaults,
    load: load, save: save, create: create, update: update, remove: remove,
    restoreDefaults: restoreDefaults, daysBetween: daysBetween, status: status, list: list,
    getLastError: function () { return lastError; }
  };
})(typeof window !== 'undefined' ? window : globalThis);
/* COUNTDOWN_MODULE_END */

(function (global, document) {
  'use strict';

  var S = global.XJU.Store;
  var P = global.XJU.Parser;
  var CD = global.XJU.Countdown;
  var AI = global.XJU.Assistant;
  var TD = global.XJU.Todo;
  var ICS = global.XJU.ICS;
  var SEC = global.XJU.Security;

  var state = null;
  var aiHistory = AI.loadChat();
  var aiBusy = false;
  var aiStatus = '规则回答可用 · 模型可选下载';
  var aiController = null;
  var LINK_KEY = 'xju_links_v1';
  var DEFAULT_LINKS = [
    { id: 'xju-home', name: '新大官网', url: 'https://www.xju.edu.cn/' },
    { id: 'xju-jw', name: '教务系统', url: 'https://jwgl.xju.edu.cn/' },
    { id: 'xju-vpn', name: 'WebVPN', url: 'https://webvpn.xju.edu.cn/' },
    { id: 'xju-lib', name: '图书馆', url: 'https://lib.xju.edu.cn/' },
    { id: 'xju-ehall', name: '一站式办事大厅', url: 'https://ehall.xju.edu.cn/' }
  ];
  var countdownItems = [];
  var countdownStorage = null;
  var els = {};
  var ui = {
    week: 1,
    scheduleMode: 'day',
    selectedDay: new Date().getDay() || 7,
    tab: 'schedule',
    theme: 'light',
    themeOverride: '',
    demoPreview: false,
    importResult: null,
    editingCourse: null,
    editingExam: null,
    editingEvent: null,
    editingDiary: null,
    editingPhotos: [],
    gpaRows: null,
    diaryQuery: '',
    countdownFilter: 'all',
    editingCountdown: null,
    editingTodo: null,
    editingLink: null,
    onboarding: false
  };
  var sheetTimer = null;
  var toastTimer = null;
  var tickTimer = null;
  var mq = null;

  /* ---------------------------------------------------------------- 基础 */

  function $(id) { return document.getElementById(id); }

  function esc(s) { return S.escapeHtml(s); }

  function icon(name) {
    return '<svg aria-hidden="true" focusable="false"><use href="#i-' + name + '"/></svg>';
  }

  function closest(node, selector) {
    while (node && node.nodeType === 1) {
      if (node.matches && node.matches(selector)) return node;
      node = node.parentNode;
    }
    return null;
  }

  function qs(name) {
    var m = global.location.search.match(new RegExp('[?&]' + name + '=([^&]*)'));
    return m ? decodeURIComponent(m[1].replace(/\+/g, ' ')) : '';
  }

  function weekday(day) { return '周' + S.WEEKDAYS[(day - 1) % 7]; }

  function weeksLabel(weeks) {
    if (!weeks || !weeks.length) return '';
    if (weeks.length >= state.settings.totalWeeks) return '全学期';
    return S.formatWeeks(weeks).replace(/,/g, '、') + ' 周';
  }

  function weekdayOfDate(d) {
    var js = d.getDay();
    return weekday(js === 0 ? 7 : js);
  }

  function toast(msg) {
    if (!els.toast) return;
    els.toast.textContent = msg;
    els.toast.classList.add('is-show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      els.toast.classList.remove('is-show');
    }, 2400);
  }

  /* ------------------------------------------------------------ 存储健康 */

  /* 照片按 base64 字符数算占用（约等于字节数），全站预算 2.2MB：
     留出余量给课表、日记正文和批次状态，避免一次性把 5MB 配额吃干。 */
  var PHOTO_BUDGET = 2200000;
  var storageAlert = null;

  function photoUsage() {
    var total = 0;
    (state.diaries || []).forEach(function (d) {
      (d.photos || []).forEach(function (p) { total += (p && p.src ? p.src.length : 0); });
    });
    return total;
  }

  function storageUsage() {
    var stored = 0;
    var live = 0;
    try { stored = (global.localStorage.getItem(S.KEY) || '').length; } catch (e) { stored = 0; }
    try { live = JSON.stringify(state).length; } catch (e) { live = 0; }
    return { total: Math.max(stored, live), photos: photoUsage() };
  }

  function fmtKB(n) {
    if (!n) return '0 KB';
    if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + ' KB';
    return (n / 1048576).toFixed(1) + ' MB';
  }

  /* 写盘失败时不再只闪一条 toast：常驻提示条 + 直达导出备份。 */
  function showStorageAlert(detail) {
    if (!storageAlert) {
      storageAlert = document.createElement('div');
      storageAlert.className = 'storage-alert';
      storageAlert.setAttribute('role', 'alert');
      storageAlert.innerHTML =
        '<div class="sa-text"><b>改动没存住</b><span></span></div>' +
        '<button type="button" class="btn soft sa-act" data-act="exportData">导出备份</button>' +
        '<button type="button" class="sa-x" aria-label="收起提示">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>';
      document.body.appendChild(storageAlert);
      storageAlert.querySelector('.sa-x').addEventListener('click', function () {
        storageAlert.classList.remove('is-show');
      });
    }
    var span = storageAlert.querySelector('span');
    if (span) span.textContent = detail || '手机存储空间不足，先导出备份再清理照片。';
    storageAlert.classList.add('is-show');
  }

  function save() {
    if (state.settings && state.settings.reminderLead) syncReminders(true);
    if (ui.demoPreview) return true;
    var ok = false;
    try { ok = S.write(state); } catch (e) {
      logError('save', e && e.message, e && e.stack);
      ok = false;
    }
    if (!ok) {
      var use = storageUsage();
      showStorageAlert('本机数据 ' + fmtKB(use.total) + '，其中照片 ' + fmtKB(use.photos) + '，已经写不进去了。');
      toast('保存失败：存储空间可能不足');
    }
    return ok;
  }

  /* ------------------------------------------------------------ 错误边界 */

  var ERROR_KEY = 'xju_error_log';

  function logError(kind, msg, stack) {
    try {
      var list = JSON.parse(global.localStorage.getItem(ERROR_KEY) || '[]');
      if (!Array.isArray(list)) list = [];
      list.unshift({
        t: Date.now(),
        kind: String(kind || ''),
        msg: String(msg || '').slice(0, 400),
        stack: String(stack || '').slice(0, 800)
      });
      global.localStorage.setItem(ERROR_KEY, JSON.stringify(list.slice(0, 20)));
    } catch (e) { /* 写不进就算了，别二次崩溃 */ }
  }

  function safe(label, fn) {
    try { fn(); } catch (e) {
      logError('render:' + label, e && e.message, e && e.stack);
    }
  }

  function installErrorBoundary() {
    global.addEventListener('error', function (e) {
      logError('error', e && e.message, e && e.error && e.error.stack);
    });
    global.addEventListener('unhandledrejection', function (e) {
      var r = e && e.reason;
      logError('rejection', r && r.message ? r.message : r, r && r.stack);
    });
  }

  function validHttpURL(value) {
    return !!SEC.safeHttpURL(value);
  }
  function loadLinks() {
    try {
      var list = JSON.parse(global.localStorage.getItem(LINK_KEY) || 'null');
      if (!Array.isArray(list)) return DEFAULT_LINKS.slice();
      return list.filter(function (item) { return item && item.name && validHttpURL(item.url); }).map(function (item, index) {
        return { id: String(item.id || ('link' + index)), name: String(item.name).slice(0, 40), url: String(item.url) };
      });
    } catch (e) { return DEFAULT_LINKS.slice(); }
  }
  function saveLinks(list) {
    try { global.localStorage.setItem(LINK_KEY, JSON.stringify(list)); return true; }
    catch (e) { toast('链接保存失败：本机存储不可用'); return false; }
  }
  function downloadText(filename, mime, text) {
    var blob = new Blob([mime === 'application/json' ? '' : '﻿', text], { type: mime + ';charset=utf-8' });
    var url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }
  function openExternal(value) {
    var safe = SEC.safeHttpURL(value);
    if (!safe) { toast('链接协议或地址不安全，已拦截'); return false; }
    if (!global.confirm('即将离开新大课表并访问：\n' + safe + '\n\n仅在继续时联网，请核对域名。')) return false;
    if (bridge() && typeof bridge().openExternal === 'function') return bridge().openExternal(safe);
    var opened = global.open(safe, '_blank', 'noopener,noreferrer');
    if (!opened) toast('浏览器阻止了新窗口，请允许弹窗后重试');
    return !!opened;
  }

  /* ---------------------------------------------------------------- 启动 */

  function boot() {
    installErrorBoundary();
    els = {
      header: document.querySelector('.topbar'),
      semesterLabel: $('semesterLabel'),
      weekTitle: $('weekTitle'),
      weekRange: $('weekRange'),
      progressBar: $('progressBar'),
      progressText: $('progressText'),
      heroMeta: $('heroMeta'),
      weekStrip: $('weekStrip'),
      weekToggle: $('weekToggle'),
      weekView: $('weekView'),
      dailyView: $('dailyView'),
      prevWeek: $('prevWeek'),
      nextWeek: $('nextWeek'),
      nextClass: $('nextClass'),
      ttHead: $('ttHead'),
      ttBody: $('ttBody'),
      ttRail: $('ttRail'),
      ttDays: $('ttDays'),
      nowLine: $('nowLine'),
      ttEmpty: $('ttEmpty'),
      examHero: $('examHero'),
      examList: $('examList'),
      examDot: $('examDot'),
      meContent: $('meContent'),
      featuresContent: $('featuresContent'),
      linksContent: $('linksContent'),
      assistantContent: $('assistantContent'),
      addExamBtn: $('addExamBtn'),
      planTop: $('planTop'),
      planList: $('planList'),
      countdownModule: $('countdownModule'),
      addEventBtn: $('addEventBtn'),
      diaryTop: $('diaryTop'),
      diaryList: $('diaryList'),
      diarySearch: $('diarySearch'),
      addDiaryBtn: $('addDiaryBtn'),
      sheet: $('sheet'),
      sheetBody: $('sheetBody'),
      backdrop: $('backdrop'),
      toast: $('toast'),
      onboarding: $('onboarding'),
      btnToday: $('btnToday'),
      btnAssistant: $('btnAssistant'),
      btnSettings: $('btnSettings'),
      onbImport: $('onbImport'),
      onbDemo: $('onbDemo')
    };

    mq = global.matchMedia ? global.matchMedia('(prefers-color-scheme: dark)') : null;

    try {
      var preferredView = global.localStorage.getItem('xju_schedule_view');
      if (preferredView === 'week' || preferredView === 'day') ui.scheduleMode = preferredView;
    } catch (e) { /* Storage may be unavailable in private browsing. */ }
    var stored = S.read();
    var demo = qs('demo') === '1';
    var forcedOnboarding = qs('onboarding') === '1';

    if (demo) {
      state = S.demoState();
      ui.demoPreview = true;
    } else if (stored) {
      state = stored;
    } else {
      state = S.emptyState();
      ui.onboarding = true;
    }
    ui.themeOverride = qs('theme');
    try { countdownStorage = global.localStorage; } catch (e) { countdownStorage = null; }
    countdownItems = CD.load(countdownStorage);
    AI.setStatusCallback(function (text) {
      aiStatus = text;
      updateAssistantStatus(aiStatus);
      var progress = $('aiDownloadStatus');
      if (progress) progress.textContent = text;
    });
    AI.refreshModels().then(function () {
      aiStatus = '规则回答可用 · ' + AI.selectedModelName();
      updateAssistantStatus(aiStatus);
    });

    applyTheme(false);
    ui.week = parseInt(qs('week'), 10) || S.currentWeek(state);
    ui.week = Math.max(1, Math.min(state.settings.totalWeeks, ui.week));

    renderAll();
    bind();

    if (ui.onboarding || forcedOnboarding) showOnboarding();
    else hideOnboarding();

    var view = qs('view');
    if (view === 'exams' || view === 'me' || view === 'schedule' || view === 'features' || view === 'plan' || view === 'days' || view === 'diary' || view === 'assistant' || view === 'links') switchTab(view, true);
    if (view === 'grades') { switchTab('features', true); setTimeout(openGrades, 60); }
    if (view === 'gpa') { switchTab('features', true); setTimeout(function () { openGpaCalc(false); }, 60); }
    if (view === 'import') { switchTab('features', true); setTimeout(openImport, 60); }
    if (view === 'settings') { switchTab('features', true); setTimeout(openSettings, 60); }
    if (view === 'reminder') { switchTab('features', true); setTimeout(openReminderSheet, 60); }
    if (view === 'privacy') { switchTab('features', true); setTimeout(openPrivacy, 60); }

    var sheet = qs('sheet');
    if (sheet) {
      if (sheet === 'import') { hideOnboarding(); setTimeout(openImport, 60); }
      else if (sheet === 'exam') { hideOnboarding(); setTimeout(function () { openExamForm(); }, 60); }
      else if (sheet === 'course') { hideOnboarding(); setTimeout(function () { openCourseForm(); }, 60); }
      else if (sheet === 'event') { hideOnboarding(); setTimeout(function () { openEventForm(); }, 60); }
      else if (sheet === 'countdown') { hideOnboarding(); switchTab('days', true); setTimeout(function () { openCountdownForm(); }, 60); }
      else if (sheet === 'diary') { hideOnboarding(); setTimeout(function () { openDiaryForm(); }, 60); }
      else if (sheet === 'settings') { hideOnboarding(); setTimeout(openSettings, 60); }
      else if (sheet === 'todo') { hideOnboarding(); setTimeout(function () { openTodoForm(); }, 60); }
      else if (sheet === 'link') { hideOnboarding(); switchTab('links', true); setTimeout(function () { openLinkForm(); }, 60); }
      else if (sheet === 'about') { hideOnboarding(); setTimeout(openAbout, 60); }
    }

    // 原生返回后检查抓取结果
    global.__xjuNativeReturn = function () {
      setTimeout(consumeCapture, 260);
    };
    if (bridge() && typeof bridge().hasCapture === 'function' && bridge().hasCapture()) {
      setTimeout(consumeCapture, 500);
    }

    setOverlay(false);
    /* 5MB 配额：到 4.2MB 就先提醒，别等写失败才说。 */
    var bootUse = storageUsage();
    if (bootUse.total > 4200000) {
      setTimeout(function () {
        showStorageAlert('本机数据 ' + fmtKB(bootUse.total) + '，接近 5MB 上限，再存就可能失败。');
      }, 1200);
    }

    tickTimer = setInterval(function () {
      renderNowLine();
      if (ui.tab === 'schedule') renderNext();
      if (ui.tab === 'days') renderCountdowns();
    }, 60000);

    if ('serviceWorker' in navigator && /^https?:$/.test(global.location.protocol)) {
      try { navigator.serviceWorker.register('sw.js'); } catch (e) { /* ignore */ }
    }
  }

  function bind() {
    document.addEventListener('click', function (e) {
      var externalLink = closest(e.target, 'a[href]');
      if (externalLink && /^https?:/i.test(externalLink.getAttribute('href') || '')) {
        e.preventDefault();
        openExternal(externalLink.getAttribute('href'));
        return;
      }
      var actEl = closest(e.target, '[data-act]');
      if (actEl) {
        handleAct(actEl.getAttribute('data-act'), actEl);
        return;
      }
      var weekEl = closest(e.target, '.week-pill');
      if (weekEl) {
        setWeek(parseInt(weekEl.getAttribute('data-week'), 10));
        return;
      }
      var courseEl = closest(e.target, '.course[data-course]');
      if (courseEl) {
        openCourseDetail(courseEl.getAttribute('data-course'));
        return;
      }
      var tabEl = closest(e.target, '.tab[data-tab]');
      if (tabEl) switchTab(tabEl.getAttribute('data-tab'));
    });

    document.addEventListener('change', function (e) {
      if (e.target && e.target.id === 'importFile') {
        var file = e.target.files && e.target.files[0];
        if (file) readFile(file);
      }
      if (e.target && closest(e.target, '#evForm')) previewEventConflicts();
      if (e.target && e.target.id === 'dyPhotoInput') {
        addDiaryPhotos(e.target.files);
        e.target.value = '';
      }
    });

    document.addEventListener('input', function (e) {
      if (!e.target) return;
      if (e.target.id === 'diarySearch') {
        ui.diaryQuery = e.target.value;
        renderDiaryList();
      }
      if (e.target.id === 'dyTitle' || e.target.id === 'dyBody') updateDiaryCount();
      var gpaField = e.target.getAttribute && e.target.getAttribute('data-gpa');
      if (gpaField && ui.gpaRows) {
        var gi = parseInt(e.target.getAttribute('data-i'), 10);
        var row = ui.gpaRows[gi];
        if (row) {
          row[gpaField] = e.target.value;
          refreshGpaCalc(false);
        }
      }
    });

    document.addEventListener('keydown', function (e) {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.getAttribute('role') === 'button') { e.preventDefault(); e.target.click(); }
      if (e.key === 'Escape') closeSheet();
    });

    if (els.weekToggle) els.weekToggle.addEventListener('click', function () {
      var expanded = els.weekToggle.getAttribute('aria-expanded') === 'true';
      els.weekToggle.setAttribute('aria-expanded', String(!expanded));
      els.weekStrip.hidden = expanded;
      if (!expanded) renderWeekStrip();
    });
    if (els.prevWeek) els.prevWeek.addEventListener('click', function () { setWeek(ui.week - 1); });
    if (els.nextWeek) els.nextWeek.addEventListener('click', function () { setWeek(ui.week + 1); });
    if (els.btnToday) els.btnToday.addEventListener('click', gotoToday);
    if (els.btnAssistant) els.btnAssistant.addEventListener('click', function () { switchTab('assistant'); });
    if (els.btnSettings) els.btnSettings.addEventListener('click', openSettings);
    if (els.addExamBtn) els.addExamBtn.addEventListener('click', function () { openExamForm(); });
    if (els.addEventBtn) els.addEventBtn.addEventListener('click', function () { openEventForm(); });
    if (els.addDiaryBtn) els.addDiaryBtn.addEventListener('click', function () { openDiaryForm(); });
    if (els.onbImport) els.onbImport.addEventListener('click', function () {
      hideOnboarding();
      openImport();
    });
    if (els.onbDemo) els.onbDemo.addEventListener('click', function () {
      state = S.demoState();
      ui.demoPreview = false;
      S.write(state);
      hideOnboarding();
      renderAll();
      toast('已载入示例数据');
    });
    if (els.backdrop) els.backdrop.addEventListener('click', closeSheet);

    global.addEventListener('scroll', function () {
      if (els.header) els.header.classList.toggle('is-scrolled', global.scrollY > 4);
    }, { passive: true });

    if (mq && mq.addEventListener) {
      mq.addEventListener('change', function () {
        if (!ui.themeOverride && state.settings.theme === 'auto') {
          applyTheme(true);
          renderAll();
        }
      });
    }
  }

  /* ---------------------------------------------------------------- 主题 */

  /* 系统是不是深色。优先问原生：壳是 Theme.Material.Light，WebView 的
     prefers-color-scheme 永远报 light，只看 media query 的话「跟随系统」等于失效。 */
  function systemDark() {
    var b = bridge();
    if (b && typeof b.isSystemDark === 'function') {
      try { return !!b.isSystemDark(); } catch (e) { /* 老壳没有这个方法，退回媒体查询 */ }
    }
    return !!(mq && mq.matches);
  }

  function applyTheme(rerender) {
    var theme = ui.themeOverride;
    if (theme !== 'light' && theme !== 'dark') {
      theme = state.settings.theme === 'auto'
        ? (systemDark() ? 'dark' : 'light')
        : state.settings.theme;
    }
    ui.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.style.colorScheme = theme;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#000000' : '#F2F2F7');
    if (bridge() && typeof bridge().setTheme === 'function') bridge().setTheme(theme);
    if (rerender) renderAll();
  }

  /* 原生 onConfigurationChanged 会调它：系统换深浅色时，只有「跟随系统」才跟着变。 */
  global.__xjuSystemTheme = function () {
    if (ui.themeOverride || state.settings.theme !== 'auto') return;
    applyTheme(true);
  };

  /* ---------------------------------------------------------------- 渲染 */

  function renderAll() {
    safe('hero', renderHero);
    safe('weekstrip', renderWeekStrip);
    safe('timetable', renderTimetable);
    safe('next', renderNext);
    safe('nowline', renderNowLine);
    safe('exams', renderExams);
    safe('features', renderFeatures);
    safe('links', renderLinks);
    safe('me', renderMe);
    safe('plan', renderPlan);
    safe('countdowns', renderCountdowns);
    safe('diary', renderDiary);
    safe('assistant', renderAssistant);
    safe('examdot', updateExamDot);
  }

  function renderHero() {
    if (!els.semesterLabel) return;
    var total = state.settings.totalWeeks;
    els.semesterLabel.textContent = state.settings.semesterName || '当前学期';
    els.weekTitle.textContent = '第 ' + ui.week + ' 周';
    var dates = S.weekDates(state, ui.week);
    els.weekRange.textContent = S.fmtMonthDay(dates[0]) + ' – ' + S.fmtMonthDay(dates[6]) +
      (ui.week === S.currentWeek(state) ? ' · 本周' : '');
    var pct = Math.max(2, Math.min(100, Math.round(ui.week / total * 100)));
    els.progressBar.style.width = pct + '%';
    els.progressText.textContent = ui.week + '/' + total;
    var hero = document.querySelector('.hero');
    if (hero) hero.style.setProperty('--weeks', total);
    if (els.heroMeta) {
      var weekDays = S.layoutWeek(state, ui.week);
      var sessions = 0;
      var courseIds = {};
      weekDays.forEach(function (dayList) {
        sessions += dayList.length;
        dayList.forEach(function (item) { courseIds[item.course.id] = 1; });
      });
      var left = Math.max(0, total - ui.week);
      els.heroMeta.innerHTML = '<span>本周 <b>' + sessions + '</b> 节</span>' +
        '<span><b>' + Object.keys(courseIds).length + '</b> 门课</span>' +
        '<span>' + (left ? '剩余 <b>' + left + '</b> 周' : '学期已结束') + '</span>';
    }
    els.prevWeek.disabled = ui.week <= 1;
    els.nextWeek.disabled = ui.week >= total;
  }

  function renderWeekStrip() {
    if (!els.weekStrip) return;
    var html = '';
    var current = S.currentWeek(state);
    for (var i = 1; i <= state.settings.totalWeeks; i++) {
      var cls = 'week-pill' + (i === ui.week ? ' is-selected' : '') + (i === current ? ' is-current' : '');
      html += '<button class="' + cls + '" data-week="' + i + '" role="tab" ' +
        'aria-selected="' + (i === ui.week) + '" aria-label="第 ' + i + ' 周">' +
        '<b>' + i + '</b><span>周</span></button>';
    }
    els.weekStrip.innerHTML = html;
    var sel = els.weekStrip.querySelector('.is-selected');
    if (!sel) return;
    // 直接设定横向滚动位置：scrollIntoView 会连带纵向滚动页面，且在首次布局前常失效
    function centerSelected() {
      var left = sel.offsetLeft - (els.weekStrip.clientWidth - sel.offsetWidth) / 2;
      els.weekStrip.scrollLeft = Math.max(0, left);
    }
    centerSelected();
    if (global.requestAnimationFrame) global.requestAnimationFrame(centerSelected);
  }

  /** 窄列课程名：把「高等数学（A）1」拆成主名 + 清晰括注，避免单字「一」像短横线。 */
  function courseNameParts(name) {
    var full = String(name || '');
    var m = full.match(/^(.+?)[（(]([^）)]+)[）)]\s*(.*)$/);
    if (!m || !m[1]) return { main: full, sub: '' };
    var inner = m[2].trim();
    var tail = m[3].trim();
    var sub = inner.length <= 2 ? '（' + inner + '）' + (tail ? ' ' + tail : '') : inner + (tail ? '·' + tail : '');
    return { main: m[1], sub: sub };
  }

  function renderTimetable() {
    renderDaily();
    var periods = state.settings.periods;
    var hasCourses = state.courses.length > 0;
    els.ttEmpty.hidden = hasCourses;
    els.ttHead.hidden = !hasCourses;
    els.ttBody.hidden = !hasCourses;
    if (!hasCourses) {
      els.ttDays.innerHTML = '';
      els.ttRail.innerHTML = '';
      els.ttHead.innerHTML = '';
      return;
    }

    els.ttBody.style.setProperty('--row-count', periods.length);
    var dates = S.weekDates(state, ui.week);
    var todayIso = S.isoDate(new Date());
    var head = '<div class="tt-corner">节</div>';
    for (var d = 0; d < 7; d++) {
      var date = dates[d];
      var cls = 'day-cell';
      if (S.isoDate(date) === todayIso) cls += ' is-today';
      if (d >= 5) cls += ' is-weekend';
      head += '<div class="' + cls + '"><span class="dw">' + weekday(d + 1) + '</span>' +
        '<span class="dd">' + date.getDate() + '</span></div>';
    }
    els.ttHead.innerHTML = head;

    var rail = '';
    for (var p = 0; p < periods.length; p++) {
      rail += '<div class="rail-cell" title="' + periods[p].start + ' – ' + periods[p].end + '">' +
        '<b>' + (p + 1) + '</b><span>' + periods[p].start + '</span></div>';
    }
    els.ttRail.innerHTML = rail;

    var layout = S.layoutWeek(state, ui.week);
    var days = '';
    var count = 0;
    for (var i = 0; i < 7; i++) {
      var blocks = '';
      layout[i].forEach(function (item) {
        count++;
        var col = S.colorOf(item.course.color, ui.theme);
        var left = item.lanes > 1 ? (item.lane / item.lanes * 100) : 0;
        var width = 100 / item.lanes;
        var compact = (item.end - item.start) === 0;
        var parts = courseNameParts(item.course.name);
        var liveNow = false;
        if (ui.week === S.currentWeek(state) && S.isoDate(dates[i]) === todayIso) {
          var nowMin = new Date().getHours() * 60 + new Date().getMinutes();
          var span = S.sessionTime(state, item.session);
          liveNow = nowMin >= S.minutesOf(span.start) && nowMin < S.minutesOf(span.end);
        }
        blocks += '<button class="course' + (compact ? ' compact' : '') + (liveNow ? ' is-now' : '') + '" data-course="' + esc(item.course.id) + '" ' +
          'style="--s:' + item.start + ';--e:' + item.end +
          ';--cbar:' + col.bar + ';--cb:' + col.bg + ';--cf:' + col.fg +
          ';left:calc(' + left.toFixed(4) + '% + 2px);width:calc(' + width.toFixed(4) + '% - 4px);right:auto" ' +
          'aria-label="' + esc(item.course.name) + '">' +
          '<span class="c-name">' + esc(parts.main) + '</span>' +
          (parts.sub ? '<span class="c-sub">' + esc(parts.sub) + '</span>' : '') +
          (item.session.room ? '<span class="c-room">' + esc(item.session.room) + '</span>' : '') +
          '</button>';
      });
      days += '<div class="day-col' + (S.isoDate(dates[i]) === todayIso ? ' is-today' : '') + '">' + blocks + '</div>';
    }
    if (!count) {
      days += '<div class="week-empty-note">本周没有安排课程</div>';
    }
    els.ttDays.innerHTML = days;
  }

  function renderDaily() {
    if (!els.dailyView) return;
    var isDay = ui.scheduleMode === 'day';
    els.dailyView.hidden = !isDay;
    els.weekView.hidden = isDay;
    Array.prototype.forEach.call(document.querySelectorAll('[data-act="scheduleMode"]'), function (b) {
      var active = b.getAttribute('data-mode') === ui.scheduleMode;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    var dates = S.weekDates(state, ui.week);
    var today = S.isoDate(new Date());
    var html = '<div class="daily-days" role="group" aria-label="选择日期">';
    for (var d = 1; d <= 7; d++) {
      html += '<button class="daily-day' + (d === ui.selectedDay ? ' is-selected' : '') +
        (S.isoDate(dates[d - 1]) === today ? ' is-today' : '') + '" data-act="selectDay" data-day="' + d +
        '" aria-pressed="' + (d === ui.selectedDay) + '"><span>' + weekday(d) + '</span><b>' + dates[d - 1].getDate() + '</b></button>';
    }
    html += '</div>';
    var items = S.layoutWeek(state, ui.week)[ui.selectedDay - 1] || [];
    html += '<div class="daily-heading"><b>' + S.fmtMonthDay(dates[ui.selectedDay - 1]) + ' · ' + weekday(ui.selectedDay) +
      '</b><span>' + items.length + ' 次课</span></div><div class="daily-list">';
    items.forEach(function (item) {
      var time = S.sessionTime(state, item.session);
      var col = S.colorOf(item.course.color, ui.theme);
      html += '<button class="daily-card" data-act="courseDetail" data-id="' + esc(item.course.id) +
        '" style="--cbar:' + col.bar + '"><span class="daily-time"><b>' + time.start + '</b><span>' + time.end +
        '</span></span><span class="daily-main"><b>' + esc(item.course.name) + '</b><span class="daily-meta">' +
        (item.session.room ? icon('pin') + esc(item.session.room) : '教室待定') + '</span><span class="daily-sub">第 ' +
        item.start + '–' + item.end + ' 节' + (item.course.teacher ? ' · ' + esc(item.course.teacher) : '') +
        '</span></span><span class="daily-chevron">' + icon('right') + '</span></button>';
    });
    if (!items.length) html += '<div class="daily-empty">' + icon('calendar') + '<h3>这一天没有课程</h3><p>可以安排自习、运动，或留一点空闲。</p><button class="btn soft sm" data-act="plan">查看个人日程</button></div>';
    html += '</div>';
    var selectedDate = S.isoDate(dates[ui.selectedDay - 1]);
    var todos = TD.listOn(selectedDate);
    html += '<div class="daily-heading"><b>待办事项</b><button class="btn soft sm" data-act="addTodo" data-date="' + selectedDate + '">' + icon('plus') + '添加</button></div><div class="plan-list">';
    todos.forEach(function (todo) {
      var clashes = TD.conflicts(todo, state, S);
      html += '<div class="plan-item' + (clashes.length ? ' is-clash' : '') + '" data-todo-id="' + esc(todo.id) + '"><div class="plan-time"><b>' + esc(todo.start || '全天') + '</b><span>' + esc(todo.end || '') + '</span></div>' +
        '<div class="plan-body"><b>' + (todo.done ? '✓ ' : '') + esc(todo.title) + '</b><span>' + (clashes.length ? '与 ' + esc(clashes[0].course.name) + ' 时间冲突' : esc(todo.note || todo.date)) + '</span></div>' +
        '<button class="icon-btn" data-act="toggleTodo" data-id="' + esc(todo.id) + '" aria-label="' + (todo.done ? '标为未完成' : '标为完成') + '">' + icon('check') + '</button>' +
        '<button class="icon-btn" data-act="editTodo" data-id="' + esc(todo.id) + '" aria-label="编辑待办">' + icon('edit') + '</button></div>';
    });
    if (!todos.length) html += '<div class="empty-inline">这一天还没有待办，点上方“添加”创建。</div>';
    html += '</div>';
    els.dailyView.innerHTML = html;
  }

  function coursesOnDate(date) {
    var week = S.weekOf(state, date);
    if (week < 1 || week > state.settings.totalWeeks) return [];
    return S.layoutWeek(state, week)[(date.getDay() || 7) - 1];
  }
  function renderNext() {
    if (!els.nextClass) return;
    if (!state.courses.length) { els.nextClass.hidden = true; return; }
    var info = null, dayLabel = '', now = new Date();
    var isCurrent = ui.week === S.currentWeek(state);
    var todayCourses = isCurrent ? coursesOnDate(now) : [];
    var nowMin = now.getHours() * 60 + now.getMinutes();
    var current = null;
    todayCourses.forEach(function (item) {
      var t = S.sessionTime(state, item.session);
      if (nowMin >= S.minutesOf(t.start) && nowMin < S.minutesOf(t.end)) current = item;
    });
    if (isCurrent) {
      info = current || S.nextCourse(state, ui.week, now);
      if (info) dayLabel = current ? '进行中' : info.dayOffset === 0 ? '今天' : info.dayOffset === 1 ? '明天' : weekdayOfDate(info.date);
    } else {
      info = firstOfWeek(ui.week);
      if (info) dayLabel = weekday(info.session.day);
    }
    if (!info) {
      els.nextClass.hidden = false;
      els.nextClass.removeAttribute('data-act'); els.nextClass.removeAttribute('role'); els.nextClass.removeAttribute('tabindex');
      var completed = isCurrent && firstOfWeek(ui.week);
      els.nextClass.innerHTML = '<div class="nc-icon">' + icon('spark') + '</div>' +
        '<div class="nc-text"><b>' + (completed ? '本周课程已结束' : '本周没有课程') + '</b><span>空闲时间，留给自己的计划</span></div>';
      return;
    }
    var time = S.sessionTime(state, info.session);
    var remaining = todayCourses.filter(function (item) { return S.minutesOf(S.sessionTime(state, item.session).end) > nowMin; }).length;
    var tomorrow = isCurrent ? coursesOnDate(S.addDays(now, 1)) : [];
    var tomorrowText = tomorrow.length ? '明日 ' + tomorrow.length + ' 节 · ' + tomorrow.slice(0, 2).map(function (item) { return item.course.name; }).join('、') : '明日无课';
    var isLive = !!current;
    els.nextClass.classList.toggle('is-live', isLive);
    els.nextClass.setAttribute('data-act', 'courseDetail'); els.nextClass.setAttribute('data-id', info.course.id);
    els.nextClass.setAttribute('role', 'button'); els.nextClass.setAttribute('tabindex', '0'); els.nextClass.hidden = false;
    els.nextClass.innerHTML = '<div class="nc-icon">' + icon('clock') + '</div>' +
      '<div class="nc-text"><b>' + (current ? '正在上课 · ' : isCurrent ? '下一节 · ' : '本周第一门 · ') + esc(info.course.name) + '</b>' +
      '<span>' + time.start + '–' + time.end + ' · ' + weekday(info.session.day) + ' 第 ' + info.session.start + '-' + info.session.end + ' 节' + (info.session.room ? ' · ' + esc(info.session.room) : '') + '</span></div>' +
      '<div class="nc-right">' + time.start + '<span>' + dayLabel + '</span></div>' +
      (isCurrent ? '<div class="nc-hint">今日剩余 ' + remaining + ' 节 · ' + esc(tomorrowText) + '</div>' : '');
  }

  function firstOfWeek(week) {
    var best = null;
    state.courses.forEach(function (c) {
      c.sessions.forEach(function (s) {
        if (s.weeks.indexOf(week) < 0) return;
        if (!best || s.day < best.session.day || (s.day === best.session.day && s.start < best.session.start)) {
          best = { course: c, session: s };
        }
      });
    });
    return best;
  }

  function renderNowLine() {
    if (!els.nowLine || !els.ttDays) return;
    if (ui.week !== S.currentWeek(state) || els.ttBody.hidden) {
      els.nowLine.hidden = true;
      return;
    }
    var periods = state.settings.periods;
    var now = S.nowMinutes();
    if (!periods.length || now < S.minutesOf(periods[0].start) ||
        now > S.minutesOf(periods[periods.length - 1].end)) {
      els.nowLine.hidden = true;
      return;
    }
    var top = null;
    var rowH = parseFloat(global.getComputedStyle(document.documentElement).getPropertyValue('--row-h')) || 56;
    for (var i = 0; i < periods.length; i++) {
      var a = S.minutesOf(periods[i].start);
      var b = S.minutesOf(periods[i].end);
      if (now >= a && now <= b) {
        top = (i + (b > a ? (now - a) / (b - a) : 0)) * rowH;
        break;
      }
      if (now < a) {
        top = i * rowH;
        break;
      }
    }
    if (top === null) {
      els.nowLine.hidden = true;
      return;
    }
    els.nowLine.hidden = false;
    els.nowLine.style.top = Math.round(top) + 'px';
  }

  /* ---------------------------------------------------------------- 考试 */

  function upcomingExams() {
    var today = S.startOfDay(new Date());
    return state.exams.filter(function (e) {
      var d = S.parseISO(e.date);
      return d && d >= today;
    }).sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : (a.start < b.start ? -1 : 1); });
  }

  function pastExams() {
    var today = S.startOfDay(new Date());
    return state.exams.filter(function (e) {
      var d = S.parseISO(e.date);
      return d && d < today;
    }).sort(function (a, b) { return a.date > b.date ? -1 : a.date < b.date ? 1 : 0; });
  }

  function daysUntil(iso) {
    var d = S.parseISO(iso);
    if (!d) return 0;
    return Math.round((d - S.startOfDay(new Date())) / 86400000);
  }

  function renderExams() {
    if (!els.examHero) return;
    var up = upcomingExams();
    var past = pastExams();
    els.examHero.innerHTML = examHeroHtml(up[0], up.length, past.length);
    var html = '';
    if (up.length) {
      html += '<div class="section-label">即将开始 <em>' + up.length + ' 场</em></div>';
      up.forEach(function (e) { html += examCardHtml(e, false); });
    }
    if (past.length) {
      html += '<div class="section-label">已结束 <em>' + past.length + ' 场</em></div>';
      past.forEach(function (e) { html += examCardHtml(e, true); });
    }
    if (!up.length && !past.length) {
      html = '<div class="exam-empty">' +
        '<div class="empty-art" aria-hidden="true">' +
        '<svg viewBox="0 0 120 120"><rect x="22" y="20" width="76" height="86" rx="12" fill="none" stroke="currentColor" stroke-width="2.4"/>' +
        '<path d="M38 12v16M82 12v16M22 42h76" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>' +
        '<path d="M40 62h16M40 78h24" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>' +
        '<circle cx="82" cy="78" r="12" fill="none" stroke="currentColor" stroke-width="2.4"/>' +
        '<path d="M82 72v7l5 3" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg></div>' +
        '<h3>还没有考试安排</h3><p>导入教务系统数据后，这里会自动生成倒计时。</p>' +
        '<button class="btn primary sm" data-act="addExam">手动添加一场</button></div>';
    }
    els.examList.innerHTML = html;
  }

  function examHeroHtml(next, upCount, pastCount) {
    if (!next) {
      return '<div class="exam-hero is-empty">' +
        '<p class="eyebrow">EXAM COUNTDOWN</p>' +
        '<div class="countdown"><span class="num is-word">暂无</span></div>' +
        '<h2>还没有考试安排</h2>' +
        '<div class="meta"><span>从教务系统导入，或点右上角「添加」</span></div>' +
        '<div class="exam-hero-foot"><span>考试安排与倒计时会显示在这里</span><span>' +
        (pastCount ? pastCount + ' 场已结束' : '待添加') + '</span></div></div>';
    }
    var days = daysUntil(next.date);
    var word = days === 0 ? '今天' : days === 1 ? '明天' : '';
    var num = word || String(days);
    var d = S.parseISO(next.date);
    var dateLabel = S.fmtMonthDay(d) + ' ' + weekdayOfDate(d);
    return '<div class="exam-hero">' +
      '<p class="eyebrow">NEXT EXAM · 最近一场</p>' +
      '<div class="countdown"><span class="num' + (word ? ' is-word' : '') + '">' + num + '</span>' +
      (word ? '' : '<span class="unit">天后</span>') +
      '<span class="when">' + dateLabel + '</span></div>' +
      '<h2>' + esc(next.name) + '</h2>' +
      '<div class="meta">' + (next.room ? '<span>' + esc(next.room) + '</span>' : '') +
      '<span>' + next.start + ' – ' + next.end + '</span>' +
      (next.seat ? '<span>座位 ' + esc(next.seat) + '</span>' : '') + '</div>' +
      '<div class="exam-hero-foot"><span>' + esc(next.type || '考试') +
      (upCount > 1 ? ' · 共 ' + upCount + ' 场待考' : '') + '</span>' +
      (days === 0 ? '<span>就是今天，稳住</span>' : '') + '</div></div>';
  }

  function examCardHtml(e, isPast) {
    var days = daysUntil(e.date);
    var d = S.parseISO(e.date);
    var cls = 'exam-card' + (isPast ? ' is-past' : days <= 7 ? ' is-urgent' : '');
    var chips = '';
    if (e.room) chips += '<span>' + esc(e.room) + '</span>';
    if (e.seat) chips += '<span>座位 ' + esc(e.seat) + '</span>';
    if (e.type && e.type !== '考试') chips += '<span>' + esc(e.type) + '</span>';
    var count = isPast
      ? '<b>—</b><span>已结束</span>'
      : days === 0
        ? '<b>今</b><span>天</span>'
        : '<b>' + days + '</b><span>天后</span>';
    return '<div class="' + cls + '" data-act="editExam" data-id="' + esc(e.id) + '" role="button" tabindex="0">' +
      '<div class="exam-date"><b>' + d.getDate() + '</b><span>' + (d.getMonth() + 1) + ' 月</span></div>' +
      '<div class="exam-main"><h3>' + esc(e.name) + '</h3>' +
      '<p>' + S.fmtMonthDay(d) + ' ' + weekdayOfDate(d) + ' · ' + e.start + '–' + e.end + '</p>' +
      (chips ? '<div class="chips">' + chips + '</div>' : '') + '</div>' +
      '<div class="exam-count">' + count + '</div></div>';
  }

  function updateExamDot() {
    if (!els.examDot) return;
    var soon = upcomingExams().some(function (e) { return daysUntil(e.date) <= 7; });
    els.examDot.hidden = !soon;
  }

  /* ---------------------------------------------------------------- 我的 */

  function featureItem(ic, title, act, tone) {
    return '<button class="feature-item" data-act="' + act + '"' + (tone ? ' data-tone="' + tone + '"' : '') + '><span class="feature-icon">' + icon(ic) + '</span><span>' + title + '</span></button>';
  }
  function renderFeatures() {
    if (!els.featuresContent) return;
    var html = '<section class="menu-card feature-group"><div class="menu-title">学习</div><div class="feature-grid">' +
      featureItem('calendar', '日程', 'plan', 'indigo') + featureItem('exam', '考试', 'exams', 'crimson') +
      featureItem('grades', '成绩', 'grades', 'jade') + featureItem('gpa', '绩点', 'gpa', 'amber') + '</div></section>';
    html += '<section class="menu-card feature-group"><div class="menu-title">生活</div><div class="feature-grid">' +
      featureItem('diary', '日记', 'diary', 'plum') + featureItem('star', '重要日子', 'days', 'amber') + featureItem('todo', '待办事项', 'addTodo', 'crimson') + featureItem('link', '常用链接', 'links', 'teal') + '</div></section>';
    html += '<section class="menu-card feature-group"><div class="menu-title">工具</div><div class="feature-grid">' +
      featureItem('spark', 'AI 助手', 'assistant', 'plum') +
      featureItem('upload', '教务导入', 'import', 'crimson') + featureItem('download', '导出备份', 'export', 'indigo') + featureItem('ics', '日历 ICS', 'exportICS', 'teal') +
      featureItem('bell', '提醒', 'reminder', 'amber') + featureItem('image', '课表图片', 'exportImage', 'jade') + featureItem('settings', '设置', 'settings', 'slate') + featureItem('shield', '隐私说明', 'privacy', 'indigo') + '</div></section>';
    els.featuresContent.innerHTML = html;
  }
  function renderMe() {
    if (!els.meContent) return;
    var name = state.settings.studentName || '新疆大学同学';
    var initial = name.charAt(0) || '新';
    var sub = [state.settings.major, state.settings.className].filter(Boolean).join(' · ') || '新疆大学 · 本科生';
    var weekSessions = S.layoutWeek(state, ui.week).reduce(function (n, list) { return n + list.length; }, 0);
    var html = '<div class="profile"><div class="avatar">' + esc(initial) + '</div><div class="profile-text"><h2>' + esc(name) + '</h2><p>' + esc(sub) + '</p></div><span class="profile-badge">本科生</span></div>';
    html += '<div class="stats"><div class="stat"><b>' + state.courses.length + '</b><span>门课程</span></div><div class="stat"><b>' + weekSessions + '</b><span>本周课次</span></div><div class="stat"><b>' + upcomingExams().length + '</b><span>待考考试</span></div></div>';
    var curWeek = S.currentWeek(state), totalWeeks = state.settings.totalWeeks || 18;
    html += '<p class="term-note">学期第 <b>' + curWeek + '</b> 周 · 共 ' + totalWeeks + ' 周</p>';
    if (state.meta.demo) html += '<div class="demo-banner">' + icon('spark') + '<span>当前是示例数据，导入自己的课表后会替换。</span><button data-act="clearAll">清空</button></div>';
    html += '<div class="menu-card"><div class="menu-title">账号与数据</div>' +
      menuItem('settings', '个人与学期设置', '姓名、专业、开学日期与作息', 'settings') +
      menuItem('download', '导出数据备份', '课表、考试、日程等 JSON 数据', 'export') +
      menuItem('upload', '从备份恢复', '选择之前导出的 JSON 文件', 'importData') + '</div>';
    html += '<div class="menu-card"><div class="menu-title">关于</div>' +
      menuItem('shield', '隐私与本机数据', '查看或删除 AI 会话、待办和链接', 'privacy') +
      menuItem('book', '关于新大课表', '版本、数据来源与离线说明', 'about') +
      menuItem('trash', '清空所有数据', '恢复到初次打开的状态', 'clearAll', true) + '</div>';
    html += '<p class="footnote"><b>新大课表</b> · 本地优先，不收集账号密码</p>';
    els.meContent.innerHTML = html;
  }

  function menuItem(ic, title, sub, act, danger) {
    return '<button class="menu-item' + (danger ? ' is-danger' : '') + '" data-act="' + act + '">' +
      '<span class="mi-icon">' + icon(ic) + '</span>' +
      '<span class="mi-text"><b>' + title + '</b><span>' + sub + '</span></span>' +
      '<svg class="chev" aria-hidden="true"><use href="#i-right"/></svg></button>';
  }

  /* ------------------------------------------------------- 待办 / 链接 / ICS */

  function openTodoForm(id, date) {
    var item = id ? TD.load().filter(function (t) { return t.id === id; })[0] : null;
    ui.editingTodo = item ? item.id : null;
    var dates = S.weekDates(state, ui.week);
    var defaultDate = date || S.isoDate(dates[ui.selectedDay - 1]) || S.isoDate(new Date());
    openSheet('<div class="sheet-head"><h3>' + (item ? '编辑待办' : '添加待办') + '</h3><button class="sheet-close" data-act="closeSheet">×</button></div>' +
      '<div class="field"><label>要做什么</label><input id="todoTitle" maxlength="80" value="' + esc(item ? item.title : '') + '" placeholder="例如：复习四级听力"></div>' +
      '<div class="field"><label>日期</label><input id="todoDate" type="date" value="' + esc(item ? item.date : defaultDate) + '"></div>' +
      '<div class="form-grid"><div class="field"><label>开始时间（可空）</label><input id="todoStart" type="time" value="' + esc(item ? item.start : '') + '"></div><div class="field"><label>结束时间</label><input id="todoEnd" type="time" value="' + esc(item ? item.end : '') + '"></div></div>' +
      '<div class="field"><label>备注</label><textarea id="todoNote" maxlength="300" placeholder="可留空">' + esc(item ? item.note : '') + '</textarea></div>' +
      '<button class="btn primary wide" data-act="saveTodo">保存待办</button>' + (item ? '<button class="btn danger-ghost wide" data-act="deleteTodo" data-id="' + esc(item.id) + '">删除</button>' : ''));
    setTimeout(function () { var el = $('todoTitle'); if (el) el.focus(); }, 80);
  }
  function saveTodo() {
    var result = TD.create({ id: ui.editingTodo || '', title: $('todoTitle').value, date: $('todoDate').value, start: $('todoStart').value, end: $('todoEnd').value, note: $('todoNote').value });
    if (!result.ok) { toast(result.error); return; }
    closeSheet(); renderDaily(); toast('待办已保存到本机');
  }
  function deleteTodo(id) {
    if (!confirm('删除这条待办？')) return;
    var result = TD.remove(id);
    if (result.ok) { closeSheet(); renderDaily(); toast('待办已删除'); } else toast(result.error);
  }
  function exportCalendar() {
    try {
      var text = ICS.build(state);
      downloadText('新大课表-' + S.isoDate(new Date()) + '.ics', 'text/calendar', text);
      toast('课程与考试已导出为系统日历文件');
    } catch (e) { toast('日历导出失败：' + e.message); }
  }
  function renderLinks() {
    if (!els.linksContent) return;
    var links = loadLinks();
    var html = '<div class="menu-card"><div class="menu-title">我的常用链接</div>';
    links.forEach(function (link) {
      html += '<div class="detail-row"><span>' + icon('link') + ' ' + esc(link.name) + '</span><span><a class="btn soft sm" href="' + esc(link.url) + '" target="_blank" rel="noopener noreferrer">打开</a> <button class="icon-btn" data-act="editLink" data-id="' + esc(link.id) + '" aria-label="编辑' + esc(link.name) + '">' + icon('edit') + '</button></span></div>';
    });
    html += '</div><p class="footnote">只有主动点击“打开”才会访问对应网站；链接名称和地址仅保存在本机。</p>';
    els.linksContent.innerHTML = html;
  }
  function openLinkForm(id) {
    var item = id ? loadLinks().filter(function (link) { return link.id === id; })[0] : null;
    ui.editingLink = item ? item.id : null;
    openSheet('<div class="sheet-head"><h3>' + (item ? '编辑链接' : '添加链接') + '</h3><button class="sheet-close" data-act="closeSheet">×</button></div>' +
      '<div class="field"><label>名称</label><input id="linkName" maxlength="40" value="' + esc(item ? item.name : '') + '" placeholder="例如：学院官网"></div>' +
      '<div class="field"><label>http(s) 地址</label><input id="linkURL" type="url" value="' + esc(item ? item.url : 'https://') + '"></div>' +
      '<button class="btn primary wide" data-act="saveLink">保存链接</button>' + (item ? '<button class="btn danger-ghost wide" data-act="deleteLink" data-id="' + esc(item.id) + '">删除</button>' : ''));
  }
  function saveLink() {
    var name = $('linkName').value.trim(), url = $('linkURL').value.trim();
    if (!name || !validHttpURL(url)) { toast('请填写名称和有效的 http(s) 地址'); return; }
    var list = loadLinks(), found = false;
    list.forEach(function (link) { if (link.id === ui.editingLink) { link.name = name; link.url = url; found = true; } });
    if (!found) list.push({ id: 'link-' + Date.now().toString(36), name: name, url: url });
    if (saveLinks(list)) { closeSheet(); renderLinks(); toast('链接已保存'); }
  }
  function deleteLink(id) {
    if (!confirm('删除这个常用链接？')) return;
    if (saveLinks(loadLinks().filter(function (link) { return link.id !== id; }))) { closeSheet(); renderLinks(); toast('链接已删除'); }
  }

  /* ---------------------------------------------------------------- 周切换 */

  function setWeek(w) {
    w = Math.max(1, Math.min(state.settings.totalWeeks, w));
    if (w === ui.week) return;
    ui.week = w;
    renderHero();
    renderWeekStrip();
    renderTimetable();
    renderNext();
    renderNowLine();
  }

  function gotoToday() {
    var w = S.currentWeek(state);
    if (ui.week === w) {
      toast('已经是本周了');
    } else {
      ui.week = w;
      renderHero();
      renderWeekStrip();
      renderTimetable();
      renderNext();
      renderNowLine();
      toast('回到第 ' + w + ' 周');
    }
    ui.selectedDay = new Date().getDay() || 7;
    renderDaily();
    switchTab('schedule');
    global.scrollTo({ top: 0, behavior: 'auto' });
  }

  function switchTab(name, silent) {
    if (ui.tab === 'assistant' && name !== 'assistant' && aiController) aiController.abort();
    var prevTab = ui.tab;
    ui.tab = name;
    var navName = (name === 'plan' || name === 'exams' || name === 'days' || name === 'diary' || name === 'grades' || name === 'links') ? 'features' : name;
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (t) {
      var selected = t.getAttribute('data-tab') === navName;
      t.classList.toggle('is-active', selected);
      t.setAttribute('aria-current', selected ? 'page' : 'false');
    });
    Array.prototype.forEach.call(document.querySelectorAll('.view'), function (v) {
      v.classList.toggle('is-active', v.getAttribute('data-view') === name);
    });
    /* 方向性转场：进子页从右推入，返回从左回推，同级切换交叉淡入 */
    var entering = document.querySelector('.view[data-view="' + name + '"]');
    if (entering) {
      entering.classList.remove('nav-forward', 'nav-back');
      var depth = { schedule: 0, assistant: 0, features: 0, me: 0, plan: 1, exams: 1, days: 1, diary: 1, grades: 1, links: 1 };
      if (prevTab && prevTab !== name) {
        var dp = depth[prevTab] || 0, dn = depth[name] || 0;
        if (dn > dp) entering.classList.add('nav-forward');
        else if (dn < dp) entering.classList.add('nav-back');
      }
      void entering.offsetWidth;
    }
    /* 底栏玻璃滑块跟着走 */
    var bar = document.querySelector('.tabbar');
    if (bar) {
      var tabIndex = { schedule: 0, assistant: 1, features: 2, me: 3 }[navName];
      if (typeof tabIndex === 'number') bar.style.setProperty('--tb-i', tabIndex);
    }
    if (name === 'exams') renderExams();
    if (name === 'me') renderMe();
    if (name === 'plan') renderPlan();
    if (name === 'days') renderCountdowns();
    if (name === 'diary') renderDiary();
    if (name === 'assistant') renderAssistant();
    if (name === 'schedule') renderNowLine();
    if (!silent) global.scrollTo({ top: 0, behavior: 'auto' });
  }

  /* ---------------------------------------------------------------- 弹层 */

  function openSheet(html) {
    if (sheetTimer) { clearTimeout(sheetTimer); sheetTimer = null; }
    els.sheetBody.innerHTML = html;
    els.sheet.hidden = false;
    els.backdrop.hidden = false;
    document.body.style.overflow = 'hidden';
    global.requestAnimationFrame(function () {
      els.sheet.classList.add('is-open');
      els.backdrop.classList.add('is-open');
    });
    els.sheet.scrollTop = 0;
    setOverlay(true);
  }

  /* 让原生知道「现在有弹层」：返回键先关弹层，而不是直接退出 App。 */
  function setOverlay(open) {
    var b = bridge();
    if (b && typeof b.setOverlay === 'function') {
      try { b.setOverlay(!!open); } catch (e) { /* 老壳没有这个方法，忽略 */ }
    }
  }

  global.__xjuBack = function () {
    if (els.sheet && !els.sheet.hidden) {
      closeSheet();
      return true;
    }
    return false;
  };

  function closeSheet() {
    if (!els.sheet || els.sheet.hidden) return;
    setOverlay(false);
    els.sheet.classList.remove('is-open');
    els.backdrop.classList.remove('is-open');
    document.body.style.overflow = '';
    sheetTimer = setTimeout(function () {
      els.sheet.hidden = true;
      els.backdrop.hidden = true;
      els.sheetBody.innerHTML = '';
      sheetTimer = null;
    }, 340);
    ui.editingCourse = null;
    ui.editingExam = null;
    ui.editingEvent = null;
    ui.editingDiary = null;
    ui.editingPhotos = [];
  }

  function sheetHead(title, sub) {
    return '<div class="sheet-head"><div><h2>' + title + '</h2>' +
      (sub ? '<p>' + sub + '</p>' : '') + '</div>' +
      '<button class="sheet-close" data-act="closeSheet" aria-label="关闭">' + icon('close') + '</button></div>';
  }

  /* ---------------------------------------------------------------- 导入 */

  function bridge() { return global.AndroidBridge || null; }

  function hasNativeCapture() {
    var b = bridge();
    return !!(b && typeof b.openJwxt === 'function');
  }

  function openImport() {
    var native = hasNativeCapture();
    var html = sheetHead('导入课表', '从教务系统带回你的课程与考试');
    html += '<div class="import-hero"><div class="ih-icon">' + icon('upload') + '</div>' +
      '<div><b>新疆大学教务系统</b><p>jwxt.xju.edu.cn · 青果平台<br>不保存账号密码，只读取你抓取的页面</p></div></div>';

    if (native) {
      html += '<button class="btn primary block" data-act="bridgeOpen">' + icon('arrow') +
        '打开教务系统并登录</button>' +
        '<p class="hint">登录后进入 <b>教学安排 → 学生个人课表</b> 或 <b>课程考试 → 考试安排表</b>，点右上角「抓取本页」返回即可。校外网络请先点顶部 <b>「校外入口」</b> 登录 WebVPN，再从资源列表进教务系统。</p>';
    }

    html += '<button class="btn soft block" data-act="pickFile">' + icon('file') +
      '选择保存的页面文件（.html）</button>' +
      '<input type="file" id="importFile" accept=".html,.htm,.txt,text/html,text/plain" hidden>' +
      '<p class="hint">网页版用法：在电脑登录教务系统，把课表页「另存为」HTML，传到手机后从这里选文件。</p>';

    html += '<div class="field" style="margin-top:16px"><label>或粘贴课表文本 <span>每行一门课</span></label>' +
      '<textarea class="textarea" id="importText" placeholder="高等数学 | 张老师 | A201 | 周一 | 1-2节 | 1-16周&#10;大学英语 | 李老师 | B305 | 周三 | 3-4节 | 1-16周"></textarea></div>' +
      '<button class="btn primary block" data-act="parseImport">识别并预览</button>';

    html += '<details style="margin-top:16px"><summary style="font-size:11px;color:var(--muted);cursor:pointer">怎么从教务系统拿到页面？</summary>' +
      '<div class="steps">' +
      '<div class="step"><span>电脑打开 <b>jwxt.xju.edu.cn</b>，登录后进入「教学安排 → 学生个人课表」。</span></div>' +
      '<div class="step"><span>在页面空白处右键 →「另存为」，格式选 <b>网页，仅 HTML</b>。</span></div>' +
      '<div class="step"><span>把文件传到手机，点上面的「选择页面文件」。</span></div>' +
      '<div class="step"><span>识别后会先预览，确认无误再保存。</span></div>' +
      '</div></details>';

    openSheet(html);
  }

  function readFile(file) {
    if (!file || file.size > SEC.MAX_HTML_BYTES) { toast('导入文件超过 5MB 上限，未读取'); return; }
    var reader = new FileReader();
    reader.onload = function () {
      var buf = reader.result;
      var text = decodeBuffer(buf);
      if (!text) {
        toast('文件读取失败，请换一个文件试试');
        return;
      }
      handleImport(text, file.name || '页面文件');
    };
    reader.onerror = function () { toast('文件读取失败'); };
    reader.readAsArrayBuffer(file);
  }

  function decodeBuffer(buf) {
    var bytes = new Uint8Array(buf);
    var head = '';
    var n = Math.min(bytes.length, 4096);
    for (var i = 0; i < n; i++) head += String.fromCharCode(bytes[i]);
    var m = /charset\s*=\s*["']?([\w-]+)/i.exec(head);
    var enc = m ? m[1].toLowerCase() : 'utf-8';
    if (enc === 'gb2312' || enc === 'gbk' || enc === 'gb18030') enc = 'gbk';
    var text = '';
    try {
      text = new TextDecoder(enc).decode(buf);
    } catch (e) {
      text = new TextDecoder('utf-8').decode(buf);
    }
    return text;
  }

  function handleImport(text, label) {
    var payloadCheck = SEC.checkHTML(text);
    if (!payloadCheck.ok) { toast(payloadCheck.error); return; }
    var result = P.parse(text, { totalWeeks: state.settings.totalWeeks });
    if (!result.ok) {
      showImportFailure(text, label, result);
      return;
    }
    ui.importResult = result;
    ui.importSource = label || '';
    renderImportPreview();
  }

  // 抓取成功但没解析出课表时，把「抓到了什么」告诉用户，而不是只弹一个 toast。
  // WebVPN 常把教务页放进 iframe；表格数量 / 嵌入文档数量能直接区分
  // 「页面没抓对」和「抓对了但表格结构不认识」。
  function showImportFailure(text, label, result) {
    var raw = String(text || '');
    var tables = (raw.match(/<table\b/gi) || []).length;
    var frames = (raw.match(/<!--\s*XJU_IFRAME\s*-->/g) || []).length;
    var kb = Math.max(1, Math.round(raw.length / 1024));
    var warnings = (result && result.warnings && result.warnings.length)
      ? result.warnings
      : ['没有识别出课程或考试。'];
    var html = sheetHead('没识别出课表', '页面抓取成功，但没有找到能解析的课程表格');
    html += '<div class="warn-box">' + warnings.map(esc).join('<br>') + '</div>';
    html += '<div class="preview-stats">' +
      '<div class="preview-stat"><b>' + kb + '</b><span>KB 内容</span></div>' +
      '<div class="preview-stat"><b>' + tables + '</b><span>个表格</span></div>' +
      '<div class="preview-stat"><b>' + frames + '</b><span>个嵌入页</span></div></div>';
    var safeSource = String(label || '未知页面').replace(/[?#].*$/, '').slice(0, 120);
    html += '<p class="hint">来源：' + esc(safeSource) + '</p>';
    html += '<p class="hint">请确认：① 已登录教务系统；② 当前页面是「学生个人课表」或「考试安排表」；' +
      '③ 不是 WebVPN 首页或登录页。若表格数大于 0，说明页面抓对了，是表格结构还没适配。</p>';
    html += '<div class="btn-row" style="margin-top:16px">' +
      '<button class="btn soft" data-act="openImport">手动导入</button>' +
      '<button class="btn primary" data-act="retryCapture">重新抓取</button></div>';
    html += '<button class="btn ghost block" style="margin-top:9px" data-act="closeSheet">关闭</button>';
    openSheet(html);
    ui.importSource = label || '';
  }

  function renderImportPreview() {
    var r = ui.importResult;
    if (!r) return;
    var html = sheetHead('识别结果', '来自：' + esc(ui.importSource || '导入内容'));
    if (r.warnings && r.warnings.length) {
      html += '<div class="warn-box">' + r.warnings.map(esc).join('<br>') + '</div>';
    }
    html += '<div class="preview-stats">' +
      '<div class="preview-stat"><b>' + r.courses.length + '</b><span>门课程</span></div>' +
      '<div class="preview-stat"><b>' + (r.summary ? r.summary.sessions : 0) + '</b><span>个时段</span></div>' +
      '<div class="preview-stat"><b>' + r.exams.length + '</b><span>场考试</span></div></div>';

    if (r.courses.length) {
      html += '<div class="section-label">课程预览 <em>' + r.courses.length + ' 门</em></div><ul class="preview-list">';
      r.courses.slice(0, 8).forEach(function (c, i) {
        var col = S.colorOf(c.color, ui.theme);
        html += '<li><i style="background:' + col.bar + '"></i><b>' + esc(c.name) + '</b>' +
          '<span>' + c.sessions.length + ' 个时段</span></li>';
      });
      html += '</ul>';
      if (r.courses.length > 8) html += '<p class="hint">还有 ' + (r.courses.length - 8) + ' 门课未展开显示。</p>';
    }

    if (r.exams.length) {
      html += '<div class="section-label">考试预览 <em>' + r.exams.length + ' 场</em></div><ul class="preview-list">';
      r.exams.slice(0, 6).forEach(function (e) {
        html += '<li><b>' + esc(e.name) + '</b><span>' + esc(e.date) + ' ' + esc(e.start) + '</span></li>';
      });
      html += '</ul>';
    }

    html += '<div class="btn-row" style="margin-top:18px">';
    html += '<button class="btn soft" data-act="openImport">重新选择</button>';
    if (state.courses.length || state.exams.length) {
      html += '<button class="btn primary" data-act="applyImport" data-mode="merge">合并到现有</button></div>';
      html += '<button class="btn ghost block" style="margin-top:9px" data-act="applyImport" data-mode="replace">替换现有数据</button>';
    } else {
      html += '<button class="btn primary" data-act="applyImport" data-mode="replace">保存到课表</button></div>';
    }
    openSheet(html);
  }

  function applyImport(mode) {
    var r = ui.importResult;
    if (!r) return;
    if (mode === 'replace') {
      state.courses = r.courses;
      state.exams = r.exams;
      state.meta.demo = false;
    } else {
      state.courses = P.mergeCourses(state.courses.concat(r.courses));
      var seen = {};
      state.exams = state.exams.concat(r.exams).filter(function (e) {
        var k = e.name + '|' + e.date + '|' + e.start;
        if (seen[k]) return false;
        seen[k] = 1;
        return true;
      });
      state.meta.demo = false;
    }
    state.meta.source = r.kind || 'import';
    state.meta.updatedAt = Date.now();
    state.exams.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    ui.demoPreview = false;
    save();
    ui.importResult = null;
    closeSheet();
    switchTab('schedule');
    renderAll();
    var clashedEvents = state.events.filter(function (ev) {
      return S.eventConflicts(state, ev).length > 0;
    }).length;
    toast('已导入 ' + r.courses.length + ' 门课、' + r.exams.length + ' 场考试' +
      (clashedEvents ? ' · ' + clashedEvents + ' 项个人安排与课程冲突' : ''));
  }

  function bridgeOpen() {
    var b = bridge();
    if (!b || typeof b.openJwxt !== 'function') {
      toast('当前环境不支持直接打开，请用文件导入');
      return;
    }
    try {
      b.openJwxt();
      toast('登录后进入课表页，点右上角「抓取本页」');
    } catch (e) {
      toast('无法打开教务系统');
    }
  }

  function consumeCapture() {
    var b = bridge();
    if (!b || typeof b.takeCapture !== 'function') return false;
    var raw = '';
    try { raw = b.takeCapture(); } catch (e) { return false; }
    if (!raw) return false;
    var html = raw;
    var label = '教务系统页面';
    try {
      var obj = JSON.parse(raw);
      if (obj && obj.html) {
        html = obj.html;
        label = obj.url || label;
      }
    } catch (e) { /* raw html */ }
    if (!html || html.length < 30) {
      toast('抓取到的内容为空，请重新抓取');
      return false;
    }
    var kind = (XJU.Parser && XJU.Parser.detectPageKind) ? XJU.Parser.detectPageKind(html) : 'unknown';
    if (kind === 'grades') {
      handleGradeImport(html, label);
      return true;
    }
    handleImport(html, label);
    return true;
  }

  /* ---------------------------------------------------------------- 成绩 */

  function gradeMenuSub() {
    var st = S.gradeStats(state.grades);
    if (!st.count) return '导入教务系统成绩页后自动汇总';
    if (!st.numeric && st.gpa == null) return st.count + ' 门 · 成绩已记录';
    var bits = [st.count + ' 门'];
    if (st.weighted != null) bits.push('加权平均 ' + st.weighted.toFixed(1));
    if (st.gpa != null) bits.push('学业绩点 ' + st.gpa.toFixed(2));
    return bits.join(' · ');
  }

  function scoreText(g) {    if (g.score !== null && g.score !== undefined && String(g.score).trim() !== '') return String(g.score);
    return '—';
  }

  /** 课程绩点：优先用教务系统给的，没给就按新大规则由成绩换算。 */
  function gradePoint(g) {
    if (typeof g.point === 'number') return g.point;
    return S.coursePoint(g.score);
  }

  function gradeRowHtml(g) {
    var level = S.scoreLevel(g.score);
    var p = gradePoint(g);
    var point = p == null ? '—' : (Math.round(p * 10) / 10).toFixed(1);
    var credit = typeof g.credit === 'number' ? g.credit : null;
    var bits = [];
    if (g.nature) bits.push(g.nature);
    bits.push(credit !== null ? credit + ' 学分' : '学分未标注');
    return '<div class="grade-row">' +
      '<div class="gr-main"><b>' + esc(g.name) + '</b><span>' + esc(bits.join(' · ')) + '</span></div>' +
      '<div class="gr-mark is-' + level + '">' +
        '<b class="gr-score is-' + level + '">' + esc(scoreText(g)) + '</b>' +
        '<span>绩点 ' + point + '</span></div></div>';
  }

  function gradeGroupsHtml(list) {
    var order = [];
    var groups = {};
    list.forEach(function (g) {
      var t = g.term || '未标注学期';
      if (!groups[t]) { groups[t] = []; order.push(t); }
      groups[t].push(g);
    });
    order.sort(function (a, b) {
      if (a === '未标注学期') return 1;
      if (b === '未标注学期') return -1;
      return a < b ? 1 : a > b ? -1 : 0;
    });
    var html = '';
    order.forEach(function (t) {
      var items = groups[t];
      var st = S.gradeStats(items);
      html += '<div class="grade-term"><span>' + esc(t) + '</span><em>' + items.length + ' 门 · ' +
        st.earned.toFixed(1) + ' 学分</em></div>';
      html += '<div class="grade-list">' + items.map(gradeRowHtml).join('') + '</div>';
    });
    return html;
  }

  function gradeStatHtml(st) {
    var weighted = st.weighted == null ? '—' : st.weighted.toFixed(1);
    var gpa = st.gpa == null ? '—' : st.gpa.toFixed(2);
    return '<div class="grade-stats">' +
      '<div class="gs-item"><b>' + gpa + '</b><span>学业绩点</span></div>' +
      '<div class="gs-item"><b>' + st.earned.toFixed(1) + '</b><span>已获学分</span></div>' +
      '<div class="gs-item"><b>' + weighted + '</b><span>加权平均分</span></div></div>';
  }

  /** 绩点说明卡：公式 + 学分绩点合计 + 试算入口。 */
  /* 绩点试算：一行一门，改数字即时重算，不写回成绩。 */
  function gpaRowsFromGrades() {
    var rows = (state.grades || []).filter(function (g) {
      return gradePoint(g) != null;
    }).map(function (g) {
      return {
        name: g.name,
        credit: typeof g.credit === 'number' ? String(g.credit) : '',
        score: String(g.score == null ? '' : g.score).trim()
      };
    });
    if (!rows.length) rows.push({ name: '', credit: '', score: '' });
    return rows;
  }

  function gpaRowHtml(r, i) {
    var p = S.coursePoint(r.score);
    var credit = Number(r.credit);
    var d = p != null && !isNaN(credit) && credit > 0 ? (p * credit) : null;
    return '<div class="gpa-row">' +
      '<input class="input gpa-in" type="text" inputmode="decimal" value="' + esc(r.score) +
        '" placeholder="成绩" data-gpa="score" data-i="' + i + '" aria-label="第 ' + (i + 1) + ' 门成绩">' +
      '<input class="input gpa-in" type="text" inputmode="decimal" value="' + esc(r.credit) +
        '" placeholder="学分" data-gpa="credit" data-i="' + i + '" aria-label="第 ' + (i + 1) + ' 门学分">' +
      '<em class="gpa-tp">' + (p == null ? '—' : (Math.round(p * 10) / 10).toFixed(1)) + '</em>' +
      '<em class="gpa-dp">' + (d == null ? '—' : d.toFixed(2)) + '</em>' +
      '<button class="icon-btn gpa-del" data-act="gpaDelRow" data-i="' + i + '" aria-label="删除第 ' + (i + 1) + ' 行">' + icon('close') + '</button>' +
      '</div>';
  }

  function gpaScaleHtml() {
    var rows = [[90, 100, 4.0, 5.0], [85, 89, 3.5, 3.9], [80, 84, 3.0, 3.4], [75, 79, 2.5, 2.9],
      [70, 74, 2.0, 2.4], [65, 69, 1.5, 1.9], [60, 64, 1.0, 1.4], [0, 59, 0, 0]];
    return '<div class="gpa-scale">' + rows.map(function (r) {
      return '<span><b>' + r[0] + '–' + r[1] + '</b><em>' + (r[0] === r[2] ? '0' : r[2].toFixed(1) + '–' + r[3].toFixed(1)) + '</em></span>';
    }).join('') + '</div>';
  }

  function openGpaCalc(reset) {
    if (reset || !ui.gpaRows) ui.gpaRows = gpaRowsFromGrades();
    var html = sheetHead('绩点计算', '按新疆大学《学籍管理规定》第二十六条换算 · 只在本机计算');
    html += '<div class="gpa-result"><b id="gpaCalcValue">—</b><span>学业绩点</span>' +
      '<em id="gpaCalcSub">—</em></div>';
    html += '<div class="gpa-head-row"><span>成绩</span><span>学分</span><span>绩点</span><span>学分绩</span><span></span></div>';
    html += '<div class="gpa-rows" id="gpaCalcRows">' + ui.gpaRows.map(gpaRowHtml).join('') + '</div>';
    html += '<div class="sheet-actions gpa-actions">' +
      '<button class="btn soft" data-act="gpaAddRow">' + icon('plus') + '加一门</button>' +
      '<button class="btn ghost" data-act="gpaReset">用我的成绩</button></div>';
    html += '<p class="gpa-scale-title">换算表</p>' + gpaScaleHtml();
    html += '<p class="gpa-note">成绩填百分制，也可直接写「优秀 / 良好 / 中等 / 合格 / 不合格」；等级制按下限折算。</p>';
    openSheet(html);
    refreshGpaCalc();
  }

  function refreshGpaCalc(rebuild) {
    var rows = ui.gpaRows || [];
    var sum = 0, creditSum = 0, counted = 0;
    rows.forEach(function (r) {
      var credit = Number(r.credit);
      var p = S.coursePoint(r.score);
      if (p == null || isNaN(credit) || credit <= 0) return;
      sum += p * credit;
      creditSum += credit;
      counted++;
    });
    var val = document.getElementById('gpaCalcValue');
    var sub = document.getElementById('gpaCalcSub');
    if (val) val.textContent = creditSum > 0 ? (Math.round(sum / creditSum * 100) / 100).toFixed(2) : '—';
    if (sub) {
      sub.textContent = creditSum > 0
        ? counted + ' 门 · 学分绩点 ' + sum.toFixed(2) + ' ÷ ' + (Math.round(creditSum * 10) / 10) + ' 学分'
        : '填上成绩和学分就能算';
    }
    var box = document.getElementById('gpaCalcRows');
    if (!box) return;
    if (rebuild) {
      box.innerHTML = rows.map(gpaRowHtml).join('');
      return;
    }
    // 键入时不重建 DOM，只就地改这一行的绩点与学分绩，避免输入框失焦。
    Array.prototype.forEach.call(box.querySelectorAll('.gpa-row'), function (rowEl, i) {
      var r = rows[i];
      if (!r) return;
      var p = S.coursePoint(r.score);
      var credit = Number(r.credit);
      var d = p != null && !isNaN(credit) && credit > 0 ? p * credit : null;
      var tpEl = rowEl.querySelector('.gpa-tp');
      var dpEl = rowEl.querySelector('.gpa-dp');
      if (tpEl) tpEl.textContent = p == null ? '—' : (Math.round(p * 10) / 10).toFixed(1);
      if (dpEl) dpEl.textContent = d == null ? '—' : d.toFixed(2);
    });
  }

  function gradeEmptyHtml() {
    return '<div class="empty-card grade-empty">' +
      '<h3>还没有成绩记录</h3>' +
      '<p>在教务系统打开「成绩查询」，回到这里点「抓取本页」；也可以在电脑端另存页面后粘贴成绩文本。</p>' +
      '</div>';
  }

  /** 成绩分布：只统计数字分，等级制/通过制单独计数说明。 */
  function gradeChartHtml(list) {
    // 五档：柱高 = 该档门数（最高一档满格），柱底压在一条基线上当坐标轴。
    var bands = [
      { label: '90+', min: 90, max: Infinity, n: 0 },
      { label: '80-89', min: 80, max: 90, n: 0 },
      { label: '70-79', min: 70, max: 80, n: 0 },
      { label: '60-69', min: 60, max: 70, n: 0 },
      { label: '不足 60', min: -Infinity, max: 60, n: 0 }
    ];
    var others = 0, numeric = 0, sum = 0, high = null, nums = [];
    list.forEach(function (g) {
      var raw = String((g && g.score != null) ? g.score : '').trim();
      if (!/^-?\d+(\.\d+)?$/.test(raw)) { others++; return; }
      var n = Number(raw);
      numeric++;
      nums.push(n);
      sum += n;
      if (high === null || n > high) high = n;
      for (var i = 0; i < bands.length; i++) {
        if (n >= bands[i].min && n < bands[i].max) { bands[i].n++; break; }
      }
    });
    // 0 门：不画图；1–2 门：样本太少，直方图只会被误读，直接把分数列出来。
    if (!numeric) {
      return '<p class="grade-note">本科目都是等级制 / 通过制成绩，不参与均分和分布统计。</p>';
    }
    if (numeric < 3) {
      nums.sort(function (a, b) { return b - a; });
      return '<p class="grade-note">只有 ' + numeric + ' 门数字成绩：' + nums.join('、') + ' 分，样本太少，暂不画分布。</p>';
    }
    var avg = Math.round(sum / numeric * 10) / 10;
    var maxN = 0;
    bands.forEach(function (b) { if (b.n > maxN) maxN = b.n; });
    var cols = bands.map(function (b) {
      var h = maxN ? Math.max(Math.round(b.n / maxN * 100), b.n ? 8 : 0) : 0;
      return '<div class="gc-col' + (b.n ? '' : ' is-zero') + '">' +
        '<b class="gc-n">' + b.n + '</b>' +
        '<span class="gc-stem"><i class="gc-fill" style="height:' + h + '%"></i></span>' +
        '</div>';
    }).join('');
    var axis = bands.map(function (b) { return '<span>' + b.label + '</span>'; }).join('');
    var summary = bands.map(function (b) { return b.label + ' ' + b.n + ' 门'; }).join('，');
    return '<div class="grade-chart" role="img" aria-label="成绩分布：' + summary + '；算术均分 ' + avg + '，最高 ' + high + '">' +
      '<div class="grade-chart-head"><b>成绩分布</b>' +
        '<span class="gc-mean">算术均分<em>' + avg + '</em></span></div>' +
      '<div class="gc-cols">' + cols + '</div>' +
      '<div class="gc-axis">' + axis + '</div>' +
      '<p class="grade-chart-foot">' + numeric + ' 门进入统计 · 最高 <em>' + high + '</em> 分 · 柱高按门数，最高一档满格</p>' +
      '</div>';
  }

  function openGrades() {
    var list = state.grades || [];
    var st = S.gradeStats(list);
    var sub = list.length
      ? '共 ' + st.count + ' 门 · ' + (st.numeric === st.count ? '全部计分' : st.numeric + ' 门计分、' + (st.count - st.numeric) + ' 门等级制')
      : '导入成绩页后自动汇总';
    var html = sheetHead('我的成绩', sub);
    if (!list.length) {
      html += gradeEmptyHtml();
      html += '<div class="sheet-actions"><button class="btn primary" data-act="gradesImport">导入成绩</button></div>';
      openSheet(html);
      return;
    }
    html += gradeStatHtml(st);
    html += gradeChartHtml(list);
    if (st.failed) {
      html += '<p class="grade-warn">有 ' + st.failed + ' 门未通过，记得看补考与重修安排。</p>';
    }
    html += gradeGroupsHtml(list);
    var stamp = '';
    if (state.gradeMeta && state.gradeMeta.updatedAt) {
      var gd = new Date(state.gradeMeta.updatedAt);
      stamp = '更新于 ' + (gd.getMonth() + 1) + ' 月 ' + gd.getDate() + ' 日 ' +
        ('0' + gd.getHours()).slice(-2) + ':' + ('0' + gd.getMinutes()).slice(-2);
    }
    html += '<p class="grade-note">' + (stamp ? esc(stamp) + ' · ' : '') +
      '加权平均分只算百分制课程；学业绩点含等级制折算</p>';
    html += '<div class="sheet-actions">' +
      '<button class="btn soft" data-act="gradesImport">重新导入</button>' +
      '<button class="btn danger" data-act="clearGrades">清空成绩</button></div>';
    openSheet(html);
  }

  function openGradeImport() {
    var html = sheetHead('导入成绩', '从教务系统带回成绩，只读页面，不保存账号');
    var native = hasNativeCapture();
    if (native) {
      html += '<div class="import-hero"><span class="ih-icon">' + icon('shield') + '</span>' +
        '<div><b>在 App 里直接抓取</b><p>先打开教务系统 → 成绩查询 → 右上角「抓取本页」</p></div></div>' +
        '<button class="btn soft" data-act="gradesBridge">打开教务系统</button>';
    }
    html += '<div class="field grade-paste"><label>或粘贴成绩文本</label>' +
      '<textarea id="gradeText" class="input textarea" rows="5" placeholder="高等数学 5.0 92 4.0&#10;大学英语 3.0 优秀"></textarea>' +
      '<p class="form-hint">每行一门：课程名 学分 成绩 [绩点]</p></div>';
    html += '<div class="sheet-actions"><button class="btn primary" data-act="parseGradesText">识别并预览</button></div>';
    openSheet(html);
  }

  function renderGradePreview() {
    var list = ui.pendingGrades || [];
    var st = S.gradeStats(list);
    var html = sheetHead('识别结果', '来自 ' + esc(ui.pendingGradeLabel || '粘贴的文本'));
    html += '<p class="preview-line">共 <b>' + st.count + '</b> 门 · <b>' + st.credits.toFixed(1) + '</b> 学分' +
      (st.numeric ? ' · 加权平均 <b>' + st.weighted.toFixed(1) + '</b>' : '') +
      (st.failed ? ' · <i class="is-fail">' + st.failed + ' 门未通过</i>' : '') + '</p>';
    html += '<div class="grade-list">' + list.slice(0, 10).map(gradeRowHtml).join('') + '</div>';
    if (list.length > 10) html += '<p class="preview-more">还有 ' + (list.length - 10) + ' 门没列出…</p>';
    html += '<div class="sheet-actions">' +
      '<button class="btn soft" data-act="gradesImport">重新选</button>' +
      '<button class="btn primary" data-act="applyGrades">保存 ' + list.length + ' 门</button></div>';
    openSheet(html);
  }

  function handleGradeImport(text, label) {
    var payloadCheck = SEC.checkHTML(text);
    if (!payloadCheck.ok) { toast(payloadCheck.error); return; }
    var res;
    try {
      res = XJU.Parser.parseGrades(text || '');
    } catch (e) {
      res = { ok: false, grades: [], reason: '解析时出错：' + e.message };
    }
    if (!res || !res.ok || !res.grades || !res.grades.length) {
      var reason = (res && res.reason) || '这份页面里没有认到成绩表';
      openSheet(sheetHead('没认出成绩', '换一份页面再试') +
        '<div class="empty-card grade-empty"><h3>没能识别</h3><p>' + esc(reason) + '</p></div>' +
        '<div class="sheet-actions"><button class="btn soft" data-act="gradesImport">重新导入</button></div>');
      return;
    }
    ui.pendingGrades = res.grades;
    ui.pendingGradeLabel = label || '';
    renderGradePreview();
  }

  function applyGrades() {
    var list = ui.pendingGrades || [];
    if (!list.length) { toast('没有可保存的成绩'); return; }
    var added = 0;
    var updated = 0;
    list.forEach(function (g) {
      var found = -1;
      for (var i = 0; i < state.grades.length; i++) {
        var cur = state.grades[i];
        if (cur.name === g.name && (cur.term || '') === (g.term || '')) { found = i; break; }
      }
      if (found >= 0) { state.grades[found] = g; updated++; }
      else { state.grades.push(g); added++; }
    });
    state.gradeMeta = { source: ui.pendingGradeLabel || 'import', updatedAt: Date.now() };
    ui.pendingGrades = null;
    ui.pendingGradeLabel = '';
    save();
    renderMe();
    openGrades();
    toast('已保存 ' + added + ' 门新成绩' + (updated ? '，更新 ' + updated + ' 门' : ''));
  }

  function clearGrades() {
    if (!state.grades.length) { toast('还没有成绩'); return; }
    openSheet(sheetHead('清空成绩', '只删除成绩记录，课表不受影响') +
      '<div class="empty-card grade-empty"><h3>确定清空 ' + state.grades.length + ' 门成绩？</h3>' +
      '<p>清空后可以重新导入。</p></div>' +
      '<div class="sheet-actions"><button class="btn soft" data-act="grades">取消</button>' +
      '<button class="btn danger" data-act="clearGradesConfirm">确定清空</button></div>');
  }

  function clearGradesConfirm() {
    state.grades = [];
    state.gradeMeta = { source: '', updatedAt: null };
    save();
    renderMe();
    openGrades();
    toast('成绩已清空');
  }

  /* ------------------------------------------------------------ 课表图片 */

  function roundRect(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }

  function exportWeekImage(preview) {
    var week = ui.week;
    var days = S.layoutWeek(state, week);
    var periods = state.settings.periods;
    var W = 1120;
    var padX = 40;
    var headTop = 46;
    var gridTop = 236;
    var railW = 78;
    var rowH = 96;
    var H = gridTop + periods.length * rowH + 88;
    var colW = (W - padX * 2 - railW) / 7;
    var cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    var g = cv.getContext('2d');

    var bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#F5F7FA');
    bg.addColorStop(1, '#F5F7FA');
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);

    g.fillStyle = '#961E19';
    g.font = '600 66px "PingFang SC","Microsoft YaHei",sans-serif';
    g.textBaseline = 'top';
    g.fillText('第 ' + week + ' 周', padX, headTop);

    var dates = S.weekDates(state, week);
    var d0 = dates[0];
    var d6 = dates[6];
    var range = (d0.getMonth() + 1) + '月' + d0.getDate() + '日 – ' +
      (d6.getMonth() + 1) + '月' + d6.getDate() + '日';
    g.fillStyle = '#53647B';
    g.font = '400 26px "PingFang SC","Microsoft YaHei",sans-serif';
    g.fillText(state.settings.semesterName + ' · ' + range, padX, headTop + 84);
    g.textAlign = 'right';
    g.fillStyle = '#53647B';
    g.fillText('新大课表 · XINJIANG UNIVERSITY', W - padX, headTop + 12);
    g.textAlign = 'left';

    g.strokeStyle = 'rgba(150,30,25,.18)';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(padX, headTop + 150);
    g.lineTo(W - padX, headTop + 150);
    g.stroke();

    var i;
    var j;
    var todayIdx = S.todayDayIndex();
    g.textAlign = 'center';
    for (i = 0; i < 7; i++) {
      var cx = padX + railW + colW * i + colW / 2;
      g.fillStyle = (week === S.currentWeek(state) && i + 1 === todayIdx) ? '#961E19' : '#53647B';
      g.font = '500 24px "PingFang SC","Microsoft YaHei",sans-serif';
      g.fillText(S.WEEKDAYS[i], cx, gridTop - 62);
      g.fillStyle = '#182333';
      g.font = '600 34px "PingFang SC","Microsoft YaHei",sans-serif';
      g.fillText(String(dates[i].getDate()), cx, gridTop - 34);
    }

    g.textAlign = 'center';
    for (j = 0; j < periods.length; j++) {
      var ry = gridTop + j * rowH;
      g.strokeStyle = 'rgba(28,48,76,.12)';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(padX, ry);
      g.lineTo(W - padX, ry);
      g.stroke();
      g.fillStyle = '#53647B';
      g.font = '500 22px "PingFang SC","Microsoft YaHei",sans-serif';
      g.fillText(String(j + 1), padX + railW / 2, ry + 14);
      g.fillStyle = '#65758B';
      g.font = '400 17px "PingFang SC","Microsoft YaHei",sans-serif';
      g.fillText(periods[j].start, padX + railW / 2, ry + 42);
    }

    for (i = 0; i < 7; i++) {
      for (j = 0; j < days[i].length; j++) {
        var it = days[i][j];
        var col = S.colorOf(it.course.color, 'light');
        var bx = padX + railW + colW * i + 3;
        var bw = colW - 6;
        if (it.lanes && it.lanes > 1) {
          bw = (colW - 6) / it.lanes - 3;
          bx += (it.lane || 0) * ((colW - 6) / it.lanes);
        }
        var by = gridTop + (it.start - 1) * rowH + 4;
        var bh = (it.end - it.start + 1) * rowH - 8;
        g.fillStyle = col.bg;
        roundRect(g, bx, by, bw, bh, 10);
        g.fill();
        g.fillStyle = col.bar;
        roundRect(g, bx, by, 6, bh, 3);
        g.fill();
        g.fillStyle = col.fg;
        g.textAlign = 'left';
        g.font = '600 21px "PingFang SC","Microsoft YaHei",sans-serif';
        var name = String(it.course.name || '');
        var lines = [];
        var maxChars = Math.max(2, Math.floor((bw - 16) / 21));
        for (var k = 0; k < name.length && lines.length < 4; k += maxChars) {
          lines.push(name.slice(k, k + maxChars));
        }
        lines.forEach(function (line, idx) {
          g.fillText(line, bx + 12, by + 12 + idx * 25);
        });
        if (it.session.room && bh > 62) {
          g.fillStyle = col.fg;
          g.globalAlpha = 0.72;
          g.font = '400 17px "PingFang SC","Microsoft YaHei",sans-serif';
          g.fillText(String(it.session.room), bx + 12, by + bh - 28);
          g.globalAlpha = 1;
        }
      }
    }

    g.strokeStyle = 'rgba(28,48,76,.12)';
    g.lineWidth = 1;
    for (i = 0; i <= 7; i++) {
      var vx = padX + railW + colW * i;
      g.beginPath();
      g.moveTo(vx, gridTop - 78);
      g.lineTo(vx, gridTop + periods.length * rowH);
      g.stroke();
    }

    g.textAlign = 'left';
    g.fillStyle = '#65758B';
    g.font = '400 19px "PingFang SC","Microsoft YaHei",sans-serif';
    g.fillText('课程 · 日程 · 日记', padX, H - 52);
    g.textAlign = 'right';
    g.fillText('1924 – 新大课表', W - padX, H - 52);

    var dataUrl = cv.toDataURL('image/png');
    if (preview) {
      var pv = document.createElement('img');
      pv.src = dataUrl;
      pv.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;object-fit:contain;z-index:9999;background:#fff';
      document.body.appendChild(pv);
      return dataUrl;
    }
    var b = bridge();
    if (b && typeof b.saveImage === 'function') {
      try {
        b.saveImage(dataUrl);
        toast('课表图片已保存到相册');
        return;
      } catch (e) { /* 退回到下载 */ }
    }
    var a = document.createElement('a');
    a.href = dataUrl;
    a.download = '新大课表-第' + week + '周.png';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    toast('课表图片已生成');
  }

  /* ---------------------------------------------------------------- 提醒 */

  function combineDateTime(day, hhmm) {
    var parts = String(hhmm || '08:00').split(':');
    var h = parseInt(parts[0], 10);
    var m = parseInt(parts[1], 10);
    if (isNaN(h)) h = 8;
    if (isNaN(m)) m = 0;
    return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m, 0, 0);
  }

  function upcomingReminders() {
    var lead = state.settings.reminderLead || 0;
    if (!lead) return [];
    var now = Date.now();
    var out = [];
    var total = state.settings.totalWeeks || 18;
    var cur = S.currentWeek(state);
    [cur, cur + 1].forEach(function (w) {
      if (w < 1 || w > total) return;
      var dates = S.weekDates(state, w);
      var days = S.layoutWeek(state, w);
      days.forEach(function (list, di) {
        list.forEach(function (it) {
          var t = S.sessionTime(state, it.session);
          var start = combineDateTime(dates[di], t.start);
          var at = start.getTime() - lead * 60000;
          if (at <= now + 60000) return;
          out.push({
            at: at,
            start: start.getTime(),
            title: it.course.name,
            room: it.session.room || it.course.room || '',
            label: '第 ' + it.session.start + '–' + it.session.end + ' 节'
          });
        });
      });
    });
    out.sort(function (x, y) { return x.at - y.at; });
    return out.slice(0, 80);
  }

  function syncReminders(silent) {
    var b = bridge();
    var list = upcomingReminders();
    if (!b || typeof b.setReminders !== 'function') {
      if (!silent) toast('上课提醒在安卓 App 里生效，网页版不推送');
      return;
    }
    try {
      if (!list.length) {
        b.clearReminders();
        if (!silent) toast('已关闭上课提醒');
        return;
      }
      b.setReminders(JSON.stringify(list));
      if (!silent) toast('已安排 ' + list.length + ' 条上课提醒');
    } catch (e) {
      if (!silent) toast('提醒设置失败');
    }
  }

  function reminderSub() {
    var lead = state.settings.reminderLead || 0;
    if (!lead) return '关闭着，点开可以打开';
    return '课前 ' + lead + ' 分钟推通知';
  }

  /* -------------------------------------------------------------- 个人日程 */

  function planSub() {
    if (!state.events.length) return '自习、运动、社团，都能自己排';
    var clashes = 0;
    S.weekAgenda(state, S.currentWeek(state)).forEach(function (list) {
      list.forEach(function (it) {
        if (it.type === 'event') clashes += (it.conflicts || []).length;
      });
    });
    return '共 ' + state.events.length + ' 项' + (clashes ? ' · 本周 ' + clashes + ' 处冲突' : ' · 本周无冲突');
  }

  /* -------------------------------------------------------------- 重要日子倒数 */

  function saveCountdowns() {
    if (ui.demoPreview) return true;
    var ok = CD.save(countdownStorage, countdownItems);
    if (!ok) toast(CD.getLastError() || '倒数日保存失败');
    return ok;
  }

  function countdownDateLabel(item) {
    var a = S.parseISO(item.start), b = S.parseISO(item.end || item.start);
    if (!a || !b) return '日期待修正';
    var first = a.getFullYear() + '年' + (a.getMonth() + 1) + '月' + a.getDate() + '日';
    if (item.start === item.end || !item.end) return first + ' · ' + weekdayOfDate(a);
    return first + ' — ' + (b.getMonth() + 1) + '月' + b.getDate() + '日';
  }

  function countdownDaysHtml(item, large) {
    var st = item.status;
    if (st.kind === 'upcoming') return '<strong>' + st.days + '</strong><span>天后</span>';
    if (st.kind === 'today') return '<strong>今</strong><span>就是今天</span>';
    if (st.kind === 'ongoing') return '<strong>' + st.current + '</strong><span>共 ' + st.total + ' 天</span>';
    if (st.kind === 'past') return '<strong>✓</strong><span>已结束 ' + st.days + ' 天</span>';
    return '<strong>—</strong><span>' + (large ? '请修正日期' : '待修正') + '</span>';
  }

  function countdownItemHtml(item) {
    var st = item.status;
    var html = '<article class="countdown-item is-' + st.kind + '" data-category="' + esc(item.category) + '">' +
      '<button class="countdown-open" data-act="editCountdown" data-id="' + esc(item.id) + '" aria-label="编辑 ' + esc(item.title) + '">' +
      '<span class="countdown-item-date"><b>' + S.parseISO(item.start).getDate() + '</b><i>' + (S.parseISO(item.start).getMonth() + 1) + '月</i></span>' +
      '<span class="countdown-item-main"><b>' + esc(item.title) + '</b><span>' + countdownDateLabel(item) + '</span>' +
      (item.note ? '<small>' + esc(item.note) + '</small>' : '') + '</span>' +
      '<span class="countdown-days">' + countdownDaysHtml(item, false) + '</span></button>' +
      '<span class="countdown-item-foot"><i>' + esc(CD.CATEGORIES[item.category] || '自定义') + (item.custom ? ' · 我的记录' : ' · 默认收录') + (item.verifiedAt ? ' · 核对 ' + esc(item.verifiedAt) : '') + '</i>' +
      (item.sourceURL ? '<a href="' + esc(item.sourceURL) + '" target="_blank" rel="noopener noreferrer">核对来源 ↗</a>' : '') + '</span></article>';
    return html;
  }

  function renderCountdowns() {
    if (!els.countdownModule) return;
    var now = new Date();
    var all = CD.list(countdownItems, 'all', now);
    var next = null;
    for (var n = 0; n < all.length; n++) {
      if (all[n].status.kind !== 'past' && all[n].status.kind !== 'invalid') { next = all[n]; break; }
    }
    var html = '';

    if (next) {
      html += '<button class="countdown-spotlight is-' + next.status.kind + '" data-act="editCountdown" data-id="' + esc(next.id) + '">' +
        '<span class="countdown-spot-main"><i>' + esc(CD.CATEGORIES[next.category] || '重要日子') + ' · 最近的日子</i>' +
        '<b>' + esc(next.title) + '</b><span>' + countdownDateLabel(next) + '</span></span>' +
        '<span class="countdown-spot-days">' + countdownDaysHtml(next, true) + '</span></button>';
    }

    html += '<div class="countdown-filters" role="group" aria-label="倒数日分类">';
    var filters = [['all', '全部'], ['exam', '考试'], ['vacation', '假期'], ['holiday', '节日'], ['custom', '自定义']];
    filters.forEach(function (pair) {
      var active = ui.countdownFilter === pair[0];
      html += '<button data-act="filterCountdown" data-filter="' + pair[0] + '" class="' + (active ? 'is-active' : '') + '" aria-pressed="' + active + '">' + pair[1] + '</button>';
    });
    html += '</div>';

    var rows = CD.list(countdownItems, ui.countdownFilter, now);
    html += '<div class="countdown-list">';
    if (!rows.length) {
      html += '<div class="countdown-empty"><b>这个分类还没有日子</b><span>点上方「添加」，记录自己的重要日期。</span></div>';
    } else {
      var yearGroups = [];
      rows.forEach(function (item) {
        var year = String(item.start || '').slice(0, 4), group = null;
        for (var gi = 0; gi < yearGroups.length; gi++) if (yearGroups[gi].year === year) { group = yearGroups[gi]; break; }
        if (!group) { group = { year: year, items: [] }; yearGroups.push(group); }
        group.items.push(item);
      });
      yearGroups.forEach(function (group) {
        html += '<div class="section-label countdown-year" data-year="' + esc(group.year) + '">' + esc(group.year) + ' 年</div>';
        group.items.forEach(function (item) { html += countdownItemHtml(item); });
      });
    }
    html += '</div>';
    html += '<div class="countdown-winter" data-year="2027"><div><b>2027 年新疆地方节日 · 待官方公布</b>' +
      '<p>肉孜节、古尔邦节需等待自治区正式通知，不按历表推算，也不沿用 2026 年日期。</p></div></div>';

    var hasWinterStart = countdownItems.some(function (x) { return x.title.indexOf('寒假') >= 0 && x.title.indexOf('开始') >= 0; });
    var hasWinterEnd = countdownItems.some(function (x) { return x.title.indexOf('寒假') >= 0 && x.title.indexOf('结束') >= 0; });
    if (!hasWinterStart || !hasWinterEnd) {
      html += '<div class="countdown-winter"><div><b>寒假时间 · 待学校校历确认</b>' +
        '<p>新大校历需在一站式办事大厅或掌上新大查看。公开页暂未核实到具体起止日，因此没有代填。</p></div>' +
        '<div class="countdown-winter-actions">' +
        (!hasWinterStart ? '<button class="btn soft sm" data-act="addWinterStart">记寒假开始</button>' : '') +
        (!hasWinterEnd ? '<button class="btn soft sm" data-act="addWinterEnd">记寒假结束</button>' : '') +
        '<a href="https://net.xju.edu.cn/info/1129/1485.htm" target="_blank" rel="noopener noreferrer">校历查询方法 ↗</a></div></div>';
    }
    if (CD.getLastError()) html += '<p class="countdown-warning">' + esc(CD.getLastError()) + '</p>';
    html += '<div class="countdown-foot"><span>日期核对至 2026-11-26 · 倒数离线可用，来源链接需联网</span>' +
      '<button data-act="restoreCountdowns">恢复默认日期</button></div></div>';
    els.countdownModule.innerHTML = html;
  }

  function findCountdown(id) {
    for (var i = 0; i < countdownItems.length; i++) if (countdownItems[i].id === id) return countdownItems[i];
    return null;
  }

  function openCountdownForm(id, preset) {
    var item = id ? findCountdown(id) : null;
    ui.editingCountdown = item;
    var draft = item || preset || { title: '', category: 'custom', start: S.isoDate(new Date()), end: '', note: '', sourceName: '', sourceURL: '' };
    var html = sheetHead(item ? '编辑重要日子' : '添加重要日子', '按自然日倒数，所有修改只保存在本机');
    html += '<div class="field"><label for="cdTitle">日子名称</label>' +
      '<input class="input" id="cdTitle" maxlength="40" value="' + esc(draft.title || '') + '" placeholder="例如：四级考试 / 寒假开始" autocomplete="off"></div>';
    html += '<div class="field"><label for="cdCategory">分类</label><select class="select" id="cdCategory">';
    Object.keys(CD.CATEGORIES).forEach(function (key) {
      html += '<option value="' + key + '"' + (draft.category === key ? ' selected' : '') + '>' + CD.CATEGORIES[key] + '</option>';
    });
    html += '</select></div>';
    html += '<div class="row-2"><div class="field"><label for="cdStart">开始日期</label>' +
      '<input class="input" type="date" id="cdStart" value="' + esc(draft.start || '') + '" required></div>' +
      '<div class="field"><label for="cdEnd">结束日期 <span>单日可相同</span></label>' +
      '<input class="input" type="date" id="cdEnd" value="' + esc(draft.end || draft.start || '') + '"></div></div>';
    html += '<div class="field"><label for="cdNote">备注 <span>选填</span></label>' +
      '<textarea class="textarea countdown-note" id="cdNote" maxlength="200" placeholder="考试时间、放假安排、要准备的东西……">' + esc(draft.note || '') + '</textarea></div>';
    html += '<details class="countdown-source-edit"><summary>来源信息（选填）</summary>' +
      '<div class="field"><label for="cdSourceName">来源名称</label><input class="input" id="cdSourceName" maxlength="60" value="' + esc(draft.sourceName || '') + '" placeholder="例如：学院通知"></div>' +
      '<div class="field"><label for="cdSourceURL">来源链接</label><input class="input" type="url" id="cdSourceURL" maxlength="500" value="' + esc(draft.sourceURL || '') + '" placeholder="https://…"></div></details>';
    html += '<p class="form-hint">考试和校历如有调整，请以学校、考点或官方最新通知为准。</p>' +
      '<div class="btn-row"><button class="btn soft" data-act="closeSheet">取消</button>' +
      '<button class="btn primary" data-act="saveCountdown">' + icon('check') + '保存</button></div>';
    if (item) html += '<button class="btn danger block countdown-delete" data-act="deleteCountdown" data-id="' + esc(item.id) + '">' + icon('trash') + '删除这个日子</button>';
    openSheet(html);
  }

  function saveCountdownForm() {
    var input = {
      title: ($('cdTitle') || {}).value || '',
      category: ($('cdCategory') || {}).value || 'custom',
      start: ($('cdStart') || {}).value || '',
      end: ($('cdEnd') || {}).value || '',
      note: ($('cdNote') || {}).value || '',
      sourceName: ($('cdSourceName') || {}).value || '',
      sourceURL: ($('cdSourceURL') || {}).value || '',
      custom: ui.editingCountdown ? ui.editingCountdown.custom : true
    };
    var result = ui.editingCountdown ? CD.update(countdownItems, ui.editingCountdown.id, input) : CD.create(countdownItems, input);
    if (!result.ok) { toast(result.error); return; }
    var wasEditing = !!ui.editingCountdown;
    countdownItems = result.items;
    if (!saveCountdowns()) return;
    closeSheet();
    renderCountdowns();
    toast(wasEditing ? '重要日子已更新' : '重要日子已添加');
  }

  function deleteCountdown(id) {
    var item = findCountdown(id);
    if (!item || !global.confirm('删除「' + item.title + '」？默认日期以后仍可恢复。')) return;
    countdownItems = CD.remove(countdownItems, id);
    if (!saveCountdowns()) return;
    closeSheet();
    renderCountdowns();
    toast('已删除这个日子');
  }

  function restoreCountdowns() {
    if (!global.confirm('恢复本次核对过的四级、法定节假日和 2026 新疆地方节日？你添加的自定义日子会保留。')) return;
    countdownItems = CD.restoreDefaults(countdownItems);
    if (!saveCountdowns()) return;
    renderCountdowns();
    toast('默认日期已恢复，自定义记录已保留');
  }

  function renderPlan() {
    if (!els.planTop || !els.planList) return;
    var total = state.settings.totalWeeks || 18;
    var week = ui.week;
    var dates = S.weekDates(state, week);
    var days = S.weekAgenda(state, week);
    var now = new Date();
    var nowMin = now.getHours() * 60 + now.getMinutes();
    var todayIso = S.isoDate(now);
    var eventCount = 0;
    var clashes = [];

    days.forEach(function (list) {
      list.forEach(function (it) {
        if (it.type !== 'event') return;
        eventCount++;
        (it.conflicts || []).forEach(function (c) {
          clashes.push({ item: it, course: c.course, time: c.time });
        });
      });
    });

    var top = '<div class="plan-week">' +
      '<button class="round-btn" data-act="planWeek" data-delta="-1" aria-label="上一周">' + icon('left') + '</button>' +
      '<div class="plan-week-main"><b>第 ' + week + ' 周</b><span>' + S.fmtMD(dates[0]) + ' – ' + S.fmtMD(dates[6]) +
      ' · 共 ' + total + ' 周</span></div>' +
      '<button class="round-btn" data-act="planWeek" data-delta="1" aria-label="下一周">' + icon('right') + '</button></div>';

    top += '<div class="plan-stats">' +
      '<div class="plan-stat"><b>' + eventCount + '</b><span>项个人安排</span></div>' +
      '<div class="plan-stat' + (clashes.length ? ' is-danger' : '') + '"><b>' + clashes.length + '</b><span>处与课程冲突</span></div>' +
      '<div class="plan-stat"><b>' + state.events.length + '</b><span>全部安排</span></div></div>';

    if (!state.events.length) {
      top += '<div class="plan-intro"><b>把上课之外的时间也排进来</b>' +
        '<p>自习、跑步、社团、四级听力……设好时间后，和课程撞车会立刻提醒你。个人安排只保存在本机。</p>' +
        '<button class="btn primary sm" data-act="addEvent">' + icon('plus') + '新建个人安排</button></div>';
    }

    if (clashes.length) {
      top += '<div class="conflict-banner"><div class="cb-head">' + icon('clock') +
        '<b>本周有 ' + clashes.length + ' 处时间冲突</b></div>';
      clashes.slice(0, 4).forEach(function (c) {
        top += '<button class="cb-line" data-act="editEvent" data-id="' + esc(c.item.event.id) + '">' +
          weekday(c.item.event.day) + ' ' + c.item.event.start + '–' + c.item.event.end +
          '「' + esc(c.item.event.title) + '」与 ' + c.time.start + '–' + c.time.end + '「' + esc(c.course.name) + '」' +
          (c.course.room ? ' · ' + esc(c.course.room) : '') + ' 重叠</button>';
      });
      if (clashes.length > 4) top += '<p class="cb-more">还有 ' + (clashes.length - 4) + ' 处，展开对应日期查看。</p>';
      top += '<p class="cb-note">点冲突项可以直接改时间；课程时间在课表里改。</p></div>';
    }

    var listHtml = '<div class="plan-days">';
    days.forEach(function (list, di) {
      var d = dates[di];
      var isToday = S.isoDate(d) === todayIso;
      var dayEvents = 0;
      list.forEach(function (it) { if (it.type === 'event') dayEvents++; });
      listHtml += '<section class="plan-day' + (isToday ? ' is-today' : '') + '">' +
        '<div class="plan-day-head"><b>' + S.WEEKDAY_FULL[di] + '</b>' +
        '<span>' + (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日' +
        (list.length ? ' · ' + (list.length - dayEvents) + ' 节课 / ' + dayEvents + ' 项安排' : '') + '</span>' +
        (isToday ? '<i class="plan-today">今天</i>' : '') +
        '<button class="plan-add" data-act="addEvent" data-day="' + (di + 1) +
        '" aria-label="在这天加个人安排">' + icon('plus') + '</button></div>';

      if (!list.length) {
        listHtml += '<div class="plan-empty">这天空着，点右上角 + 排点自己的事。</div>';
      }

      list.forEach(function (it) {
        if (it.type === 'course') {
          var past = isToday && it.endMin < nowMin;
          listHtml += '<button class="plan-item is-course' + (it.conflict ? ' is-clash' : '') +
            (past ? ' is-past' : '') + '" data-act="viewCourse" data-id="' + esc(it.course.id) + '"' +
            ' style="--cbar:' + S.colorOf(it.course.color, ui.theme).bar + '">' +
            '<div class="plan-time">' + it.time.start + '<br>' + it.time.end + '</div>' +
            '<div class="plan-body"><div class="plan-name">' + esc(it.course.name) + '</div>' +
            '<div class="plan-meta">第 ' + it.session.start + '–' + it.session.end + ' 节' +
            (it.room ? ' · ' + esc(it.room) : '') + '</div></div>' +
            (it.conflict ? '<span class="plan-tag is-clash">冲突</span>' : '<span class="plan-tag">课程</span>') +
            '</button>';
        } else {
          var ev = it.event;
          var col = S.colorOf(ev.color, ui.theme);
          var pastEv = isToday && it.endMin < nowMin;
          var weeks = ev.weeks.length ? S.formatWeeks(ev.weeks) + ' 周' : '全学期';
          listHtml += '<button class="plan-item is-event' + (it.conflicts.length ? ' is-clash' : '') +
            (pastEv ? ' is-past' : '') + '" data-act="editEvent" data-id="' + esc(ev.id) + '"' +
            ' style="--cbar:' + col.bar + ';--cb:' + col.bg + ';--cf:' + col.fg + '">' +
            '<div class="plan-time">' + ev.start + '<br>' + ev.end + '</div>' +
            '<div class="plan-body"><div class="plan-name">' + esc(ev.title) + '</div>' +
            '<div class="plan-meta">' + (ev.place ? esc(ev.place) + ' · ' : '') + weeks + '</div></div>' +
            (it.conflicts.length ? '<span class="plan-tag is-clash">冲突</span>' :
              '<span class="plan-tag is-personal">个人</span>') +
            '</button>';
        }
      });
      listHtml += '</section>';
    });
    listHtml += '</div><p class="form-hint">个人安排只存在这台手机上；和课程时间重叠时，新建或修改会先弹出提醒。</p>';

    els.planTop.innerHTML = top;
    els.planList.innerHTML = listHtml;
  }

  function findEvent(id) {
    for (var i = 0; i < state.events.length; i++) if (state.events[i].id === id) return state.events[i];
    return null;
  }

  function openEventForm(id, presetDay) {
    var ev = id ? findEvent(id) : null;
    ui.editingEvent = ev;
    var day = ev ? ev.day : (presetDay ? parseInt(presetDay, 10) : S.todayDayIndex());
    day = Math.max(1, Math.min(7, day || 1));
    var color = ev ? ev.color : S.COLOR_KEYS[(state.events.length + 1) % S.COLOR_KEYS.length];

    var html = sheetHead(ev ? '编辑个人安排' : '新建个人安排', '上课之外的时间，也值得被认真安排');
    html += '<div id="evForm">';
    html += '<div class="field"><label>安排名称</label>' +
      '<input class="input" id="evTitle" value="' + esc(ev ? ev.title : '') +
      '" placeholder="例如：自习 / 跑步 / 社团例会" autocomplete="off"></div>';
    html += '<div class="row-2"><div class="field"><label>星期</label><select class="select" id="evDay">' +
      [1, 2, 3, 4, 5, 6, 7].map(function (d) {
        return '<option value="' + d + '"' + (d === day ? ' selected' : '') + '>' + weekday(d) + '</option>';
      }).join('') + '</select></div>' +
      '<div class="field"><label>地点</label><input class="input" id="evPlace" value="' +
      esc(ev ? ev.place : '') + '" placeholder="选填"></div></div>';
    html += '<div class="row-2"><div class="field"><label>开始时间</label>' +
      '<input class="input" type="time" id="evStart" value="' + esc(ev ? ev.start : '19:00') + '"></div>' +
      '<div class="field"><label>结束时间</label>' +
      '<input class="input" type="time" id="evEnd" value="' + esc(ev ? ev.end : '21:00') + '"></div></div>';
    html += '<div class="field"><label>周次 <span>留空 = 全学期</span></label>' +
      '<input class="input" id="evWeeks" value="' + esc(ev && ev.weeks.length ? S.formatWeeks(ev.weeks) : '') +
      '" placeholder="例如 1-16 或 1-8,10-16"></div>';
    html += '<div class="field"><label>颜色</label><div class="swatches">';
    S.COLOR_KEYS.forEach(function (k) {
      var c = S.colorOf(k, ui.theme);
      html += '<button class="swatch' + (k === color ? ' is-active' : '') + '" data-act="pickColor" data-color="' + k +
        '" style="--sw:' + c.bar + '" aria-label="颜色 ' + k + '"></button>';
    });
    html += '</div></div>';
    html += '<div class="field"><label>备注</label><input class="input" id="evNote" value="' +
      esc(ev ? ev.note : '') + '" placeholder="要带的东西、和谁一起……"></div>';
    html += '<div id="evConflict"></div>';
    html += '</div>';
    html += '<div class="btn-row"><button class="btn soft" data-act="closeSheet">取消</button>' +
      '<button class="btn primary" data-act="saveEvent">' + icon('check') + '保存</button></div>';
    if (ev) {
      html += '<button class="btn danger block" style="margin-top:9px" data-act="deleteEvent" data-id="' +
        esc(ev.id) + '">删除这项安排</button>';
    }
    openSheet(html);
    previewEventConflicts();
  }

  function readEventForm() {
    var weeksRaw = ((document.getElementById('evWeeks') || {}).value || '').trim();
    var active = document.querySelector('#sheetBody .swatch.is-active');
    return {
      id: ui.editingEvent ? ui.editingEvent.id : S.uid('ev'),
      title: ((document.getElementById('evTitle') || {}).value || '').trim(),
      day: parseInt((document.getElementById('evDay') || {}).value, 10) || 1,
      start: (document.getElementById('evStart') || {}).value || '19:00',
      end: (document.getElementById('evEnd') || {}).value || '21:00',
      weeksRaw: weeksRaw,
      weeks: weeksRaw ? S.parseWeeks(weeksRaw, state.settings.totalWeeks) : [],
      place: ((document.getElementById('evPlace') || {}).value || '').trim(),
      note: ((document.getElementById('evNote') || {}).value || '').trim(),
      color: active ? active.getAttribute('data-color') : S.COLOR_KEYS[0]
    };
  }

  function previewEventConflicts() {
    var box = document.getElementById('evConflict');
    if (!box) return;
    var draft = readEventForm();
    if (draft.title && S.minutesOf(draft.end) <= S.minutesOf(draft.start)) {
      box.innerHTML = '<p class="form-hint is-warn">结束时间要晚于开始时间。</p>';
      return;
    }
    if (draft.weeksRaw && !draft.weeks.length) {
      box.innerHTML = '<p class="form-hint is-warn">周次没看懂，可以写 1-16、1-8,10-16，或留空表示全学期。</p>';
      return;
    }
    var list = S.eventConflicts(state, draft);
    if (!list.length) {
      box.innerHTML = '<p class="form-hint is-ok">✓ 这个时间和课表不冲突。</p>';
      return;
    }
    box.innerHTML = '<div class="conflict-inline"><b>和 ' + list.length + ' 个课程时段冲突</b>' +
      list.slice(0, 4).map(function (c) {
        return '<span>' + weekday(draft.day) + ' ' + c.time.start + '–' + c.time.end +
          '「' + esc(c.course.name) + '」' + (c.weeks.length ? ' 第 ' + S.formatWeeks(c.weeks) + ' 周' : '') + '</span>';
      }).join('') +
      (list.length > 4 ? '<span>还有 ' + (list.length - 4) + ' 段……</span>' : '') +
      '<p>保存时会再问一次；也可以把时间挪到空隙里。</p></div>';
  }

  function saveEvent() {
    var draft = readEventForm();
    if (!draft.title) { toast('先给这项安排起个名字'); return; }
    if (draft.weeksRaw && !draft.weeks.length) { toast('周次格式没看懂，留空表示全学期'); return; }
    if (S.minutesOf(draft.end) <= S.minutesOf(draft.start)) { toast('结束时间要晚于开始时间'); return; }
    var event = {
      id: draft.id,
      title: draft.title,
      day: draft.day,
      start: draft.start,
      end: draft.end,
      weeks: draft.weeks,
      place: draft.place,
      note: draft.note,
      color: draft.color
    };
    var conflicts = S.eventConflicts(state, event);
    if (conflicts.length) {
      var lines = conflicts.slice(0, 4).map(function (c) {
        return weekday(event.day) + ' ' + c.time.start + '–' + c.time.end + ' ' + c.course.name +
          (c.course.room ? '（' + c.course.room + '）' : '') +
          (c.weeks.length ? ' 第 ' + S.formatWeeks(c.weeks) + ' 周' : '');
      });
      var msg = '这项安排和 ' + conflicts.length + ' 个课程时段冲突：\n\n' + lines.join('\n') +
        (conflicts.length > 4 ? '\n还有 ' + (conflicts.length - 4) + ' 段……' : '') +
        '\n\n仍然保存吗？';
      if (!global.confirm(msg)) return;
    }
    var wasEditing = !!ui.editingEvent;
    if (wasEditing) {
      for (var i = 0; i < state.events.length; i++) {
        if (state.events[i].id === event.id) { state.events[i] = event; break; }
      }
    } else {
      state.events.push(event);
    }
    state.events.sort(function (a, b) {
      return a.day - b.day || S.minutesOf(a.start) - S.minutesOf(b.start);
    });
    state.meta.demo = false;
    save();
    closeSheet();
    renderPlan();
    renderMe();
    toast(conflicts.length ? ('已保存 · 有 ' + conflicts.length + ' 处冲突')
      : (wasEditing ? '安排已更新' : '安排已添加'));
  }

  function deleteEvent(id) {
    var ev = findEvent(id);
    if (!ev) return;
    if (!global.confirm('删除「' + ev.title + '」这项安排？')) return;
    state.events = state.events.filter(function (x) { return x.id !== id; });
    save();
    closeSheet();
    renderPlan();
    renderMe();
    toast('已删除');
  }

  /* ---------------------------------------------------------------- 日记本 */

  var DIARY_MOOD_INFO = {
    happy: { label: '开心', emoji: '😊', color: 'gold' },
    calm: { label: '平静', emoji: '😌', color: 'green' },
    tired: { label: '疲惫', emoji: '😪', color: 'ink' },
    sad: { label: '难过', emoji: '😔', color: 'blue' },
    excited: { label: '期待', emoji: '🤩', color: 'red' }
  };

  function diaryInfo(iso) {
    var d = S.parseISO(iso);
    if (!d) return { md: iso, wd: '', month: iso.slice(0, 7), rel: '' };
    var today = S.startOfDay(new Date());
    var diff = Math.round((today - S.startOfDay(d)) / 86400000);
    var rel = diff === 0 ? '今天' : diff === 1 ? '昨天' : diff > 1 ? diff + ' 天前' : '';
    return {
      md: S.fmtMonthDay(d),
      wd: weekdayOfDate(d),
      month: iso.slice(0, 7),
      rel: rel
    };
  }

  function diarySub() {
    var n = state.diary.length;
    if (!n) return '还没有日记，从今天开始';
    return n + ' 篇 · 连续 ' + S.diaryStreak(state) + ' 天';
  }

  function diaryTodayHint() {
    var list = S.diaryOn(state, S.isoDate(new Date()));
    if (!list.length) return '给今天留几句话';
    return '今天已写 ' + S.diaryWords(list[0]) + ' 字，可再补一篇';
  }

  function findDiary(id) {
    for (var i = 0; i < state.diary.length; i++) {
      if (state.diary[i].id === id) return state.diary[i];
    }
    return null;
  }

  function diaryTitleOf(entry) {
    if (entry.title) return entry.title;
    var first = (entry.body || '').split('\n')[0].replace(/\s+/g, ' ').trim();
    return first ? first.slice(0, 24) : '无题';
  }

  function diaryExcerpt(entry) {
    var text = (entry.body || '').replace(/\s+/g, ' ').trim();
    return text.length > 96 ? text.slice(0, 96) + '…' : text;
  }

  function diaryPhotoStrip(entry) {
    if (!entry.photos.length) return '';
    var html = '<span class="diary-photos">';
    entry.photos.slice(0, 3).forEach(function (p, i) {
      html += '<span class="diary-thumb' + (entry.photos.length > 3 && i === 2 ? ' has-more' : '') + '" ' +
        'data-act="viewPhoto" data-id="' + esc(entry.id) + '" data-i="' + i + '" role="button" tabindex="0" ' +
        'aria-label="查看第 ' + (i + 1) + ' 张照片">' +
        '<img src="' + esc(p.src) + '" alt="日记照片" loading="lazy">' +
        (entry.photos.length > 3 && i === 2 ? '<i>+' + (entry.photos.length - 3) + '</i>' : '') +
        '</span>';
    });
    return html + '</span>';
  }

  function diaryEntryHtml(entry) {
    var info = diaryInfo(entry.date);
    var today = S.isoDate(new Date());
    var mood = DIARY_MOOD_INFO[entry.mood] || DIARY_MOOD_INFO.calm;
    var col = S.colorOf(mood.color, ui.theme);
    var meta = [info.rel, S.diaryWords(entry) + ' 字'];
    if (entry.photos.length) meta.push(entry.photos.length + ' 张照片');
    if (entry.updatedAt) {
      var t = new Date(entry.updatedAt);
      meta.push((t.getHours() < 10 ? '0' : '') + t.getHours() + ':' + (t.getMinutes() < 10 ? '0' : '') + t.getMinutes());
    }
    return '<div class="diary-entry' + (entry.date === today ? ' is-today' : '') + '" data-act="editDiary" ' +
      'data-id="' + esc(entry.id) + '" role="button" tabindex="0" aria-label="' + esc(diaryTitleOf(entry)) + '">' +
      '<span class="diary-date"><b>' + S.parseISO(entry.date).getDate() + '</b><i>' + info.wd + '</i></span>' +
      '<span class="diary-main">' +
      '<span class="diary-entry-top"><b>' + esc(diaryTitleOf(entry)) + '</b>' +
      '<i class="diary-mood" style="color:' + col.fg + ';background:' + col.bg + '">' +
      mood.emoji + ' ' + mood.label + '</i></span>' +
      (entry.body ? '<span class="diary-excerpt">' + esc(diaryExcerpt(entry)) + '</span>' : '') +
      diaryPhotoStrip(entry) +
      '<span class="diary-meta">' + esc(meta.join(' · ')) + '</span>' +
      '</span></div>';
  }

  function renderDiary() {
    if (!els.diaryTop || !els.diaryList) return;
    var today = S.isoDate(new Date());
    var list = S.diaryOn(state, today);
    var month = today.slice(0, 7);
    var monthCount = state.diary.filter(function (e) { return e.date.slice(0, 7) === month; }).length;
    var streak = S.diaryStreak(state);

    var html = '<div class="diary-stats">' +
      '<div class="diary-stat"><b>' + state.diary.length + '</b><span>篇日记</span></div>' +
      '<div class="diary-stat"><b>' + monthCount + '</b><span>本月</span></div>' +
      '<div class="diary-stat"><b>' + streak + '</b><span>连续记录</span></div>' +
      '</div>';

    var info = diaryInfo(today);
    if (list.length) {
      var latest = list[0];
      html += '<button class="diary-today is-done" data-act="editDiary" data-id="' + esc(latest.id) + '">' +
        '<span class="diary-today-head"><b>' + info.md + '</b><i>' + info.wd + ' · 今天</i>' +
        '<em>' + icon('right') + '</em></span>' +
        '<span class="diary-today-title">今天已经写了 ' + S.diaryWords(latest) + ' 字</span>' +
        '<span class="diary-today-sub">' + esc(diaryTitleOf(latest)) + ' · 点开接着写，或再写一篇。</span>' +
        '</button>';
    } else {
      html += '<div class="diary-today">' +
        '<span class="diary-today-head"><b>' + info.md + '</b><i>' + info.wd + ' · 今天</i></span>' +
        '<span class="diary-today-title">从今天开始，写一点自己的话</span>' +
        '<span class="diary-today-sub">课表记的是要去哪，日记记的是为什么出发。</span>' +
        '<button class="btn primary sm diary-today-go" data-act="writeDiary">' + icon('edit') + '写今天的日记</button>' +
        '</div>';
    }
    els.diaryTop.innerHTML = html;
    renderDiaryList();
  }

  function renderDiaryList() {
    if (!els.diaryList) return;
    var q = (ui.diaryQuery || '').trim().toLowerCase();
    var list = state.diary.filter(function (e) {
      if (!q) return true;
      return (e.title + ' ' + e.body).toLowerCase().indexOf(q) >= 0;
    });

    var html = '';
    if (q) {
      html += '<div class="diary-result"><span>找到 ' + list.length + ' 篇和「' + esc(ui.diaryQuery.trim()) + '」有关的日记</span>' +
        '<button data-act="clearDiarySearch">清空</button></div>';
    }

    if (!list.length) {
      if (q) {
        html += '<div class="diary-empty is-search">' + icon('search') + '<h3>没有找到</h3>' +
          '<p>换个词试试，标题和正文都会搜。</p></div>';
      } else {
        html += '<div class="diary-empty">' + icon('book') + '<h3>日记本还是空的</h3>' +
          '<p>不必写得多好，先写下来。所有内容只存在这台手机上。</p>' +
          '<button class="btn primary sm" data-act="writeDiary">' + icon('edit') + '写第一篇</button></div>';
      }
      els.diaryList.innerHTML = html;
      return;
    }

    var lastMonth = '';
    list.forEach(function (entry) {
      var m = entry.date.slice(0, 7);
      if (m !== lastMonth) {
        lastMonth = m;
        var count = list.filter(function (e) { return e.date.slice(0, 7) === m; }).length;
        var y = m.slice(0, 4), mm = parseInt(m.slice(5, 7), 10);
        html += '<div class="diary-month"><b>' + y + ' 年 ' + mm + ' 月</b><span>' + count + ' 篇</span></div>';
      }
      html += diaryEntryHtml(entry);
    });
    els.diaryList.innerHTML = html;
  }

  function photoGridHtml() {
    var html = '';
    ui.editingPhotos.forEach(function (p, i) {
      html += '<span class="photo-cell"><img src="' + esc(p.src) + '" alt="已选照片 ' + (i + 1) + '">' +
        '<button type="button" class="photo-del" data-act="removePhoto" data-i="' + i + '" aria-label="移除这张照片">' + icon('close') + '</button></span>';
    });
    if (ui.editingPhotos.length < S.MAX_DIARY_PHOTOS) {
      html += '<button type="button" class="photo-add" data-act="pickPhoto">' + icon('image') +
        '<span>加照片</span></button>';
    }
    return html;
  }

  function renderPhotoGrid() {
    var grid = $('dyPhotoGrid');
    if (!grid) return;
    grid.innerHTML = photoGridHtml();
    var hint = $('dyPhotoHint');
    if (hint) hint.textContent = ui.editingPhotos.length + '/' + S.MAX_DIARY_PHOTOS;
    updateDiaryCount();
  }

  function openDiaryForm(id, presetDate) {
    var entry = id ? findDiary(id) : null;
    ui.editingDiary = entry ? entry.id : null;
    ui.editingPhotos = entry ? entry.photos.slice() : [];
    var date = entry ? entry.date : (presetDate || S.isoDate(new Date()));
    var mood = entry ? entry.mood : 'calm';
    var today = S.isoDate(new Date());
    var info = diaryInfo(date);

    var html = sheetHead(entry ? '写日记' : '写日记',
      entry ? '写于 ' + info.md + ' ' + info.wd : info.md + ' · ' + info.wd + '，写给今天');
    html += '<div class="field"><label>日期</label>' +
      '<input class="input" type="date" id="dyDate" value="' + esc(date) + '" max="' + today + '"></div>';
    html += '<div class="field"><label>标题 <span class="field-hint">可以不填，正文或照片至少留一样</span></label>' +
      '<input class="input" id="dyTitle" maxlength="80" placeholder="给今天起个名字" value="' + esc(entry ? entry.title : '') + '"></div>';
    html += '<div class="field"><label>心情</label><div class="mood-row">';
    S.DIARY_MOODS.forEach(function (key) {
      var m = DIARY_MOOD_INFO[key];
      html += '<button type="button" class="mood-chip' + (key === mood ? ' is-active' : '') + '" ' +
        'data-act="pickMood" data-mood="' + key + '">' + m.emoji + ' ' + m.label + '</button>';
    });
    html += '</div></div>';
    html += '<div class="field"><label>正文</label>' +
      '<textarea class="textarea diary-textarea" id="dyBody" maxlength="20000" ' +
      'placeholder="今天发生了什么？有什么想记下来的？">' + esc(entry ? entry.body : '') + '</textarea></div>';
    html += '<div class="field"><label>照片 <span class="field-hint" id="dyPhotoHint">' +
      ui.editingPhotos.length + '/' + S.MAX_DIARY_PHOTOS + '</span></label>' +
      '<div class="photo-grid" id="dyPhotoGrid">' + photoGridHtml() + '</div>' +
      '<input type="file" id="dyPhotoInput" accept="image/*" multiple hidden>' +
      '<p class="field-hint photo-tip">照片会压缩后只存在手机里，备份时会一起导出。</p></div>';
    html += '<p class="form-hint" id="dyCount">' + diaryCountText() + '</p>';
    html += '<div class="btn-row"><button class="btn soft" data-act="closeSheet">取消</button>' +
      '<button class="btn primary" data-act="saveDiary">' + icon('check') + '保存</button></div>';
    if (entry) {
      html += '<button class="btn danger block diary-del" data-act="deleteDiary">' + icon('trash') + '删除这篇日记</button>';
    }
    openSheet(html);
    if (els.sheetBody) els.sheetBody.scrollTop = 0;
  }

  function diaryCountText() {
    var title = $('dyTitle');
    var body = $('dyBody');
    var words = (((title && title.value) || '') + ((body && body.value) || '')).replace(/\s+/g, '').length;
    return words + ' 字 · ' + ui.editingPhotos.length + ' 张照片';
  }

  function updateDiaryCount() {
    var el = $('dyCount');
    if (el) el.textContent = diaryCountText();
  }

  function readDiaryForm() {
    var dateEl = $('dyDate');
    var titleEl = $('dyTitle');
    var bodyEl = $('dyBody');
    var moodEl = els.sheetBody ? els.sheetBody.querySelector('.mood-chip.is-active') : null;
    var date = dateEl ? dateEl.value : '';
    if (!S.parseISO(date)) return { error: '日期不对，换一天试试' };
    var title = titleEl ? titleEl.value.trim() : '';
    var body = bodyEl ? bodyEl.value.trim() : '';
    if (!title && !body && !ui.editingPhotos.length) return { error: '写点什么，或加一张照片' };
    return {
      date: date,
      title: title.slice(0, 80),
      body: body.slice(0, 20000),
      mood: moodEl ? moodEl.getAttribute('data-mood') : 'calm',
      photos: ui.editingPhotos.slice()
    };
  }

  function saveDiary() {
    var data = readDiaryForm();
    if (data.error) { toast(data.error); return; }
    var now = Date.now();
    var entry = ui.editingDiary ? findDiary(ui.editingDiary) : null;
    if (entry) {
      entry.date = data.date;
      entry.title = data.title;
      entry.body = data.body;
      entry.mood = data.mood;
      entry.photos = data.photos;
      entry.updatedAt = now;
    } else {
      entry = {
        id: S.uid('d'), date: data.date, title: data.title, body: data.body,
        mood: data.mood, photos: data.photos, createdAt: now, updatedAt: now
      };
      state.diary.push(entry);
    }
    state.diary.sort(function (a, b) {
      return a.date < b.date ? 1 : a.date > b.date ? -1 : b.updatedAt - a.updatedAt;
    });
    var wasEditing = !!ui.editingDiary;
    if (!save()) {
      if (!wasEditing) {
        state.diary = state.diary.filter(function (e) { return e.id !== entry.id; });
      }
      return;
    }
    closeSheet();
    renderDiary();
    renderMe();
    var words = S.diaryWords(entry);
    toast(wasEditing ? '日记已更新'
      : words ? '写下了 ' + words + ' 字'
      : '收好了 ' + entry.photos.length + ' 张照片');
  }

  function deleteDiary() {
    var entry = ui.editingDiary ? findDiary(ui.editingDiary) : null;
    if (!entry) return;
    if (!global.confirm('删除这篇日记？照片也会一起删掉，不能恢复。')) return;
    state.diary = state.diary.filter(function (e) { return e.id !== entry.id; });
    save();
    closeSheet();
    renderDiary();
    renderMe();
    toast('日记已删除');
  }

  function pickMood(el) {
    var chips = els.sheetBody ? els.sheetBody.querySelectorAll('.mood-chip') : [];
    Array.prototype.forEach.call(chips, function (c) { c.classList.remove('is-active'); });
    el.classList.add('is-active');
  }

  /* 照片：等比缩到长边 900、JPEG 0.62，再存成 data URL。
     单张约 70–120KB —— 1024/0.7 时是 120–200KB，三篇日记就能吃掉 1MB。
     总预算见 PHOTO_BUDGET，超了就拒绝而不是写到爆。 */
  function compressPhoto(file, cb) {
    if (!file || !/^image\//.test(file.type || '')) { cb(null); return; }
    var MAX = 900;

    function fromSource(source, w, h, cleanup) {
      var scale = Math.min(1, MAX / Math.max(w, h));
      var cw = Math.max(1, Math.round(w * scale));
      var ch = Math.max(1, Math.round(h * scale));
      var canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      var ctx = canvas.getContext('2d');
      if (!ctx) { cleanup(); cb(null); return; }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, cw, ch);
      try { ctx.drawImage(source, 0, 0, cw, ch); } catch (e) { cleanup(); cb(null); return; }
      var src;
      try { src = canvas.toDataURL('image/jpeg', 0.62); } catch (e2) { cleanup(); cb(null); return; }
      cleanup();
      if (!src || src.length < 100) { cb(null); return; }
      cb({ src: src, w: cw, h: ch });
    }

    if (global.createImageBitmap) {
      global.createImageBitmap(file, { imageOrientation: 'from-image' }).then(function (bmp) {
        fromSource(bmp, bmp.width, bmp.height, function () { if (bmp.close) bmp.close(); });
      })['catch'](function () { legacy(); });
    } else {
      legacy();
    }

    function legacy() {
      var url = global.URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        fromSource(img, img.naturalWidth || img.width, img.naturalHeight || img.height, function () {
          global.URL.revokeObjectURL(url);
        });
      };
      img.onerror = function () {
        global.URL.revokeObjectURL(url);
        cb(null);
      };
      img.src = url;
    }
  }

  function addDiaryPhotos(files) {
    if (!files || !files.length) return;
    var room = S.MAX_DIARY_PHOTOS - ui.editingPhotos.length;
    if (room <= 0) { toast('一篇日记最多放 ' + S.MAX_DIARY_PHOTOS + ' 张照片'); return; }
    var list = Array.prototype.slice.call(files, 0, room);
    if (files.length > room) toast('只收下了前 ' + room + ' 张，最多 ' + S.MAX_DIARY_PHOTOS + ' 张');
    var i = 0;
    var failed = 0;
    var added = 0;
    var overBudget = false;
    toast('正在处理照片…');
    (function next() {
      if (overBudget || i >= list.length) {
        renderPhotoGrid();
        if (overBudget) {
          toast('照片已经占满 ' + fmtKB(PHOTO_BUDGET) + ' 的预算，删掉几张旧照片再试');
        } else {
          toast(failed ? '有 ' + failed + ' 张没读出来，换一张试试' : '照片已添加');
        }
        return;
      }
      compressPhoto(list[i++], function (p) {
        if (!p) { failed++; next(); return; }
        if (photoUsage() + added + p.src.length > PHOTO_BUDGET) { overBudget = true; next(); return; }
        added += p.src.length;
        ui.editingPhotos.push(p);
        next();
      });
    })();
  }

  function viewPhoto(id, index) {
    var entry = findDiary(id);
    if (!entry || !entry.photos[index]) return;
    var p = entry.photos[index];
    var html = sheetHead('日记照片', diaryInfo(entry.date).md + ' · ' + esc(diaryTitleOf(entry)) +
      ' · 第 ' + (index + 1) + ' / ' + entry.photos.length + ' 张');
    html += '<div class="photo-view"><img src="' + esc(p.src) + '" alt="日记照片"></div>';
    if (entry.photos.length > 1) {
      html += '<div class="photo-nav"><button class="btn soft sm" data-act="photoStep" data-id="' + esc(id) +
        '" data-i="' + index + '" data-step="-1"' + (index === 0 ? ' disabled' : '') + '>' + icon('left') + '上一张</button>' +
        '<button class="btn soft sm" data-act="photoStep" data-id="' + esc(id) +
        '" data-i="' + index + '" data-step="1"' + (index === entry.photos.length - 1 ? ' disabled' : '') + '>下一张' + icon('right') + '</button></div>';
    }
    openSheet(html);
  }

  function openReminderSheet() {
    var lead = state.settings.reminderLead || 0;
    var html = sheetHead('上课提醒', '每次课前按你选的时间推一条通知');
    html += '<div class="seg reminder-seg">';
    [[0, '关闭'], [5, '5 分钟'], [10, '10 分钟'], [15, '15 分钟'], [30, '30 分钟']].forEach(function (p) {
      html += '<button class="' + (lead === p[0] ? 'is-active' : '') + '" data-act="setReminderLead" data-lead="' + p[0] + '">' + p[1] + '</button>';
    });
    html += '</div>';
    html += '<p class="form-hint">要在系统里允许「新大课表」发通知；如果提醒不准时，可以在电池设置里把它设为不受限制。</p>';
    if (bridge() && typeof bridge().setReminders === 'function') {
      var next = upcomingReminders();
      if (next.length) {
        var d = new Date(next[0].at);
        html += '<p class="form-hint">下一次提醒：' + esc(next[0].title) + ' · ' +
          (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日 ' +
          ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) + '</p>';
      }
    }
    openSheet(html);
  }

  /* ---------------------------------------------------------------- 课程 */

  function findCourse(id) {
    for (var i = 0; i < state.courses.length; i++) if (state.courses[i].id === id) return state.courses[i];
    return null;
  }

  function openCourseDetail(id) {
    var c = findCourse(id);
    if (!c) return;
    var col = S.colorOf(c.color, ui.theme);
    var html = '<div class="course-sheet-hero" style="--cbar:' + col.bar + ';--cb:' + col.bg + ';--cf:' + col.fg + '">' +
      '<p class="eyebrow" style="color:inherit;opacity:.6">COURSE</p>' +
      '<h2>' + esc(c.name) + '</h2>' +
      '<p>' + [c.teacher, c.room].filter(Boolean).map(esc).join(' · ') + '</p></div>';
    html += '<div class="detail-list">';
    html += '<div class="detail-row"><span class="di">' + icon('calendar') + '</span><div><div class="dt">上课时间</div><div class="dv">';
    c.sessions.forEach(function (s) {
      html += '<div class="session-line"><b>' + weekday(s.day) + ' 第 ' + s.start + '-' + s.end + ' 节</b>' +
        '<span>' + esc(s.room || c.room || '') + '</span><em>' + weeksLabel(s.weeks) + '</em></div>';
    });
    html += '</div></div></div>';
    if (c.textbook) {
      html += '<div class="detail-row"><span class="di">' + icon('book') + '</span><div><div class="dt">教材</div><div class="dv">' + esc(c.textbook) + '</div></div></div>';
    }
    if (c.note) {
      html += '<div class="detail-row"><span class="di">' + icon('file') + '</span><div><div class="dt">备注</div><div class="dv">' + esc(c.note) + '</div></div></div>';
    }
    html += '</div>';
    html += '<div class="btn-row"><button class="btn soft" data-act="editCourse" data-id="' + esc(c.id) + '">' + icon('edit') + '编辑</button>' +
      '<button class="btn danger" data-act="deleteCourse" data-id="' + esc(c.id) + '">' + icon('trash') + '删除</button></div>';
    openSheet(html);
  }

  function sessionRowHtml(s, idx) {
    var periods = state.settings.periods;
    var dayOpts = '', startOpts = '', endOpts = '';
    for (var d = 1; d <= 7; d++) {
      dayOpts += '<option value="' + d + '"' + (s.day === d ? ' selected' : '') + '>' + weekday(d) + '</option>';
    }
    for (var p = 1; p <= periods.length; p++) {
      startOpts += '<option value="' + p + '"' + (s.start === p ? ' selected' : '') + '>第' + p + '节</option>';
      endOpts += '<option value="' + p + '"' + (s.end === p ? ' selected' : '') + '>第' + p + '节</option>';
    }
    return '<div class="session-row">' +
      '<select class="select" data-k="day" aria-label="星期">' + dayOpts + '</select>' +
      '<select class="select" data-k="start" aria-label="开始节次">' + startOpts + '</select>' +
      '<select class="select" data-k="end" aria-label="结束节次">' + endOpts + '</select>' +
      '<input class="input weeks-input" data-k="weeks" value="' + esc(weeksLabel(s.weeks).replace(' 周', '').replace('全学期', '1-' + state.settings.totalWeeks)) + '" placeholder="1-16周" aria-label="周次">' +
      '<button class="x" data-act="delSession" aria-label="删除时段">' + icon('close') + '</button></div>';
  }

  function openCourseForm(id) {
    var editing = id ? findCourse(id) : null;
    ui.editingCourse = editing;
    var total = state.settings.totalWeeks;
    var sessions = editing ? editing.sessions : [{ day: 1, start: 1, end: 2, weeks: S.rangeWeeks(1, total) }];
    var color = editing ? editing.color : S.COLOR_KEYS[state.courses.length % S.COLOR_KEYS.length];

    var html = sheetHead(editing ? '编辑课程' : '添加课程', '课程、时段可以随时修改');
    html += '<div class="field"><label>课程名称</label>' +
      '<input class="input" id="cfName" value="' + esc(editing ? editing.name : '') + '" placeholder="例如：高等数学（A）1" autocomplete="off"></div>';
    html += '<div class="row-2"><div class="field"><label>教师</label>' +
      '<input class="input" id="cfTeacher" value="' + esc(editing ? editing.teacher : '') + '" placeholder="选填"></div>' +
      '<div class="field"><label>地点</label>' +
      '<input class="input" id="cfRoom" value="' + esc(editing ? editing.room : '') + '" placeholder="例如：A201"></div></div>';

    html += '<div class="field"><label>课程颜色</label><div class="swatches">';
    S.COLOR_KEYS.forEach(function (k) {
      var col = S.colorOf(k, ui.theme);
      html += '<button class="swatch' + (k === color ? ' is-active' : '') + '" data-act="pickColor" data-color="' + k +
        '" style="--sw:' + col.bar + '" aria-label="颜色 ' + k + '"></button>';
    });
    html += '</div></div>';

    html += '<div class="field"><label>上课时段 <span>可添加多个</span></label><div id="sessList">';
    sessions.forEach(function (s) { html += sessionRowHtml(s); });
    html += '</div><button class="btn ghost sm" data-act="addSession" style="margin-top:2px">' + icon('plus') + '添加时段</button></div>';

    html += '<div class="field"><label>教材</label>' +
      '<input class="input" id="cfTextbook" maxlength="200" value="' + esc(editing ? editing.textbook : '') + '" placeholder="教材名称、作者或 ISBN（选填）"></div>';
    html += '<div class="field"><label>备注</label>' +
      '<input class="input" id="cfNote" value="' + esc(editing ? editing.note : '') + '" placeholder="考试形式、要带的东西……"></div>';

    html += '<div class="btn-row"><button class="btn soft" data-act="closeSheet">取消</button>' +
      '<button class="btn primary" data-act="saveCourse">' + icon('check') + '保存</button></div>';
    if (editing) {
      html += '<button class="btn danger block" style="margin-top:9px" data-act="deleteCourse" data-id="' + esc(editing.id) + '">删除这门课</button>';
    }
    openSheet(html);
  }

  function addSessionRow() {
    var list = document.getElementById('sessList');
    if (!list) return;
    var count = list.querySelectorAll('.session-row').length;
    var total = state.settings.totalWeeks;
    var start = Math.min(1 + count * 2, state.settings.periods.length);
    var end = Math.min(start + 1, state.settings.periods.length);
    list.insertAdjacentHTML('beforeend', sessionRowHtml({ day: 1, start: start, end: end, weeks: S.rangeWeeks(1, total) }));
  }

  function readSessionRows() {
    var rows = document.querySelectorAll('#sessList .session-row');
    var sessions = [];
    Array.prototype.forEach.call(rows, function (row) {
      var day = parseInt(row.querySelector('[data-k="day"]').value, 10);
      var start = parseInt(row.querySelector('[data-k="start"]').value, 10);
      var end = parseInt(row.querySelector('[data-k="end"]').value, 10);
      var weeksInput = row.querySelector('[data-k="weeks"]').value;
      var weeks = S.parseWeeks(weeksInput, state.settings.totalWeeks);
      if (!weeks.length) weeks = S.rangeWeeks(1, state.settings.totalWeeks);
      if (end < start) end = start;
      sessions.push({ day: day, start: start, end: end, weeks: weeks });
    });
    return sessions;
  }

  function saveCourse() {
    var name = (document.getElementById('cfName') || {}).value || '';
    name = name.trim();
    if (!name) { toast('先填一下课程名称'); return; }
    var teacher = ((document.getElementById('cfTeacher') || {}).value || '').trim();
    var room = ((document.getElementById('cfRoom') || {}).value || '').trim();
    var note = ((document.getElementById('cfNote') || {}).value || '').trim();
    var textbook = ((document.getElementById('cfTextbook') || {}).value || '').trim();
    var active = document.querySelector('#sheetBody .swatch.is-active');
    var color = active ? active.getAttribute('data-color') : S.COLOR_KEYS[0];
    var sessions = readSessionRows();
    if (!sessions.length) { toast('至少保留一个上课时段'); return; }

    var course = {
      id: ui.editingCourse ? ui.editingCourse.id : S.uid('c'),
      name: name,
      teacher: teacher,
      room: room,
      color: color,
      note: note,
      textbook: textbook,
      sessions: sessions
    };
    if (ui.editingCourse) {
      for (var i = 0; i < state.courses.length; i++) {
        if (state.courses[i].id === course.id) { state.courses[i] = course; break; }
      }
    } else {
      state.courses.push(course);
    }
    var wasEditing = !!ui.editingCourse;
    state.meta.demo = false;
    save();
    closeSheet();
    renderAll();
    toast(wasEditing ? '课程已更新' : '课程已添加');
  }

  function deleteCourse(id) {
    var c = findCourse(id);
    if (!c) return;
    if (!global.confirm('删除「' + c.name + '」？')) return;
    state.courses = state.courses.filter(function (x) { return x.id !== id; });
    save();
    closeSheet();
    renderAll();
    toast('已删除');
  }

  function openCourseList() {
    var html = sheetHead('全部课程', state.courses.length + ' 门课 · 点一下编辑');
    if (!state.courses.length) {
      html += '<div class="empty-card" style="margin-top:0"><h3>还没有课程</h3><p>先导入或手动添加一门。</p>' +
        '<button class="btn primary sm" data-act="addCourse">添加课程</button></div>';
    } else {
      html += '<div class="menu-card" style="margin-bottom:14px">';
      state.courses.forEach(function (c) {
        var col = S.colorOf(c.color, ui.theme);
        html += '<button class="menu-item" data-act="editCourse" data-id="' + esc(c.id) + '">' +
          '<span class="mi-icon" style="background:' + col.bg + ';color:' + col.bar + '">' +
          '<span style="width:10px;height:10px;border-radius:3px;background:' + col.bar + '"></span></span>' +
          '<span class="mi-text"><b>' + esc(c.name) + '</b><span>' + [c.teacher, c.room].filter(Boolean).map(esc).join(' · ') +
          ' · ' + c.sessions.length + ' 个时段</span></span>' +
          '<svg class="chev" aria-hidden="true"><use href="#i-right"/></svg></button>';
      });
      html += '</div><button class="btn primary block" data-act="addCourse">' + icon('plus') + '添加课程</button>';
    }
    openSheet(html);
  }

  /* ---------------------------------------------------------------- 考试表单 */

  function findExam(id) {
    for (var i = 0; i < state.exams.length; i++) if (state.exams[i].id === id) return state.exams[i];
    return null;
  }

  function openExamForm(id) {
    var e = id ? findExam(id) : null;
    ui.editingExam = e;
    var today = new Date();
    var defaultDate = S.isoDate(S.addDays(today, 14));
    var html = sheetHead(e ? '编辑考试' : '添加考试', '日期、考场和座位都会显示在倒计时里');
    html += '<div class="field"><label>考试科目</label>' +
      '<input class="input" id="efName" value="' + esc(e ? e.name : '') + '" placeholder="例如：高等数学（A）1"></div>';
    html += '<div class="row-2"><div class="field"><label>日期</label>' +
      '<input class="input" type="date" id="efDate" value="' + esc(e ? e.date : defaultDate) + '"></div>' +
      '<div class="field"><label>类型</label><select class="select" id="efType">' +
      ['考试', '考查', '补考', '重修', '其他'].map(function (t) {
        return '<option' + (e && e.type === t ? ' selected' : '') + '>' + t + '</option>';
      }).join('') + '</select></div></div>';
    html += '<div class="row-2"><div class="field"><label>开始时间</label>' +
      '<input class="input" type="time" id="efStart" value="' + esc(e ? e.start : '09:00') + '"></div>' +
      '<div class="field"><label>结束时间</label>' +
      '<input class="input" type="time" id="efEnd" value="' + esc(e ? e.end : '11:00') + '"></div></div>';
    html += '<div class="row-2"><div class="field"><label>考场</label>' +
      '<input class="input" id="efRoom" value="' + esc(e ? e.room : '') + '" placeholder="例如：A201"></div>' +
      '<div class="field"><label>座位号</label>' +
      '<input class="input" id="efSeat" value="' + esc(e ? e.seat : '') + '" placeholder="选填"></div></div>';
    html += '<div class="field"><label>备注</label>' +
      '<input class="input" id="efNote" value="' + esc(e ? e.note : '') + '" placeholder="开卷 / 闭卷 / 要带计算器……"></div>';
    html += '<div class="btn-row"><button class="btn soft" data-act="closeSheet">取消</button>' +
      '<button class="btn primary" data-act="saveExam">' + icon('check') + '保存</button></div>';
    if (e) {
      html += '<button class="btn danger block" style="margin-top:9px" data-act="deleteExam" data-id="' + esc(e.id) + '">删除这场考试</button>';
    }
    openSheet(html);
  }

  function saveExam() {
    var name = ((document.getElementById('efName') || {}).value || '').trim();
    var date = (document.getElementById('efDate') || {}).value || '';
    if (!name) { toast('先填一下考试科目'); return; }
    if (!S.parseISO(date)) { toast('日期格式不对'); return; }
    var start = (document.getElementById('efStart') || {}).value || '09:00';
    var end = (document.getElementById('efEnd') || {}).value || '11:00';
    if (S.minutesOf(end) <= S.minutesOf(start)) end = S.hhmmOf(S.minutesOf(start) + 120);
    var exam = {
      id: ui.editingExam ? ui.editingExam.id : S.uid('e'),
      name: name,
      date: date,
      start: start,
      end: end,
      room: ((document.getElementById('efRoom') || {}).value || '').trim(),
      seat: ((document.getElementById('efSeat') || {}).value || '').trim(),
      type: ((document.getElementById('efType') || {}).value || '考试'),
      note: ((document.getElementById('efNote') || {}).value || '').trim()
    };
    if (ui.editingExam) {
      for (var i = 0; i < state.exams.length; i++) {
        if (state.exams[i].id === exam.id) { state.exams[i] = exam; break; }
      }
    } else {
      state.exams.push(exam);
    }
    var wasEditing = !!ui.editingExam;
    state.exams.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    state.meta.demo = false;
    save();
    closeSheet();
    renderExams();
    renderMe();
    updateExamDot();
    toast(wasEditing ? '考试已更新' : '考试已添加');
  }

  function deleteExam(id) {
    var e = findExam(id);
    if (!e) return;
    if (!global.confirm('删除「' + e.name + '」这场考试？')) return;
    state.exams = state.exams.filter(function (x) { return x.id !== id; });
    save();
    closeSheet();
    renderExams();
    renderMe();
    updateExamDot();
    toast('已删除');
  }

  /* ---------------------------------------------------------------- 设置 */

  function openSettings() {
    var s = state.settings;
    var html = sheetHead('设置', '学期、作息和个人信息');
    html += '<div class="field"><label>学期名称</label><input class="input" id="stSemesterName" value="' + esc(s.semesterName) + '"></div>';
    html += '<div class="row-2"><div class="field"><label>开学第一周周一</label>' +
      '<input class="input" type="date" id="stStart" value="' + esc(s.semesterStart) + '"></div>' +
      '<div class="field"><label>学期总周数</label>' +
      '<input class="input" type="number" id="stTotal" min="1" max="30" value="' + s.totalWeeks + '"></div></div>';
    html += '<div class="field"><label>当前周 <span>0 = 按日期自动</span></label>' +
      '<input class="input" type="number" id="stCurrent" min="0" max="30" value="' + s.currentWeek + '"></div>';

    html += '<div class="row-2"><div class="field"><label>姓名</label>' +
      '<input class="input" id="stName" value="' + esc(s.studentName) + '" placeholder="选填"></div>' +
      '<div class="field"><label>专业</label>' +
      '<input class="input" id="stMajor" value="' + esc(s.major) + '" placeholder="选填"></div></div>';
    html += '<div class="field"><label>班级</label><input class="input" id="stClass" value="' + esc(s.className) + '" placeholder="选填"></div>';

    html += '<div class="field"><label>外观</label><div class="seg">';
    [['auto', '跟随系统'], ['light', '浅色'], ['dark', '深色']].forEach(function (t) {
      html += '<button class="' + (s.theme === t[0] ? 'is-active' : '') + '" data-act="setTheme" data-theme="' + t[0] + '">' + t[1] + '</button>';
    });
    html += '</div></div>';

    html += '<div class="field" style="margin-top:18px"><label>作息时间 <span>' + state.settings.periods.length + ' 节，可自行调整</span></label>';
    s.periods.forEach(function (p, i) {
      html += '<div class="period-row"><b>' + (i + 1) + '</b>' +
        '<input class="input" type="time" data-pk="start" data-i="' + i + '" value="' + esc(p.start) + '">' +
        '<input class="input" type="time" data-pk="end" data-i="' + i + '" value="' + esc(p.end) + '"></div>';
    });
    html += '</div>';

    html += '<div class="btn-row"><button class="btn soft" data-act="closeSheet">取消</button>' +
      '<button class="btn primary" data-act="saveSettings">' + icon('check') + '保存设置</button></div>';
    html += '<div class="section-label" style="margin-top:20px">AI 对话</div>' +
      '<button class="btn soft block" data-act="chatManager">' + icon('spark') + '查看或删除本机会话（' + AI.loadChat().length + ' 条）</button>';
    html += '<div class="section-label" style="margin-top:20px">数据</div>';
    var use = storageUsage();
    html += '<div class="storage-row"><div class="sr-main"><b>本机占用 ' + fmtKB(use.total) + '</b>' +
      '<span>其中照片 ' + fmtKB(use.photos) + ' / 预算 ' + fmtKB(PHOTO_BUDGET) + '</span></div>' +
      '<div class="sr-bar"><i style="width:' + Math.min(100, Math.round(use.photos / PHOTO_BUDGET * 100)) + '%"></i></div></div>';
    html += '<button class="btn soft block" data-act="exportICS">' + icon('calendar') + '导出课程与考试 ICS 日历</button>' +
      '<button class="btn soft block" data-act="exportData">' + icon('download') + '加密备份与恢复</button>' +
      '<button class="btn danger block" style="margin-top:8px" data-act="clearAll">' + icon('trash') + '清空所有数据</button>';
    openSheet(html);
  }

  function saveSettings() {
    var start = (document.getElementById('stStart') || {}).value || '';
    if (!S.parseISO(start)) { toast('开学日期不对'); return; }
    var total = parseInt((document.getElementById('stTotal') || {}).value, 10);
    var current = parseInt((document.getElementById('stCurrent') || {}).value, 10);
    if (!total || total < 1 || total > 30) total = 20;
    if (isNaN(current) || current < 0) current = 0;
    state.settings.semesterStart = start;
    state.settings.totalWeeks = total;
    state.settings.currentWeek = Math.min(current, total);
    state.settings.semesterName = ((document.getElementById('stSemesterName') || {}).value || '').trim() || '当前学期';
    state.settings.studentName = ((document.getElementById('stName') || {}).value || '').trim();
    state.settings.major = ((document.getElementById('stMajor') || {}).value || '').trim();
    state.settings.className = ((document.getElementById('stClass') || {}).value || '').trim();
    var themeBtn = document.querySelector('#sheetBody .seg button.is-active');
    if (themeBtn) state.settings.theme = themeBtn.getAttribute('data-theme');

    var rows = document.querySelectorAll('#sheetBody .period-row');
    var periods = [];
    Array.prototype.forEach.call(rows, function (row) {
      var a = row.querySelector('[data-pk="start"]').value;
      var b = row.querySelector('[data-pk="end"]').value;
      if (/^\d{1,2}:\d{2}$/.test(a) && /^\d{1,2}:\d{2}$/.test(b)) periods.push({ start: a, end: b });
    });
    if (periods.length) state.settings.periods = periods;

    if (ui.week > total) ui.week = total;
    save();
    applyTheme();
    closeSheet();
    renderAll();
    toast('设置已保存');
  }

  function setThemeOption(theme) {
    Array.prototype.forEach.call(document.querySelectorAll('#sheetBody .seg button'), function (b) {
      b.classList.toggle('is-active', b.getAttribute('data-theme') === theme);
    });
  }

  function clearConversation() {
    if (aiController) aiController.abort();
    aiController = null;
    aiBusy = false;
    var cleared = AI.clearChat();
    aiHistory = [];
    if (!cleared.ok) toast(cleared.error || '会话清除失败');
    renderAssistant();
  }
  function openChatManager() {
    var history = AI.loadChat();
    var html = sheetHead('本机 AI 会话', history.length + ' 条消息 · 最多保留 60 条');
    if (!history.length) html += '<div class="empty-card"><h3>还没有对话</h3><p>提问后才会在本机保存。</p></div>';
    else {
      html += '<div class="detail-list">';
      history.slice(-10).forEach(function (message) {
        html += '<div class="detail-row"><span class="di">' + icon(message.role === 'user' ? 'user' : 'spark') + '</span><div><div class="dt">' + (message.role === 'user' ? '我' : esc(message.mode || '本地助手')) + '</div><div class="dv">' + esc(message.text) + '</div></div></div>';
      });
      html += '</div><p class="form-hint">这里显示最近 10 条，仅用于核对本机记录。</p>';
    }
    html += '<div class="btn-row"><button class="btn soft" data-act="closeSheet">返回</button>' + (history.length ? '<button class="btn danger" data-act="clearAssistant">删除全部会话</button>' : '') + '</div>';
    openSheet(html);
  }
  function exportData() {
    openSheet(sheetHead('加密备份', 'AES-GCM 256 + PBKDF2-SHA256；不上传密码或数据') +
      '<div class="menu-card"><div class="menu-title">导出</div>' +
      '<div class="field"><label for="backupPassword">备份密码（8–128 位）</label><input id="backupPassword" type="password" minlength="8" maxlength="128" autocomplete="new-password"></div>' +
      '<div class="field"><label for="backupPasswordAgain">再次输入</label><input id="backupPasswordAgain" type="password" minlength="8" maxlength="128" autocomplete="new-password"></div>' +
      '<p class="form-hint">密码不会保存，遗失后无法恢复。备份包含课程、考试、日程、日记、成绩和设置。</p>' +
      '<button class="btn primary wide" data-act="exportBackupConfirm">加密并导出</button></div>' +
      '<div class="menu-card"><div class="menu-title">恢复</div>' +
      '<div class="field"><label for="backupFile">选择加密备份 JSON</label><input id="backupFile" type="file" accept=".json,application/json"></div>' +
      '<div class="field"><label for="backupImportPassword">备份密码</label><input id="backupImportPassword" type="password" minlength="8" maxlength="128" autocomplete="off"></div>' +
      '<p class="form-hint">文件最大 25MB；先完整解密和校验，再替换本页主数据。失败不会清空现有数据。</p>' +
      '<button class="btn soft wide" data-act="importBackupConfirm">验证并恢复</button></div>' +
      '<div id="backupStatus" class="form-hint" role="status"></div>');
  }
  function exportBackupConfirm() {
    var password = $('backupPassword').value, again = $('backupPasswordAgain').value;
    if (password !== again) { toast('两次输入的密码不一致'); return; }
    var status = $('backupStatus'); if (status) status.textContent = '正在本机加密…';
    SEC.exportBackup(state, password).then(function (text) {
      downloadText('新大课表-加密备份-' + S.isoDate(new Date()) + '.json', 'application/json', text);
      if (status) status.textContent = '加密备份已导出；密码没有写入文件。';
      toast('已导出 AES-GCM 加密备份');
    }).catch(function (e) { if (status) status.textContent = e.message; toast(e.message); });
  }
  function importBackupConfirm() {
    var input = $('backupFile'), file = input && input.files && input.files[0];
    var password = $('backupImportPassword').value;
    if (!file) { toast('请先选择加密备份文件'); return; }
    if (file.size > SEC.MAX_BACKUP_BYTES) { toast('备份文件超过 25MB 上限'); return; }
    if (!global.confirm('验证成功后将替换课程、考试、日程、日记、成绩和设置。建议先导出当前备份，是否继续？')) return;
    var status = $('backupStatus'); if (status) status.textContent = '正在解密并校验，原数据尚未改动…';
    var reader = new FileReader();
    reader.onerror = function () { toast('备份文件读取失败'); };
    reader.onload = function () {
      SEC.importBackup(String(reader.result || ''), password, S).then(function (imported) {
        var previousState = state;
        state = imported;
        if (!save()) { state = previousState; S.write(previousState); throw new Error('本机保存失败，现有数据已保留'); }
        closeSheet(); renderAll(); toast('加密备份已验证并恢复');
      }).catch(function (e) { if (status) status.textContent = e.message; toast(e.message); });
    };
    reader.readAsText(file, 'utf-8');
  }

  function openPrivacy() {
    var html = sheetHead('隐私说明', '这个 App 存了什么、发到哪，逐条列给你');
    html += '<div class="detail-list">' +
      '<div class="detail-row"><span class="di">' + icon('file') + '</span><div><div class="dt">存在手机里的</div>' +
      '<div class="dv">课表（含备注和教材）、考试、成绩、个人日程、重要日子、日记与日记照片、设置都存在本机 localStorage；Todo 使用 xju_todos_v1，常用链接使用 xju_links_v1，AI 会话使用 xju_assistant_chat_v1，均只存本机。localStorage 与日记照片不是加密存储，请使用系统锁屏并谨慎分享设备；导出的备份才使用 AES-GCM 加密。上课提醒的排程存在私有 SharedPreferences；' +
      '抓取页临时写入私有 files/jwxt_capture.json，读取后删除。AI 的四级时间和模型选择存在 localStorage，用户下载的 GGUF 模型存在 IndexedDB，可在模型管理中删除。</div></div></div>' +
      '<div class="detail-row"><span class="di">' + icon('pin') + '</span><div><div class="dt">会连的域名</div>' +
      '<div class="dv">教务页是 jwxt.xju.edu.cn，校外入口是 webvpn1.xju.edu.cn，都在你主动点击时才打开。' +
      '倒数日来源会按你的点击打开 cet-kw.neea.edu.cn、www.gov.cn、www.xinjiang.gov.cn、net.xju.edu.cn 或 ehall.xju.edu.cn；也可打开你自填的 http(s) 来源。' +
      '只有你在 AI 模型管理中确认下载时，才连接 hf-mirror.com；huggingface.co 仅在你主动查看模型仓库时打开。App 不会后台自动同步这些页面。</div></div></div>' +
      '<div class="detail-row"><span class="di">' + icon('shield') + '</span><div><div class="dt">没有的东西</div>' +
      '<div class="dv">没有统计/广告/推送 SDK，没有账号体系；不读取登录页的密码框，不记录学号，不上传任何数据。AI 使用 MIT 许可的 wllama 本地运行时，模型推理不发送网络请求。</div></div></div>' +
      '<div class="detail-row"><span class="di">' + icon('settings') + '</span><div><div class="dt">申请的权限</div>' +
      '<div class="dv">网络（打开教务系统）、通知（上课提醒）、开机自启（重启后恢复提醒）、' +
      '旧系统写存储（保存课表图片，Android 9 及以下才需要）。</div></div></div>' +
      '<div class="detail-row"><span class="di">' + icon('check') + '</span><div><div class="dt">你可以自己核对</div>' +
      '<div class="dv">没有联网脚本、字体或图片请求；wllama 与 WASM 使用本地资源或内嵌在单文件中，无 CDN 回退。http 链接仅是 SVG 命名空间和你主动打开的官方/自定义来源。APK 里 assets/www 就是本目录 app/ 的源码。</div></div></div>' +
      '</div>';
    html += '<p class="form-hint">密码只在 App 内的教务登录页输入，直接交给学校服务器；本 App 不接触、也不保存。</p>';
    html += '<div class="btn-row"><button class="btn soft" data-act="chatManager">查看 AI 会话</button><button class="btn soft" data-act="links">管理常用链接</button></div>';
    html += '<div class="btn-row"><button class="btn soft" data-act="exportData">加密备份</button><button class="btn soft" data-act="securityCheck">安全自检</button></div>';
    html += '<button class="btn soft block" data-act="closeSheet">知道了</button>';
    openSheet(html);
  }
  function openSecurityCheck() {
    var checks = SEC.selfCheck();
    var html = sheetHead('安全自检', '只检查本机能力，不联网、不读取私人内容');
    checks.forEach(function (check) {
      html += '<div class="detail-row"><span>' + (check.ok ? '✓' : '⚠') + '</span><span>' + esc(check.name) + ' · ' + (check.ok ? '通过' : '当前环境不可用') + '</span></div>';
    });
    html += '<div class="menu-card"><div class="menu-title">防护边界</div><p class="form-hint">链接仅允许无用户名密码的 http(s)，导入 HTML/文本上限 5MB；备份口令不保存。Android 证书错误须同时匹配校园域名和本次证书 SHA256 指纹才可继续。</p>' +
      '<p class="form-hint">localStorage 本身不加密；单文件的内联脚本、WASM 与 blob worker 暂不启用严格 CSP，请勿把 CSP 未启用误报成“全部防护已开启”。</p></div>';
    html += '<button class="btn soft block" data-act="closeSheet">完成</button>';
    openSheet(html);
  }

  function openAbout() {
    var ver = '1.9.7';
    try {
      if (bridge() && typeof bridge().getVersion === 'function') {
        ver = bridge().getVersion() || ver;
      }
    } catch (e) { /* web build */ }
    var html = sheetHead('关于新大课表', '一个更清楚看课表的小工具');
    html += '<div class="import-hero"><div class="ih-icon">' + icon('book') + '</div>' +
      '<div><b>新大课表 · v' + esc(ver) + '</b><p>为新疆大学同学做的轻量课表：周课表、考试与重要日子倒数、个人日程、日记本与教务系统导入。</p></div></div>';
    html += '<div class="about-motto"><span>校训</span><b>团结 · 紧张 · 质朴 · 活泼</b></div>';
    html += '<div class="detail-list">' +
      '<div class="detail-row"><span class="di">' + icon('shield') + '</span><div><div class="dt">隐私</div>' +
      '<div class="dv">所有数据只保存在你的手机浏览器 / App 本地，不上传服务器，不保存教务系统密码。</div></div></div>' +
      '<div class="detail-row"><span class="di">' + icon('file') + '</span><div><div class="dt">导入说明</div>' +
      '<div class="dv">教务系统页面解析采用通用青果表格规则；如果学校页面改版导致识别不到，可先用文本或手动录入。</div></div></div>' +
      '<div class="detail-row"><span class="di">' + icon('spark') + '</span><div><div class="dt">视觉</div>' +
      '<div class="dv">以新疆大学官方新大红（R150 G30 B25）作为强调色；浅色保留暖纸质感，深色采用近黑暖褐与玻璃面板。天山单线雪岭、细网格与艾德莱斯竖带均为原创演绎，图标为原创图形。</div></div></div>' +
      '<div class="detail-row"><span class="di">' + icon('pin') + '</span><div><div class="dt">校区</div>' +
      '<div class="dv">红湖校园（胜利路 666 号）、友好校园、博达校园（华瑞街 777 号）、喀什校区。</div></div></div>' +
      '</div>';
    html += '<button class="btn soft block" data-act="closeSheet">知道了</button>';
    openSheet(html);
  }

  function clearAll() {
    if (!global.confirm('清空全部课程、考试、个人日程、日记与设置？日记照片也会一起删掉，此操作不可恢复。')) return;
    S.clear();
    TD.clear();
    AI.clearChat();
    aiHistory = [];
    try { global.localStorage.removeItem(LINK_KEY); } catch (e) { /* optional local data */ }
    state = S.emptyState();
    ui.demoPreview = false;
    ui.week = 1;
    ui.diaryQuery = '';
    if (els.diarySearch) els.diarySearch.value = '';
    closeSheet();
    renderAll();
    showOnboarding();
    toast('已清空');
  }

  /* ---------------------------------------------------------------- 引导 */

  function showOnboarding() {
    if (!els.onboarding) return;
    ui.onboarding = true;
    els.onboarding.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function hideOnboarding() {
    if (!els.onboarding) return;
    ui.onboarding = false;
    els.onboarding.hidden = true;
    if (!els.sheet || els.sheet.hidden) document.body.style.overflow = '';
  }

  /* ---------------------------------------------------------------- 本地 AI 助手 */

  function assistantPromptChip(question, label) {
    return '<button class="chat-chip" data-act="assistantPrompt" data-q="' + esc(question) + '">' + esc(label) + '</button>';
  }
  function assistantCardHtml(card) {
    var lines = card.lines && card.lines.length ? card.lines.map(esc).join('<br>') : esc(card.value || '');
    return '<div class="assistant-data-card"><span>' + esc(card.eyebrow || '本地数据') + '</span><b>' + esc(card.title || '') + '</b><p>' + lines + (card.meta ? '<br>' + esc(card.meta) : '') + '</p></div>';
  }
  function assistantMessageHtml(message) {
    var user = message.role === 'user';
    var html = '<div class="chat-row ' + (user ? 'is-user' : 'is-assistant') + '" id="' + esc(message.id) + '">';
    html += '<div class="chat-bubble"><div class="chat-meta">' + (user ? '我' : esc(message.mode || '本地助手')) + '</div><div class="chat-text">' + esc(message.text || '').replace(/\n/g, '<br>') + '</div>';
    if (!user && message.cards && message.cards.length) html += '<div class="assistant-cards">' + message.cards.map(assistantCardHtml).join('') + '</div>';
    if (!user && message.source) {
      html += '<p class="chat-source">来源：' + esc(message.source) + '</p>';
      if (/^https?:/.test(message.source)) html += '<a class="btn soft sm" href="' + esc(message.source) + '" target="_blank" rel="noopener noreferrer">核对来源 ↗</a>';
    }
    if (!user && message.view) {
      var labels = { schedule: '跳到课表', exams: '跳到考试', plan: '跳到日程' };
      html += '<button class="btn soft sm" data-act="assistantGo" data-view="' + esc(message.view) + '">' + (labels[message.view] || '打开对应页面') + '</button>';
    }
    return html + '</div></div>';
  }
  function scrollChat() {
    var list = $('assistantMessages');
    if (list) list.scrollTop = list.scrollHeight;
  }
  function setAssistantBusy(busy) {
    var send = $('assistantSendBtn'), loading = $('assistantLoading');
    if (send) { send.disabled = busy; send.innerHTML = icon('spark') + (busy ? '处理中' : '发送'); }
    if (loading) loading.hidden = !busy;
  }
  function aiStatusTail(status) {
    return String(status || '').replace(/^规则回答可用\s*[·:：]?\s*/, '');
  }
  function updateAssistantStatus(status) {
    var node = $('assistantModelStatus');
    if (node) node.textContent = aiStatusTail(status || aiStatus);
    var dot = $('assistantStatusDot');
    if (dot) dot.setAttribute('data-state', status.indexOf('失败') >= 0 ? 'failed' : status.indexOf('下载中') >= 0 ? 'downloading' : status.indexOf('已加载') >= 0 ? 'loaded' : 'idle');
  }
  function renderAssistant() {
    if (!els.assistantContent) return;
    if (!AI) {
      els.assistantContent.innerHTML = '<section class="ai-fallback"><h3>AI 模块没有加载成功</h3>' +
        '<p>本地推理引擎可能被系统回收，或 js/assistant.js 没能读完。重新打开 App 就能恢复；期间课表、成绩、考试、倒数日都照常离线可用。</p>' +
        '<span class="ai-fallback-hint">重新打开 App 后再试</span></section>';
      return;
    }
    var cfg = AI.settings(), states = AI.modelStates(), selected = AI.modelById(cfg.selectedModel);
    var downloaded = states[selected.id] && states[selected.id].downloaded;
    var statusTitle = downloaded ? selected.name : '规则回答';
    var html = '<button class="ai-brief" data-act="modelManager" aria-label="模型与离线说明">' +
      '<span class="ai-orb sm" aria-hidden="true"><i></i><i></i><i></i></span>' +
      '<span class="ai-brief-text"><b>' + esc(statusTitle) + '</b>' +
      '<small id="assistantModelStatus">端侧推理 · 不联网 · ' + esc(aiStatusTail(aiStatus)) + '</small></span>' +
      '<span class="assistant-status-dot" id="assistantStatusDot"></span>' + icon('settings') + '</button>';
    html += '<div class="chat-shell"><span class="ai-aurora" aria-hidden="true"></span><div class="chat-messages' + (aiHistory.length ? '' : ' is-empty') + '" id="assistantMessages" aria-live="polite">';
    if (!aiHistory.length) html += '<div class="chat-empty" id="assistantEmpty"><span class="ai-orb sm" aria-hidden="true"><i></i><i></i><i></i></span><h3>问一门课、一场考试，或一个日期</h3><p>数据不足会明确说「没查到」。</p></div>';
    aiHistory.forEach(function (message) { html += assistantMessageHtml(message); });
    html += '</div><div class="chat-loading" id="assistantLoading" hidden><span></span><span></span><span></span> 正在读取本地数据</div><p class="chat-error" id="assistantError" hidden></p>';
    html += '<div class="chat-chips">' + assistantPromptChip('下一节课上什么，在哪上？', '下一节课') + assistantPromptChip('还有多少天考四级？', '四级倒数') + assistantPromptChip('明天有什么课？', '明日课程') + assistantPromptChip('现在第几周？', '当前周次') + assistantPromptChip('最近一场考试是什么？', '最近考试') + assistantPromptChip('我的时间冲突有哪些？', '时间冲突') + '</div>';
    html += '<div class="chat-composer"><textarea id="assistantInput" rows="1" maxlength="200" placeholder="输入问题…" aria-label="向本地 AI 提问"></textarea><button class="btn primary" id="assistantSendBtn" data-act="assistantSend" aria-label="发送问题">' + icon('send') + '<span>发送</span></button></div>';
    html += '<div class="chat-footer"><span>多轮会话仅存本机，最多 60 条</span><button data-act="clearAssistant">清空会话</button></div></div>';
    els.assistantContent.innerHTML = html;
    setAssistantBusy(aiBusy);
    updateAssistantStatus(aiStatus);
    scrollChat();
    var inputEl = $('assistantInput');
    if (inputEl) {
      inputEl.addEventListener('input', function () {
        inputEl.style.height = 'auto';
        inputEl.style.height = Math.min(92, Math.max(44, inputEl.scrollHeight)) + 'px';
      });
    }
    /* 空舞台整块可点：点哪儿都落到输入框，别让人对着一片不会动的区域发呆 */
    var stage = $('assistantMessages');
    if (stage && !aiHistory.length) {
      stage.addEventListener('click', function () {
        var input = $('assistantInput');
        if (input) input.focus();
      });
    }
  }
  function appendAssistantMessage(message) {
    var saved = AI.appendChat(message);
    if (saved.ok) aiHistory = AI.loadChat();
    else {
      aiHistory = aiHistory.concat([message]);
      toast(saved.error || '会话未能保存，但本次回答仍可继续');
    }
  }
  function sendAssistant(question) {
    if (aiBusy) return;
    var input = $('assistantInput');
    var text = String(question == null ? (input ? input.value : '') : question).trim();
    if (!text) { toast('先输入一个问题'); return; }
    aiBusy = true;
    appendAssistantMessage({ role: 'user', text: text, at: new Date().toISOString() });
    renderAssistant();
    var list = $('assistantMessages');
    var pending = { id: 'assistant-pending', role: 'assistant', text: '', mode: '正在本地处理' };
    if (list) list.insertAdjacentHTML('beforeend', assistantMessageHtml(pending));
    setAssistantBusy(true);
    aiController = typeof global.AbortController === 'function' ? new global.AbortController() : null;
    var gotDelta = false;
    var opts = { store: S, state: state, assistantSettings: AI.settings(), now: new Date(), history: aiHistory, signal: aiController ? aiController.signal : null,
      onDelta: function (accumulated) {
        gotDelta = true;
        var textNode = document.querySelector('#assistant-pending .chat-text');
        if (textNode) textNode.textContent = accumulated;
        var loading = $('assistantLoading'); if (loading) loading.hidden = true;
        scrollChat();
      } };
    AI.askStream(text, opts).then(function (answer) {
      var old = $('assistant-pending'); if (old) old.parentNode.removeChild(old);
      appendAssistantMessage({ role: 'assistant', text: answer.text, mode: answer.mode, cards: answer.cards || AI.cardsForResult(answer), source: answer.source, view: answer.view, at: new Date().toISOString() });
      if (list) list.insertAdjacentHTML('beforeend', assistantMessageHtml(aiHistory[aiHistory.length - 1]));
      aiBusy = false; aiController = null; setAssistantBusy(false); updateAssistantStatus(aiStatus); scrollChat();
    }).catch(function (err) {
      var old = $('assistant-pending'); if (old) old.parentNode.removeChild(old);
      aiBusy = false; aiController = null; setAssistantBusy(false);
      if (err && err.name === 'AbortError') return;
      var error = $('assistantError');
      if (error) { error.hidden = false; error.textContent = '这次对话失败：' + (err.message || '未知错误') + '。请重试，规则回答仍可用。'; }
      if (!gotDelta) toast('对话失败，请重试');
    });
  }

  function openModelManager() {
    if (ui.tab !== 'assistant') switchTab('assistant', true);
    var cfg = AI.settings(), states = AI.modelStates(), cet = cfg.cet;
    var html = sheetHead('模型管理', '模型只存本机；不下载也能使用规则回答');
    html += '<div class="detail-list"><div class="detail-row"><span class="di">' + icon('shield') + '</span><div>' +
      '<div class="dt">离线边界</div><div class="dv">wllama 4.0.0 / WASM 随 App 本地分发。模型经 hf-mirror.com 下载；只有点击下载时联网，推理和提问不联网。</div></div></div></div>';
    html += '<p class="form-hint" id="aiDownloadStatus">' + esc(aiStatus) + '</p>';
    AI.MODELS.forEach(function (model) {
      var installed = states[model.id] && states[model.id].downloaded;
      var active = cfg.selectedModel === model.id;
      html += '<div class="menu-card"><div class="menu-title">' + esc(model.name) + '</div>' +
        '<div class="detail-row"><span class="di">' + icon('file') + '</span><div><div class="dt">' + model.sizeLabel + ' · ' + (installed ? '已下载' : '未下载') + '</div>' +
        '<div class="dv">' + esc(model.memoryLabel) + '<br>n_ctx 1024 · batch/ubatch 256 · ' + (global.crossOriginIsolated ? '4 线程' : '单线程降级') + '</div></div></div>' +
        '<div class="btn-row"><button class="btn soft" data-act="downloadModel" data-id="' + model.id + '" ' + (aiBusy ? 'disabled' : '') + '>' + (installed ? '重新下载' : '确认下载') + '</button>' +
        '<button class="btn ' + (active ? 'primary' : 'soft') + '" data-act="selectModel" data-id="' + model.id + '">' + (active ? '当前选用' : '选用') + '</button>' +
        (installed ? '<button class="btn danger" data-act="deleteModel" data-id="' + model.id + '">删除</button>' : '') + '</div>' +
        '<p class="form-hint"><a href="' + esc(model.sourceURL) + '" target="_blank" rel="noopener noreferrer">模型仓库与许可证 ↗</a> · 精确大小 ' + model.sizeBytes + ' 字节</p></div>';
    });
    html += '<div class="field"><label>模型辅助理解</label><div class="seg">' +
      '<button data-act="toggleModel" data-enabled="true" class="' + (cfg.modelEnabled ? 'is-active' : '') + '">启用</button>' +
      '<button data-act="toggleModel" data-enabled="false" class="' + (!cfg.modelEnabled ? 'is-active' : '') + '">只用规则</button></div></div>';
    html += '<div class="section-label">四级考试时间</div>' +
      '<div class="field"><label for="aiCetDate">考试日期</label><input class="input" type="date" id="aiCetDate" value="' + esc(cet.date) + '"></div>' +
      '<div class="row-2"><div class="field"><label>开始</label><input class="input" type="time" id="aiCetStart" value="' + esc(cet.start) + '"></div>' +
      '<div class="field"><label>结束</label><input class="input" type="time" id="aiCetEnd" value="' + esc(cet.end) + '"></div></div>' +
      '<p class="form-hint">默认来源：教育部教育考试院 CET 报名网；你修改后以本机设置为准。</p>' +
      '<div class="btn-row"><a class="btn soft" href="' + AI.CET_SOURCE + '" target="_blank" rel="noopener noreferrer">核对来源 ↗</a>' +
      '<button class="btn primary" data-act="saveAICET">保存四级时间</button></div>';
    html += '<button class="btn soft block" data-act="closeSheet">完成</button>';
    openSheet(html);
  }

  function downloadModel(id) {
    var model = AI.modelById(id);
    if (aiBusy) return;
    if (!global.confirm('下载 ' + model.name + '（' + model.sizeLabel + '）？\n仅本次下载需要网络；模型保存到本机 IndexedDB，提问和课表不会上传。')) return;
    aiBusy = true;
    AI.downloadModel(id).then(function () {
      AI.updateSettings({ selectedModel: id });
      aiBusy = false;
      renderMe();
      openModelManager();
      toast('模型已保存到本机');
    }).catch(function (err) {
      aiBusy = false;
      openModelManager();
      toast(err.message || '模型下载失败，规则回答仍可用');
    });
  }

  function saveAICET() {
    var saved = AI.saveCET({ date: ($('aiCetDate') || {}).value, start: ($('aiCetStart') || {}).value, end: ($('aiCetEnd') || {}).value });
    if (!saved.ok) { toast(saved.error); return; }
    closeSheet();
    renderAssistant();
    toast('四级时间已保存到本机');
  }

  /* ---------------------------------------------------------------- 动作 */

  function handleAct(act, el) {
    switch (act) {
      case 'scheduleMode':
        ui.scheduleMode = el.getAttribute('data-mode') === 'day' ? 'day' : 'week';
        try { global.localStorage.setItem('xju_schedule_view', ui.scheduleMode); } catch (e) { /* optional preference */ }
        renderDaily();
        break;
      case 'selectDay':
        ui.selectedDay = parseInt(el.getAttribute('data-day'), 10) || 1;
        renderDaily();
        break;
      case 'courseDetail': openCourseDetail(el.getAttribute('data-id')); break;
      case 'assistant': switchTab('assistant'); break;
      case 'me': switchTab('me'); break;
      case 'exams': switchTab('exams'); break;
      case 'modelManager': openModelManager(); break;
      case 'assistantPrompt': sendAssistant(el.getAttribute('data-q') || ''); break;
      case 'assistantSend': sendAssistant(); break;
      case 'assistantGo': switchTab(el.getAttribute('data-view') || 'schedule'); break;
      case 'clearAssistant':
        if (!aiHistory.length || confirm('删除本机全部 AI 会话？')) { clearConversation(); closeSheet(); toast('本机 AI 会话已清空'); }
        break;
      case 'chatManager': openChatManager(); break;
      case 'features': switchTab('features'); break;
      case 'links': closeSheet(); switchTab('links'); break;
      case 'addLink': openLinkForm(); break;
      case 'editLink': openLinkForm(el.getAttribute('data-id')); break;
      case 'saveLink': saveLink(); break;
      case 'deleteLink': deleteLink(el.getAttribute('data-id')); break;
      case 'addTodo': openTodoForm(null, el.getAttribute('data-date') || ''); break;
      case 'editTodo': openTodoForm(el.getAttribute('data-id')); break;
      case 'saveTodo': saveTodo(); break;
      case 'deleteTodo': deleteTodo(el.getAttribute('data-id')); break;
      case 'toggleTodo': {
        var toggled = TD.toggle(el.getAttribute('data-id'));
        if (toggled.ok) renderDaily(); else toast(toggled.error);
        break;
      }
      case 'exportICS': exportCalendar(); break;
      case 'downloadModel': downloadModel(el.getAttribute('data-id')); break;
      case 'selectModel': {
        var selected = AI.updateSettings({ selectedModel: el.getAttribute('data-id') });
        if (!selected.ok) toast(selected.error);
        renderMe(); openModelManager();
        break;
      }
      case 'deleteModel': {
        var modelId = el.getAttribute('data-id');
        if (!global.confirm('删除这个本机模型？课表与规则回答不会受影响。')) break;
        aiBusy = true;
        AI.deleteModel(modelId).then(function () { aiBusy = false; openModelManager(); }).catch(function (err) { aiBusy = false; toast(err.message); });
        break;
      }
      case 'toggleModel':
        AI.updateSettings({ modelEnabled: el.getAttribute('data-enabled') === 'true' });
        openModelManager();
        break;
      case 'saveAICET': saveAICET(); break;
      case 'closeSheet': closeSheet(); break;
      case 'import': openImport(); break;
      case 'openImport': openImport(); break;
      case 'pickFile': {
        var f = document.getElementById('importFile');
        if (f) f.click();
        break;
      }
      case 'parseImport': {
        var ta = document.getElementById('importText');
        var text = ta ? ta.value : '';
        if (!text.trim()) { toast('先粘贴一点课表内容'); break; }
        handleImport(text, '粘贴的文本');
        break;
      }
      case 'applyImport': applyImport(el.getAttribute('data-mode')); break;
      case 'bridgeOpen': bridgeOpen(); break;
      case 'retryCapture': closeSheet(); bridgeOpen(); break;
      case 'addCourse': openCourseForm(); break;
      case 'courseList': openCourseList(); break;
      case 'editCourse': openCourseForm(el.getAttribute('data-id')); break;
      case 'saveCourse': saveCourse(); break;
      case 'deleteCourse': deleteCourse(el.getAttribute('data-id')); break;
      case 'addSession': addSessionRow(); break;
      case 'delSession': {
        var row = closest(el, '.session-row');
        if (row) row.parentNode.removeChild(row);
        break;
      }
      case 'pickColor': {
        Array.prototype.forEach.call(document.querySelectorAll('#sheetBody .swatch'), function (b) {
          b.classList.remove('is-active');
        });
        el.classList.add('is-active');
        break;
      }
      case 'addExam': openExamForm(); break;
      case 'editExam': openExamForm(el.getAttribute('data-id')); break;
      case 'saveExam': saveExam(); break;
      case 'deleteExam': deleteExam(el.getAttribute('data-id')); break;
      case 'reminder': openReminderSheet(); break;
      case 'setReminderLead': {
        var lead = parseInt(el.getAttribute('data-lead'), 10) || 0;
        state.settings.reminderLead = lead;
        save();
        renderMe();
        syncReminders();
        openReminderSheet();
        break;
      }
      case 'grades': openGrades(); break;
      case 'plan': switchTab('plan'); break;
      case 'planWeek': {
        setWeek(ui.week + (parseInt(el.getAttribute('data-delta'), 10) || 0));
        renderPlan();
        break;
      }
      case 'addEvent': openEventForm(null, el.getAttribute('data-day')); break;
      case 'editEvent': openEventForm(el.getAttribute('data-id')); break;
      case 'saveEvent': saveEvent(); break;
      case 'deleteEvent': deleteEvent(el.getAttribute('data-id')); break;
      case 'addCountdown': openCountdownForm(); break;
      case 'addWinterStart': openCountdownForm(null, { title: '寒假开始', category: 'vacation', start: '', end: '', note: '请按新疆大学最新校历填写。', sourceName: '新疆大学校历', sourceURL: 'https://ehall.xju.edu.cn/' }); break;
      case 'addWinterEnd': openCountdownForm(null, { title: '寒假结束', category: 'vacation', start: '', end: '', note: '请按新疆大学最新校历填写；如指开学日，可把名称改为「春季学期开学」。', sourceName: '新疆大学校历', sourceURL: 'https://ehall.xju.edu.cn/' }); break;
      case 'editCountdown': openCountdownForm(el.getAttribute('data-id')); break;
      case 'saveCountdown': saveCountdownForm(); break;
      case 'deleteCountdown': deleteCountdown(el.getAttribute('data-id')); break;
      case 'filterCountdown': ui.countdownFilter = el.getAttribute('data-filter') || 'all'; renderCountdowns(); break;
      case 'restoreCountdowns': restoreCountdowns(); break;
      case 'viewCourse': openCourseDetail(el.getAttribute('data-id')); break;
      case 'days': switchTab('days'); break;
      case 'diary': switchTab('diary'); break;
      case 'writeDiary': openDiaryForm(); break;
      case 'editDiary': openDiaryForm(el.getAttribute('data-id')); break;
      case 'pickMood': pickMood(el); break;
      case 'saveDiary': saveDiary(); break;
      case 'deleteDiary': deleteDiary(); break;
      case 'pickPhoto': {
        var pin = $('dyPhotoInput');
        if (pin) pin.click();
        break;
      }
      case 'removePhoto': {
        var pi = parseInt(el.getAttribute('data-i'), 10);
        if (pi >= 0 && pi < ui.editingPhotos.length) ui.editingPhotos.splice(pi, 1);
        renderPhotoGrid();
        break;
      }
      case 'viewPhoto': viewPhoto(el.getAttribute('data-id'), parseInt(el.getAttribute('data-i'), 10) || 0); break;
      case 'photoStep': {
        var step = parseInt(el.getAttribute('data-step'), 10) || 0;
        viewPhoto(el.getAttribute('data-id'), (parseInt(el.getAttribute('data-i'), 10) || 0) + step);
        break;
      }
      case 'clearDiarySearch':
        ui.diaryQuery = '';
        if (els.diarySearch) els.diarySearch.value = '';
        renderDiaryList();
        break;
      case 'privacy': openPrivacy(); break;
      case 'gradesImport': openGradeImport(); break;
      case 'gradesBridge': closeSheet(); bridgeOpen(); break;
      case 'parseGradesText': {
        var gta = document.getElementById('gradeText');
        var gtxt = gta ? gta.value : '';
        if (!gtxt.trim()) { toast('先粘贴一点成绩内容'); break; }
        handleGradeImport(gtxt, '粘贴的文本');
        break;
      }
      case 'applyGrades': applyGrades(); break;
      case 'gpa': openGpaCalc(false); break;
      case 'gpaCalc': openGpaCalc(true); break;
      case 'gpaAddRow': {
        ui.gpaRows = (ui.gpaRows || []).concat([{ name: '', credit: '', score: '' }]);
        openGpaCalc(false);
        break;
      }
      case 'gpaDelRow': {
        var gi = parseInt(el.getAttribute('data-i'), 10);
        if (ui.gpaRows && gi >= 0 && gi < ui.gpaRows.length) {
          ui.gpaRows.splice(gi, 1);
          if (!ui.gpaRows.length) ui.gpaRows.push({ name: '', credit: '', score: '' });
        }
        openGpaCalc(false);
        break;
      }
      case 'gpaReset': openGpaCalc(true); break;
      case 'clearGrades': clearGrades(); break;
      case 'clearGradesConfirm': clearGradesConfirm(); break;
      case 'exportImage': exportWeekImage(); break;
      case 'settings': openSettings(); break;
      case 'saveSettings': saveSettings(); break;
      case 'setTheme': setThemeOption(el.getAttribute('data-theme')); break;
      case 'export': exportData(); break;
      case 'exportData': exportData(); break;
      case 'importData': exportData(); break;
      case 'exportBackupConfirm': exportBackupConfirm(); break;
      case 'importBackupConfirm': importBackupConfirm(); break;
      case 'securityCheck': openSecurityCheck(); break;
      case 'about': openAbout(); break;
      case 'clearAll': clearAll(); break;
      case 'gotoToday': gotoToday(); break;
      default: break;
    }
  }

  /* ---------------------------------------------------------------- 启动 */

  setTimeout(function () { syncReminders(true); }, 900);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window, document);
