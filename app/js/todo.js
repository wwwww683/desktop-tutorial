/* 新大课表 · 按日期待办与本地 ICS 导出
 * Todo 独立存储，不混入按周重复的 events；课程时间与冲突仍复用 XJU.Store。
 */
(function (global) {
  'use strict';
  var XJU = global.XJU = global.XJU || {};
  var KEY = 'xju_todos_v1', lastError = '';

  // TODO_CORE_START
  function copy(value) { return JSON.parse(JSON.stringify(value)); }
  function validDate(value) {
    var m = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return false;
    var d = new Date(+m[1], +m[2] - 1, +m[3]);
    return d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3];
  }
  function validTime(value) { return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || '')); }
  function uid() { return 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function normalize(raw) {
    if (!raw || !String(raw.title || '').trim() || !validDate(raw.date)) return null;
    var start = validTime(raw.start) ? raw.start : '';
    var end = validTime(raw.end) ? raw.end : '';
    if (start && end && end <= start) return null;
    if (!start && end) return null;
    var created = +raw.createdAt || Date.now();
    return {
      id: raw.id ? String(raw.id) : uid(),
      title: String(raw.title).trim().slice(0, 80),
      date: String(raw.date),
      start: start,
      end: end,
      note: String(raw.note || '').trim().slice(0, 300),
      done: raw.done === true,
      createdAt: created,
      updatedAt: +raw.updatedAt || created
    };
  }
  function load(storage) {
    lastError = '';
    try {
      var raw = (storage || global.localStorage).getItem(KEY);
      var list = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(list)) return [];
      return list.map(normalize).filter(Boolean).sort(function (a, b) {
        return a.date < b.date ? -1 : a.date > b.date ? 1 : (a.start || '99:99').localeCompare(b.start || '99:99') || a.createdAt - b.createdAt;
      });
    } catch (e) { lastError = '待办读取失败，已使用空列表'; return []; }
  }
  function save(list, storage) {
    try {
      (storage || global.localStorage).setItem(KEY, JSON.stringify(list.map(normalize).filter(Boolean)));
      lastError = '';
      return { ok: true };
    } catch (e) { lastError = '待办保存失败：本机存储不可用'; return { ok: false, error: lastError }; }
  }
  function upsert(input, storage) {
    var item = normalize(input);
    if (!item) return { ok: false, error: '请填写标题、有效日期；结束时间需晚于开始时间' };
    var list = load(storage), found = false;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === item.id) { item.createdAt = list[i].createdAt; item.updatedAt = Date.now(); list[i] = item; found = true; break; }
    }
    if (!found) list.push(item);
    var result = save(list, storage);
    if (!result.ok) return result;
    return { ok: true, item: item };
  }
  function toggle(id, storage) {
    var list = load(storage), found = null;
    list.forEach(function (item) { if (item.id === id) { item.done = !item.done; item.updatedAt = Date.now(); found = item; } });
    if (!found) return { ok: false, error: '没查到这条待办' };
    var result = save(list, storage);
    return result.ok ? { ok: true, item: found } : result;
  }
  function remove(id, storage) {
    var list = load(storage).filter(function (item) { return item.id !== id; });
    return save(list, storage);
  }
  function listOn(date, storage) {
    return load(storage).filter(function (item) { return item.date === date; });
  }
  function conflicts(todo, state, S) {
    if (!todo || !todo.start || !todo.end || !state || !S) return [];
    var date = S.parseISO(todo.date);
    if (!date) return [];
    var week = S.weekOf(state, date);
    if (week < 1 || week > state.settings.totalWeeks) return [];
    var event = { id: todo.id, title: todo.title, day: date.getDay() === 0 ? 7 : date.getDay(), start: todo.start, end: todo.end, weeks: [week] };
    return S.eventConflicts(state, event);
  }

  function icsEscape(value) {
    return String(value == null ? '' : value).replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,');
  }
  function icsDate(date, time) {
    function pad(n) { return n < 10 ? '0' + n : String(n); }
    return date.getFullYear() + pad(date.getMonth() + 1) + pad(date.getDate()) + 'T' + String(time || '08:00').replace(':', '') + '00';
  }
  function icsStamp(now) {
    var d = now || new Date();
    return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  }
  function vevent(fields) {
    var out = ['BEGIN:VEVENT'];
    Object.keys(fields).forEach(function (key) { out.push(key + ':' + icsEscape(fields[key])); });
    out.push('END:VEVENT');
    return out;
  }
  function buildICS(state, now) {
    var S = XJU.Store;
    if (!S || !state || !state.settings) throw new Error('缺少课表数据');
    var lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'PRODID:-//XJU Schedule//Local Calendar 1.0//ZH-CN', 'X-WR-CALNAME:新大课表'];
    (state.courses || []).forEach(function (course) {
      (course.sessions || []).forEach(function (session, sessionIndex) {
        var time = S.sessionTime(state, session);
        (session.weeks || []).forEach(function (week) {
          if (week < 1 || week > state.settings.totalWeeks) return;
          var date = S.weekDates(state, week)[session.day - 1];
          if (!date) return;
          var description = ['第 ' + week + ' 周', course.teacher ? '教师：' + course.teacher : '', course.textbook ? '教材：' + course.textbook : '', course.note ? '备注：' + course.note : ''].filter(Boolean).join('\n');
          vevent({
            UID: course.id + '-' + sessionIndex + '-' + week + '@xju-schedule.local',
            DTSTAMP: icsStamp(now), DTSTART: icsDate(date, time.start), DTEND: icsDate(date, time.end),
            SUMMARY: course.name, LOCATION: session.room || course.room || '', DESCRIPTION: description
          }).forEach(function (line) { lines.push(line); });
        });
      });
    });
    (state.exams || []).forEach(function (exam) {
      var date = S.parseISO(exam.date);
      if (!date) return;
      vevent({
        UID: exam.id + '@xju-exam.local', DTSTAMP: icsStamp(now),
        DTSTART: icsDate(date, exam.start || '09:00'), DTEND: icsDate(date, exam.end || '11:00'),
        SUMMARY: '考试：' + exam.name, LOCATION: exam.room || '',
        DESCRIPTION: [exam.type || '考试', exam.seat ? '座位：' + exam.seat : '', exam.note || ''].filter(Boolean).join('\n')
      }).forEach(function (line) { lines.push(line); });
    });
    lines.push('END:VCALENDAR');
    return lines.join('\r\n') + '\r\n';
  }
  // TODO_CORE_END

  XJU.Todo = {
    KEY: KEY, load: load, save: save, create: upsert, update: upsert, remove: remove,
    toggle: toggle, listOn: listOn, conflicts: conflicts,
    clear: function (storage) { return save([], storage); },
    getLastError: function () { return lastError; },
    normalize: normalize
  };
  XJU.ICS = { build: buildICS, escape: icsEscape };
})(window);
