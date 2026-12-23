/* 新大课表 · 端侧 AI 助手
 * 确定性函数负责日期、课程、考试与冲突；wllama 只在规则无法识别时辅助输出 intent + slots。
 * 模型文件由用户主动下载到 IndexedDB；运行时和 WASM 随 App 本地分发，无 CDN 回退。
 */
(function (global) {
  'use strict';
  var XJU = global.XJU = global.XJU || {};

  // ASSISTANT_CORE_START
  var CET_SOURCE = 'https://cet-kw.neea.edu.cn/';
  var DEFAULT_CET = {
    date: '2026-12-12', start: '09:00', end: '11:20',
    sourceName: '教育部教育考试院 CET 报名网', sourceURL: CET_SOURCE
  };
  var MODELS = [
    {
      id: 'qwen3-0.6b', name: 'Qwen3 0.6B · 中文优先', file: 'Qwen3-0.6B-Q4_K_M.gguf',
      sizeBytes: 396705472, sizeLabel: '396.7 MB', memoryLabel: '桌面 Edge UA 内存实测约 1.22 GB；Android 待测',
      sha256: 'ac2d97712095a558e31573f62f466a3f9d93990898b0ec79d7c974c1780d524a',
      url: 'https://hf-mirror.com/unsloth/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q4_K_M.gguf',
      sourceURL: 'https://huggingface.co/unsloth/Qwen3-0.6B-GGUF'
    },
    {
      id: 'smollm2-360m', name: 'SmolLM2 360M · 低内存', file: 'SmolLM2-360M-Instruct-Q4_K_M.gguf',
      sizeBytes: 270590880, sizeLabel: '270.6 MB', memoryLabel: '约 400 MB RAM（参考值，非本机实测）',
      sha256: '2fa3f013dcdd7b99f9b237717fa0b12d75bbb89984cc1274be1471a465bac9c2',
      url: 'https://hf-mirror.com/bartowski/SmolLM2-360M-Instruct-GGUF/resolve/main/SmolLM2-360M-Instruct-Q4_K_M.gguf',
      sourceURL: 'https://huggingface.co/bartowski/SmolLM2-360M-Instruct-GGUF'
    },
    {
      id: 'gemma3-270m', name: 'Gemma 3 270M · 轻量备选', file: 'gemma-3-270m-it-Q5_K_M.gguf',
      sizeBytes: 260027424, sizeLabel: '260.0 MB', memoryLabel: '桌面 Edge UA 内存实测约 860.6 MB；Android 待测',
      sha256: '0d29b1a23a4cb1f14fda28c9e63563fa4bbefb6f34db4f7e873bb72edd932b00',
      url: 'https://hf-mirror.com/unsloth/gemma-3-270m-it-GGUF/resolve/main/gemma-3-270m-it-Q5_K_M.gguf',
      sourceURL: 'https://huggingface.co/unsloth/gemma-3-270m-it-GGUF'
    }
  ];
  var INTENTS = ['next_course', 'cet_countdown', 'day_courses', 'current_week', 'nearest_exam', 'time_conflicts', 'unknown'];
  var GBNF = 'root ::= "{" ws "\\\"intent\\\"" ws ":" ws intent "," ws "\\\"slots\\\"" ws ":" ws slots "}" ws\n' +
    'intent ::= "\\\"next_course\\\"" | "\\\"cet_countdown\\\"" | "\\\"day_courses\\\"" | "\\\"current_week\\\"" | "\\\"nearest_exam\\\"" | "\\\"time_conflicts\\\"" | "\\\"unknown\\\""\n' +
    'slots ::= "{" ws "\\\"day\\\"" ws ":" ws day "}"\n' +
    'day ::= "\\\"today\\\"" | "\\\"tomorrow\\\"" | "\\\"unknown\\\""\n' +
    'ws ::= [ \\t\\n]*';

  var CHAT_KEY = 'xju_assistant_chat_v1';
  function chatStorage(storage) { return storage || global.localStorage; }
  function loadChat(storage) {
    try {
      var list = JSON.parse(chatStorage(storage).getItem(CHAT_KEY) || '[]');
      if (!Array.isArray(list)) return [];
      return list.filter(function (m) { return m && (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string'; }).slice(-60).map(function (m) {
        return { id: String(m.id || ('m' + Math.random().toString(36).slice(2))), role: m.role, text: m.text.slice(0, 4000), mode: String(m.mode || ''), view: String(m.view || ''), cards: Array.isArray(m.cards) ? m.cards.slice(0, 3) : [], at: +m.at || Date.now() };
      });
    } catch (e) { return []; }
  }
  function saveChat(messages, storage) {
    try { chatStorage(storage).setItem(CHAT_KEY, JSON.stringify(messages.slice(-60))); return { ok: true }; }
    catch (e) { return { ok: false, error: '对话保存失败：本机存储不可用' }; }
  }
  function appendChat(message, storage) {
    var list = loadChat(storage);
    list.push({ id: message.id || ('m' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)), role: message.role, text: String(message.text || ''), mode: message.mode || '', view: message.view || '', cards: message.cards || [], at: message.at || Date.now() });
    var result = saveChat(list, storage);
    return result.ok ? { ok: true, message: list[list.length - 1] } : result;
  }
  function clearChat(storage) {
    try { chatStorage(storage).removeItem(CHAT_KEY); return { ok: true }; }
    catch (e) { return { ok: false, error: '无法清除本机对话' }; }
  }
  function cardsForResult(result) {
    if (!result || result.intent === 'unknown') return [];
    var titles = { next_course: '课程安排', cet_countdown: '四级倒计时', day_courses: '课程列表', current_week: '教学周次', nearest_exam: '考试安排', time_conflicts: '时间冲突' };
    return [{ title: titles[result.intent] || '本地数据', lines: result.text.split('；'), meta: '来自本机课表与设置' }];
  }

  function validDate(iso) {
    var m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return false;
    var d = new Date(+m[1], +m[2] - 1, +m[3]);
    return d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3];
  }
  function validTime(s) { return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(s || '')); }
  function copy(o) { return JSON.parse(JSON.stringify(o)); }
  function modelById(id) {
    for (var i = 0; i < MODELS.length; i++) if (MODELS[i].id === id) return MODELS[i];
    return MODELS[0];
  }
  function settings(storage) {
    var out = { selectedModel: 'qwen3-0.6b', modelEnabled: true, cet: copy(DEFAULT_CET) };
    try {
      var raw = (storage || global.localStorage).getItem('xju_assistant_v1');
      if (!raw) return out;
      var saved = JSON.parse(raw);
      if (saved.selectedModel && modelById(saved.selectedModel).id === saved.selectedModel) out.selectedModel = saved.selectedModel;
      out.modelEnabled = saved.modelEnabled !== false;
      if (saved.cet && validDate(saved.cet.date) && validTime(saved.cet.start) && validTime(saved.cet.end)) {
        out.cet = {
          date: saved.cet.date, start: saved.cet.start, end: saved.cet.end,
          sourceName: String(saved.cet.sourceName || '自定义设置'),
          sourceURL: /^https?:\/\//.test(saved.cet.sourceURL || '') ? saved.cet.sourceURL : CET_SOURCE
        };
      }
    } catch (e) { /* 存储不可用时仍可使用默认规则回答 */ }
    return out;
  }
  function updateSettings(patch, storage) {
    var current = settings(storage);
    if (patch.selectedModel && modelById(patch.selectedModel).id === patch.selectedModel) current.selectedModel = patch.selectedModel;
    if (typeof patch.modelEnabled === 'boolean') current.modelEnabled = patch.modelEnabled;
    try {
      (storage || global.localStorage).setItem('xju_assistant_v1', JSON.stringify(current));
      return { ok: true, settings: current };
    } catch (e) { return { ok: false, error: '本机存储不可用，设置未保存' }; }
  }
  function saveCET(input, storage) {
    var date = String(input.date || '');
    var start = String(input.start || '');
    var end = String(input.end || '');
    if (!validDate(date) || !validTime(start) || !validTime(end)) return { ok: false, error: '请填写有效的日期和时间' };
    if (end <= start) return { ok: false, error: '结束时间应晚于开始时间' };
    var current = settings(storage);
    current.cet = { date: date, start: start, end: end, sourceName: '用户设置（默认来源：教育部教育考试院）', sourceURL: CET_SOURCE };
    try {
      (storage || global.localStorage).setItem('xju_assistant_v1', JSON.stringify(current));
      return { ok: true, settings: current };
    } catch (e) { return { ok: false, error: '本机存储不可用，设置未保存' }; }
  }

  /* 先覆盖高频确定性问法；模型只处理这里返回 unknown 的自然语言。 */
  function classify(text) {
    var q = String(text || '').trim();
    if (!q) return { intent: 'unknown', slots: { day: 'unknown' } };
    if (/冲突|撞课|时间重|课程重/.test(q)) return { intent: 'time_conflicts', slots: { day: 'unknown' } };
    if (/四级|CET[ -]?4/i.test(q)) return { intent: 'cet_countdown', slots: { day: 'unknown' } };
    if (/下一节|下节|下门|接下来.{0,5}课|下一门/.test(q)) return { intent: 'next_course', slots: { day: 'unknown' } };
    if (/今天|今日|明天|明日/.test(q) && /课|上什么|安排/.test(q)) {
      return { intent: 'day_courses', slots: { day: /明天|明日/.test(q) ? 'tomorrow' : 'today' } };
    }
    if (/第几周|多少周|本周.{0,4}周|当前.{0,4}周/.test(q)) return { intent: 'current_week', slots: { day: 'unknown' } };
    if (/最近.{0,5}考试|下一场考试|下次考试|最近.{0,4}考/.test(q)) return { intent: 'nearest_exam', slots: { day: 'unknown' } };
    return { intent: 'unknown', slots: { day: 'unknown' } };
  }

  function result(intent, text, view, source) {
    return { intent: intent, text: text, view: view || '', source: source || '', mode: '规则回答' };
  }
  function dayName(date) { return '周' + '日一二三四五六'.charAt(date.getDay()); }
  function fullDate(date) { return date.getFullYear() + '年' + (date.getMonth() + 1) + '月' + date.getDate() + '日'; }
  function missingPlace(place) { return place ? String(place) : '地点没查到'; }
  function courseLine(S, state, item) {
    var t = S.sessionTime(state, item.session);
    return item.course.name + '，' + t.label + '，' + missingPlace(item.course.room) + '，第' + item.session.start + '–' + item.session.end + '节';
  }
  function answerIntent(parsed, ctx) {
    var S = ctx.store, state = ctx.state, now = ctx.now || new Date();
    var intent = parsed && parsed.intent || 'unknown';
    var slots = parsed && parsed.slots || {};
    if (!S || !state || !state.settings) return result(intent, '没查到本地课表数据，请先导入或添加课程。', 'schedule');
    if (intent === 'current_week') {
      var manual = parseInt(state.settings.currentWeek, 10);
      var week = manual > 0 ? Math.min(manual, state.settings.totalWeeks) : Math.max(1, Math.min(S.weekOf(state, now), state.settings.totalWeeks));
      return result(intent, '按' + (manual > 0 ? '你的手动周次设置' : '本地开学日期') + '计算，现在是' + state.settings.semesterName + '第 ' + week + ' 周。', 'schedule', '本地学期设置');
    }
    if (intent === 'day_courses') {
      var date = slots.day === 'tomorrow' ? S.addDays(now, 1) : now;
      var w = S.weekOf(state, date);
      if (w < 1 || w > state.settings.totalWeeks) return result(intent, fullDate(date) + '不在当前学期范围内，没查到课程。', 'schedule', '本地课表');
      var di = date.getDay() === 0 ? 6 : date.getDay() - 1;
      var list = S.layoutWeek(state, w)[di] || [];
      if (!list.length) return result(intent, fullDate(date) + '（' + dayName(date) + '）没查到课程。', 'schedule', '本地课表 · 第' + w + '周');
      var lines = list.map(function (item) { return courseLine(S, state, item); });
      return result(intent, fullDate(date) + '（' + dayName(date) + '）有 ' + lines.length + ' 次课：\n' + lines.join('\n'), 'schedule', '本地课表 · 第' + w + '周');
    }
    if (intent === 'next_course') {
      var next = S.nextCourse(state, S.currentWeek(state), now);
      if (!next) return result(intent, '未来 7 天没查到课程。', 'schedule', '本地课表');
      var t = S.sessionTime(state, next.session);
      var startAt = new Date(next.date.getFullYear(), next.date.getMonth(), next.date.getDate(), +t.start.slice(0, 2), +t.start.slice(3, 5));
      var mins = Math.max(0, Math.round((startAt - now) / 60000));
      var when = mins < 60 ? mins + ' 分钟后' : Math.floor(mins / 60) + ' 小时 ' + (mins % 60) + ' 分钟后';
      return result(intent, '下一节是' + next.course.name + '，' + fullDate(startAt) + '（' + dayName(startAt) + '）' + t.label + '，在' + missingPlace(next.course.room) + '，约 ' + when + '。', 'schedule', '本地课表与作息时间');
    }
    if (intent === 'cet_countdown') {
      var cet = (ctx.assistantSettings || settings()).cet;
      var examDate = S.parseISO(cet.date);
      var days = Math.round((examDate - S.startOfDay(now)) / 86400000);
      var prefix = days > 0 ? '还有 ' + days + ' 天。' : days === 0 ? '就是今天。' : '已经考过 ' + Math.abs(days) + ' 天。';
      return result(intent, '英语四级（CET-4）时间为 ' + cet.date + ' ' + cet.start + '–' + cet.end + '，' + prefix + '\n来源：' + cet.sourceName + (ctx.assistantSettings ? '；如你修改过，以你的设置为准。' : ''), 'days', cet.sourceURL);
    }
    if (intent === 'nearest_exam') {
      var today = S.startOfDay(now), exams = (state.exams || []).slice();
      var cetSettings = (ctx.assistantSettings || settings()).cet;
      var duplicate = exams.some(function (e) { return e.date === cetSettings.date && /四级|CET/i.test(e.name || ''); });
      if (!duplicate) exams.push({ name: '英语四级（CET-4）', date: cetSettings.date, time: cetSettings.start + '–' + cetSettings.end, room: '', source: cetSettings.sourceName });
      exams = exams.filter(function (e) { var d = S.parseISO(e.date); return d && d >= today; }).sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : String(a.time).localeCompare(String(b.time)); });
      if (!exams.length) return result(intent, '没查到还未举行的考试。', 'exams', '本地考试与四级设置');
      var exam = exams[0], ed = S.parseISO(exam.date), left = Math.round((ed - today) / 86400000);
      return result(intent, '最近一场是' + exam.name + '，' + exam.date + (exam.time ? ' ' + exam.time : '') + '，' + missingPlace(exam.room) + '，还有 ' + left + ' 天。', 'exams', exam.source || '本地考试与四级设置');
    }
    if (intent === 'time_conflicts') {
      var conflicts = [];
      (state.events || []).forEach(function (event) {
        S.eventConflicts(state, event).forEach(function (c) { conflicts.push({ event: event, course: c.course, time: c.time, weeks: c.weeks }); });
      });
      if (!conflicts.length) return result(intent, '没查到个人日程与课程的时间冲突。', 'plan', '本地课程与个人日程');
      var rows = conflicts.slice(0, 6).map(function (c) {
        return c.event.title + '（周' + '日一二三四五六'.charAt(c.event.day % 7) + ' ' + c.event.start + '–' + c.event.end + '）与' + c.course.name + '（' + c.time.label + '，第' + S.formatWeeks(c.weeks) + '周）冲突';
      });
      return result(intent, '查到 ' + conflicts.length + ' 处时间冲突：\n' + rows.join('\n') + (conflicts.length > 6 ? '\n其余请到日程页查看。' : ''), 'plan', '本地课程与个人日程');
    }
    return result('unknown', '没查到对应答案。可以问我：下一节课、今天或明天的课、第几周、四级倒数、最近考试、时间冲突。', '', '仅使用本地数据');
  }
  // ASSISTANT_CORE_END

  var dbPromise = null, runtimePromise = null, engine = null, loadedModel = '';
  var modelStates = {}, statusCallback = null;
  function notify(text) { if (statusCallback) statusCallback(text); }
  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!global.indexedDB) { reject(new Error('当前环境不支持 IndexedDB')); return; }
      var req = global.indexedDB.open('xju-ai-models', 1);
      req.onupgradeneeded = function () { req.result.createObjectStore('models', { keyPath: 'id' }); };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('模型存储打开失败')); };
    });
    return dbPromise;
  }
  function txDone(tx) {
    return new Promise(function (resolve, reject) {
      tx.oncomplete = function () { resolve(); };
      tx.onerror = tx.onabort = function () { reject(tx.error || new Error('模型存储操作失败')); };
    });
  }
  function refreshModels() {
    return openDB().then(function (db) {
      var tx = db.transaction('models', 'readonly'), req = tx.objectStore('models').openCursor(), states = {};
      req.onsuccess = function () {
        var cursor = req.result;
        if (!cursor) return;
        states[cursor.value.id] = { downloaded: true, size: cursor.value.blob.size, file: cursor.value.file };
        cursor.continue();
      };
      return txDone(tx).then(function () { modelStates = states; return states; });
    }).catch(function () { modelStates = {}; return modelStates; });
  }
  function getModelBlob(id) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var req = db.transaction('models', 'readonly').objectStore('models').get(id);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { reject(req.error); };
      });
    });
  }
  function sha256Hex(blob) {
    if (!global.crypto || !global.crypto.subtle) return Promise.reject(new Error('当前环境无法计算 SHA256，已拒绝保存模型'));
    return blob.arrayBuffer().then(function (buffer) {
      return global.crypto.subtle.digest('SHA-256', buffer);
    }).then(function (digest) {
      var data = new Uint8Array(digest), hex = '';
      for (var i = 0; i < data.length; i++) hex += (data[i] < 16 ? '0' : '') + data[i].toString(16);
      return hex;
    });
  }
  function downloadModel(id) {
    var model = modelById(id);
    if (modelStates[id] && modelStates[id].downloaded) return Promise.resolve(model);
    notify('正在下载 ' + model.name + ' · 0%');
    return fetch(model.url).then(function (response) {
      if (!response.ok) throw new Error('下载失败 HTTP ' + response.status);
      var total = +(response.headers.get('Content-Length') || model.sizeBytes);
      if (!response.body || !response.body.getReader) return response.blob();
      var reader = response.body.getReader(), chunks = [], loaded = 0;
      function read() {
        return reader.read().then(function (part) {
          if (part.done) return new Blob(chunks, { type: 'application/octet-stream' });
          chunks.push(part.value); loaded += part.value.byteLength;
          notify('正在下载 ' + model.name + ' · ' + Math.min(99, Math.floor(loaded * 100 / total)) + '%');
          return read();
        });
      }
      return read();
    }).then(function (blob) {
      if (blob.size !== model.sizeBytes) throw new Error('文件大小不符，未保存（期望 ' + model.sizeBytes + ' 字节）');
      return blob.slice(0, 4).text().then(function (magic) {
        if (magic !== 'GGUF') throw new Error('文件不是有效的 GGUF 模型');
        notify('正在校验 ' + model.name + ' 的完整 SHA256，校验前不会保存');
        return sha256Hex(blob).then(function (actual) {
          if (actual !== model.sha256) throw new Error('模型 SHA256 不匹配，已拒绝保存');
          return openDB().then(function (db) {
            var tx = db.transaction('models', 'readwrite');
            tx.objectStore('models').put({ id: id, blob: blob, file: model.file, sha256: actual, downloadedAt: Date.now() });
            return txDone(tx);
          });
        });
      });
    }).then(function () { return refreshModels(); }).then(function () {
      notify(model.name + ' 已下载，可在本地使用'); return model;
    }).catch(function (err) { notify('下载失败：' + err.message + '；规则回答仍可用'); throw err; });
  }
  function deleteModel(id) {
    return openDB().then(function (db) {
      var tx = db.transaction('models', 'readwrite'); tx.objectStore('models').delete(id); return txDone(tx);
    }).then(function () {
      if (loadedModel === id && engine) { engine.unloadModel(); engine = null; loadedModel = ''; }
      return refreshModels();
    }).then(function () { notify('模型已删除，规则回答不受影响'); });
  }
  function localText(id) {
    var node = typeof document !== 'undefined' && document.getElementById(id);
    return node ? node.textContent : '';
  }
  function readLocal(url, type) {
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      xhr.open('GET', url, true);
      if (type) xhr.responseType = type;
      xhr.onload = function () {
        if (xhr.status === 200 || xhr.status === 0) resolve(type === 'arraybuffer' ? xhr.response : xhr.responseText);
        else reject(new Error('本地资源读取失败 HTTP ' + xhr.status));
      };
      xhr.onerror = function () { reject(new Error('当前环境不允许读取本地运行时')); };
      xhr.send();
    });
  }
  function nativeResource(name) {
    try {
      var bridge = global.AndroidBridge;
      if (bridge && typeof bridge.readAppResource === 'function') return bridge.readAppResource(name) || null;
    } catch (e) { /* Web/PWA 无原生桥。 */ }
    return null;
  }
  function base64Bytes(text) {
    var binary = global.atob(String(text || '').replace(/\s/g, '')), bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  function runtimeSource() {
    var embedded = localText('wllama-runtime-source');
    if (embedded) return Promise.resolve(embedded);
    if (global.location && global.location.protocol === 'file:') {
      var nativeJS = nativeResource('wllama-js');
      if (nativeJS) return Promise.resolve(new TextDecoder('utf-8').decode(base64Bytes(nativeJS)));
      return readLocal('vendor/wllama/index.min.js');
    }
    return fetch('vendor/wllama/index.min.js').then(function (r) { if (!r.ok) throw new Error('本地运行时读取失败'); return r.text(); });
  }
  function wasmURL() {
    var embedded = localText('wllama-wasm-base64');
    if (!embedded && global.location && global.location.protocol === 'file:') {
      var nativeWASM = nativeResource('wllama-wasm');
      if (nativeWASM) return Promise.resolve(URL.createObjectURL(new Blob([base64Bytes(nativeWASM)], { type: 'application/wasm' })));
      return readLocal('vendor/wllama/wllama.wasm', 'arraybuffer').then(function (bytes) {
        return URL.createObjectURL(new Blob([bytes], { type: 'application/wasm' }));
      });
    }
    if (!embedded) return Promise.resolve('vendor/wllama/wllama.wasm');
    return Promise.resolve(URL.createObjectURL(new Blob([base64Bytes(embedded)], { type: 'application/wasm' })));
  }
  function loadRuntime() {
    if (runtimePromise) return runtimePromise;
    notify('正在准备本地运行时');
    runtimePromise = Promise.all([runtimeSource(), wasmURL()]).then(function (parts) {
      var moduleURL = URL.createObjectURL(new Blob([parts[0]], { type: 'text/javascript' }));
      var dynamicImport = new Function('url', 'return import(url)');
      return dynamicImport(moduleURL).then(function (mod) {
        var Wllama = mod.Wllama || mod.default;
        if (!Wllama) throw new Error('wllama 导出不可用');
        var instance = new Wllama({ default: parts[1] }, { suppressNativeLog: true });
        instance.setCompat(null); // 禁止自动回退 CDN compat 构建
        return { instance: instance, moduleURL: moduleURL, wasmURL: parts[1] };
      });
    }).catch(function (err) { runtimePromise = null; throw err; });
    return runtimePromise;
  }
  function loadSelectedModel() {
    var cfg = settings(), id = cfg.selectedModel;
    if (!modelStates[id] || !modelStates[id].downloaded) return Promise.reject(new Error('请先在模型管理中下载所选模型'));
    if (engine && loadedModel === id) return Promise.resolve(engine);
    notify('正在加载模型到本机内存');
    return Promise.all([loadRuntime(), getModelBlob(id)]).then(function (parts) {
      var runtime = parts[0], record = parts[1];
      if (!record) throw new Error('模型文件不存在');
      if (engine && engine.unloadModel) engine.unloadModel();
      engine = runtime.instance; loadedModel = '';
      var threads = global.crossOriginIsolated ? 4 : 1;
      return engine.loadModel([record.blob], {
        n_ctx: 1024, n_batch: 256, n_ubatch: 256, n_threads: threads, n_gpu_layers: 0,
        // wllama 4 内部固定 use_mlock=false，并按异步文件能力决定 use_mmap。
        cache_type_k: 'f16', cache_type_v: 'f16'
      }).then(function () { loadedModel = id; notify('本地模型已加载 · ' + threads + ' 线程'); return engine; });
    }).catch(function (err) { loadedModel = ''; notify('模型加载失败：' + err.message + '；已保留规则回答'); throw err; });
  }
  function inferIntent(text, history) {
    return loadSelectedModel().then(function (llm) {
      var question = String(text).replace(/[<>\r\n]/g, ' ');
      var context = (history || []).slice(-4).map(function (m) {
        return '先前问：' + String(m.question || '').slice(0, 120) + '；先前意图：' + String(m.intent || 'unknown');
      }).join('\n');
      var instruction = '只输出 JSON：intent 从 next_course/cet_countdown/day_courses/current_week/nearest_exam/time_conflicts/unknown 中选；slots.day 从 today/tomorrow/unknown 中选。next_course 仅指紧接着的一节；问今天或明天的全部课程、哪些课、课程安排时用 day_courses。历史只用于理解指代，不要沿用旧事实。不要计算日期，不要回答事实。';
      var prompt = settings().selectedModel === 'gemma3-270m'
        ? '<start_of_turn>user\n' + instruction + '\n' + context + '\n用户问题：' + question + '<end_of_turn>\n<start_of_turn>model\n'
        : '<|im_start|>system\n' + instruction + '<|im_end|>\n<|im_start|>user\n' + context + '\n' + question + '<|im_end|>\n<|im_start|>assistant\n';
      return llm.createCompletion({ prompt: prompt, max_tokens: 96, temp: 0, temperature: 0, grammar: GBNF, stream: false });
    }).then(function (response) {
      var raw = response && response.choices && response.choices[0] && response.choices[0].text || '';
      var parsed = JSON.parse(raw);
      if (INTENTS.indexOf(parsed.intent) < 0) throw new Error('模型返回了未知意图');
      return { intent: parsed.intent, slots: { day: ['today', 'tomorrow', 'unknown'].indexOf(parsed.slots && parsed.slots.day) >= 0 ? parsed.slots.day : 'unknown' } };
    });
  }
  function ask(text, ctx) {
    var parsed = classify(text);
    if (parsed.intent !== 'unknown') return Promise.resolve(answerIntent(parsed, ctx));
    var cfg = settings();
    if (!cfg.modelEnabled || !modelStates[cfg.selectedModel] || !modelStates[cfg.selectedModel].downloaded) return Promise.resolve(answerIntent(parsed, ctx));
    return inferIntent(text).then(function (modelParsed) {
      var answer = answerIntent(modelParsed, ctx);
      answer.mode = modelParsed.intent === 'unknown' ? '规则回答' : '本地模型识别 + 规则计算';
      return answer;
    }).catch(function () { return answerIntent({ intent: 'unknown', slots: {} }, ctx); });
  }
  /* 可见流式文本被动态 GBNF 限定为“规则答案本身/固定礼貌前缀+规则答案”。
   * 因此模型实际逐 token 输出，但语法层面不能添加数字、课程或地点；任何异常整段回退 base。
   */
  async function askStream(text, ctx, options) {
    options = options || {};
    var parsed = classify(text);
    var cfg = settings();
    if (parsed.intent !== 'unknown' || !cfg.modelEnabled || !modelStates[cfg.selectedModel] || !modelStates[cfg.selectedModel].downloaded) {
      var direct = answerIntent(parsed, ctx); direct.cards = cardsForResult(direct); return direct;
    }
    var base;
    try {
      var modelParsed = await inferIntent(text, options.history || []);
      base = answerIntent(modelParsed, ctx);
      if (base.intent === 'unknown') { base.cards = []; return base; }
      var llm = await loadSelectedModel();
      var candidates = [base.text, '根据本机数据，' + base.text, '为你查到：' + base.text];
      var grammar = 'root ::= ' + candidates.map(function (s) { return JSON.stringify(s); }).join(' | ');
      var prompt = settings().selectedModel === 'gemma3-270m'
        ? '<start_of_turn>user\n从给定候选句中自然选择一句，原样输出，不得添加任何事实：\n' + JSON.stringify(candidates) + '<end_of_turn>\n<start_of_turn>model\n'
        : '<|im_start|>system\n从给定候选句中自然选择一句，原样输出，不得添加任何事实。<|im_end|>\n<|im_start|>user\n' + JSON.stringify(candidates) + '<|im_end|>\n<|im_start|>assistant\n';
      if (options.onPhase) options.onPhase('streaming');
      var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var stream = await llm.createCompletion({ prompt: prompt, stream: true, max_tokens: Math.min(512, Math.max(96, base.text.length * 3)), temp: 0, temperature: 0, grammar: grammar, abortSignal: options.signal || (controller && controller.signal) });
      var draft = '', finish = '';
      for await (var chunk of stream) {
        (chunk.choices || []).forEach(function (choice) { draft += choice.text || ''; if (choice.finish_reason) finish = choice.finish_reason; });
        if (options.onDelta) options.onDelta(draft);
      }
      if (finish !== 'stop' || candidates.indexOf(draft) < 0) throw new Error('流式表达校验失败');
      var polished = copy(base); polished.text = draft; polished.mode = '本地模型流式表达 + 规则计算'; polished.cards = cardsForResult(base);
      if (options.onPhase) options.onPhase('done');
      return polished;
    } catch (e) {
      var fallback = base || answerIntent({ intent: 'unknown', slots: {} }, ctx);
      fallback.mode = '规则回答'; fallback.cards = cardsForResult(fallback);
      if (options.onFallback) options.onFallback(fallback.text);
      if (options.onPhase) options.onPhase('fallback');
      return fallback;
    }
  }

  XJU.Assistant = {
    MODELS: MODELS, DEFAULT_CET: DEFAULT_CET, CET_SOURCE: CET_SOURCE, GBNF: GBNF,
    settings: settings, updateSettings: updateSettings, saveCET: saveCET, classify: classify, answer: answerIntent, ask: ask,
    CHAT_KEY: CHAT_KEY, loadChat: loadChat, saveChat: saveChat, appendChat: appendChat, clearChat: clearChat,
    askStream: askStream, cardsForResult: cardsForResult,
    modelById: modelById, modelStates: function () { return modelStates; },
    refreshModels: refreshModels, downloadModel: downloadModel, deleteModel: deleteModel,
    loadRuntime: loadRuntime, loadSelectedModel: loadSelectedModel, inferIntent: inferIntent,
    setStatusCallback: function (fn) { statusCallback = fn; },
    selectedModelName: function () { return modelById(settings().selectedModel).name; }
  };
})(window);
