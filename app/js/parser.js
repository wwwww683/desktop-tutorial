/* ==========================================================================
   新大课表 · XJU Schedule
   parser.js — 教务系统页面 / JSON / 纯文本 导入解析
   目标：不依赖具体接口，用「通用青果表格 + 启发式文本」把页面读懂。
   ========================================================================== */
(function (global) {
  'use strict';

  var XJU = global.XJU || (global.XJU = {});
  var S = XJU.Store;

  var DAY_MAP = {
    '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 7, '天': 7,
    '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7,
    '星期一': 1, '星期二': 2, '星期三': 3, '星期四': 4, '星期五': 5, '星期六': 6, '星期日': 7, '星期天': 7
  };

  var CN_NUM = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10, '十一': 11, '十二': 12 };

  function clean(s) {
    return String(s == null ? '' : s)
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .trim();
  }

  function stripTags(html) {
    return String(html || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function uniq(arr) {
    var seen = {};
    return arr.filter(function (x) {
      var k = String(x);
      if (seen[k]) return false;
      seen[k] = 1;
      return true;
    });
  }

  /* ------------------------------------------------------------- 文本分块 */

  function nodeLines(node, out) {
    if (!node || !node.childNodes) return;
    for (var i = 0; i < node.childNodes.length; i++) {
      var n = node.childNodes[i];
      if (n.nodeType === 3) {
        out.push(n.nodeValue);
      } else if (n.nodeType === 1) {
        var tag = n.nodeName.toUpperCase();
        if (tag === 'BR') { out.push('\n'); continue; }
        if (tag === 'SCRIPT' || tag === 'STYLE') continue;
        var block = /^(DIV|P|LI|TR|H[1-6]|SECTION|ARTICLE|TD|TH)$/.test(tag);
        if (block) out.push('\n');
        nodeLines(n, out);
        if (block) out.push('\n');
      }
    }
  }

  function cellLines(cell) {
    var out = [];
    nodeLines(cell, out);
    return out.join('')
      .split('\n')
      .map(clean)
      .filter(function (x) { return x && !/^[-—–_=]{3,}$/.test(x); });
  }

  function cellText(cell) {
    return cellLines(cell).join(' ');
  }

  /* ----------------------------------------------------------- 表格网格化 */

  function buildGrid(table) {
    var rows = Array.prototype.slice.call(table.rows || table.querySelectorAll('tr'));
    var grid = [];
    rows.forEach(function (tr) {
      grid.push([]);
    });
    rows.forEach(function (tr, r) {
      var cells = Array.prototype.slice.call(tr.cells || tr.querySelectorAll('th,td'));
      var c = 0;
      cells.forEach(function (cell) {
        while (grid[r][c] !== undefined) c++;
        var rs = Math.max(1, parseInt(cell.getAttribute('rowspan'), 10) || 1);
        var cs = Math.max(1, parseInt(cell.getAttribute('colspan'), 10) || 1);
        for (var rr = r; rr < r + rs && rr < grid.length; rr++) {
          for (var cc = c; cc < c + cs; cc++) {
            if (grid[rr][cc] === undefined) grid[rr][cc] = cell;
          }
        }
        c += cs;
      });
    });
    return { rows: rows, grid: grid };
  }

  function rowTexts(gridRow) {
    return gridRow.map(function (cell) { return cell ? cellText(cell) : ''; });
  }

  function parseDay(text) {
    var t = clean(text).replace(/\s/g, '');
    if (!t) return 0;
    var m = t.match(/^(?:星期|周)([一二三四五六日天1-7])/);
    if (m) return DAY_MAP[m[1]] || 0;
    if (DAY_MAP[t]) return DAY_MAP[t];
    return 0;
  }

  function parsePeriodRange(text) {
    var t = clean(text);
    if (!t) return null;
    var m = t.match(/(\d{1,2})\s*[-~—–至到]\s*(\d{1,2})\s*节/);
    if (m) return { start: +m[1], end: +m[2] };
    m = t.match(/第?\s*(\d{1,2})\s*节/);
    if (m) return { start: +m[1], end: +m[1] };
    m = t.match(/第([一二三四五六七八九十]{1,3})节/);
    if (m && CN_NUM[m[1]]) return { start: CN_NUM[m[1]], end: CN_NUM[m[1]] };
    // 青果 V17 的「节次」列可能只写 一/二/三/四/五，代表上午/下午/晚上里的大节
    m = t.match(/^([一二三四五六七八九十]{1,3})$/);
    if (m && CN_NUM[m[1]]) return { start: CN_NUM[m[1]], end: CN_NUM[m[1]] };
    m = t.match(/^(\d{1,2})\s*[-~—–至到]\s*(\d{1,2})$/);
    if (m) return { start: +m[1], end: +m[2] };
    m = t.match(/^(\d{1,2})$/);
    if (m) return { start: +m[1], end: +m[1] };
    return null;
  }

  function looksLikePeriodCell(text) {
    var t = clean(text).replace(/\s/g, '');
    if (!t || /^(上午|下午|晚上|中午|早|晚)$/.test(t)) return false;
    if (/^[一二三四五六七八九十]{1,3}$/.test(t)) return true;
    if (/^\d{1,2}$/.test(t)) return true;
    if (/^第?[一二三四五六七八九十\d]{1,3}节$/.test(t)) return true;
    if (/^\d{1,2}[-~—–至到]\d{1,2}节?$/.test(t)) return true;
    return false;
  }

  function extractWeeks(text, totalWeeks) {
    var t = clean(text);
    var chunks = [];
    var re = /([0-9０-９]{1,2}(?:\s*[-~—–至到]\s*[0-9０-９]{1,2})?(?:\s*[,，、]\s*[0-9０-９]{1,2}(?:\s*[-~—–至到]\s*[0-9０-９]{1,2})?)*)\s*周\s*[（(]?\s*([单双])?\s*[）)]?/g;
    var m;
    while ((m = re.exec(t))) {
      var base = m[1].replace(/[０-９]/g, function (d) {
        return String.fromCharCode(d.charCodeAt(0) - 0xFEE0);
      });
      if (m[2]) base += m[2];
      chunks.push(base);
    }
    // 青果 V17 二维表：周次不带「周」字，形如 6-17[1-2]、6-7, 9-17[3-4]
    var compactRe = /([0-9０-９]{1,2}(?:\s*[-~—–至到]\s*[0-9０-９]{1,2})?(?:\s*[,，、]\s*[0-9０-９]{1,2}(?:\s*[-~—–至到]\s*[0-9０-９]{1,2})?)*)\s*(?:周)?\s*[（(]?\s*([单双])?\s*周?\s*[）)]?\[[^\]]*\]/g;
    while ((m = compactRe.exec(t))) {
      var cbase = m[1].replace(/[０-９]/g, function (d) {
        return String.fromCharCode(d.charCodeAt(0) - 0xFEE0);
      });
      if (m[2]) cbase += m[2];
      chunks.push(cbase);
    }
    if (!chunks.length) return [];
    var weeks = [];
    chunks.forEach(function (c) {
      weeks = weeks.concat(S.parseWeeks(c, totalWeeks || 30));
    });
    return uniq(weeks.sort(function (a, b) { return a - b; }));
  }

  function looksLikeRoom(line) {
    if (!line || line.length > 26) return false;
    return /(楼|室|馆|场|中心|校区|教室|机房|实验室|阶[梯教]|A\d|B\d|C\d|D\d|E\d|F\d|\d{3,4})/.test(line) &&
      !/(周|节|星期|教师|老师|学分|考试)/.test(line);
  }

  function looksLikeWeeks(line) {
    return /\d\s*[-~—–至到]?\s*\d*\s*周/.test(line) ||
      /周\s*[（(]?\s*[单双]/.test(line) ||
      /^\s*\d[\d,，、\s\-–—~至到]*(?:周)?\s*[（(]?\s*[单双]?\s*周?\s*[）)]?\s*\[\s*[^\]]+\]\s*$/.test(line);
  }

  /* 青果 V17 一个格子里常见多门课：
     课程名 / 教师 / 周次[节次] / 地点，重复若干次。
     以「周次[节次]」行为锚点，前后各取 2/1 行切成独立 block。 */
  function compactLineMatch(line) {
    return String(line || '').match(
      /([0-9０-９]{1,2}(?:\s*[-~—–至到]\s*[0-9０-９]{1,2})?(?:\s*[,，、]\s*[0-9０-９]{1,2}(?:\s*[-~—–至到]\s*[0-9０-９]{1,2})?)*)\s*(?:周)?\s*[（(]?\s*([单双])?\s*周?\s*[）)]?\[\s*([0-9０-９]+(?:\s*[-~—–至到]\s*[0-9０-９]+)?)\s*节?\s*\]/
    );
  }

  function splitV17Blocks(lines) {
    var blocks = [];
    var i = 0;
    while (i < lines.length) {
      if (compactLineMatch(lines[i])) {
        var start = Math.max(0, i - 2);
        var end = Math.min(lines.length - 1, i + 1);
        blocks.push(lines.slice(start, end + 1));
        i = end + 1;
      } else {
        i++;
      }
    }
    return blocks;
  }

  /* 解析一个课表格子里的若干门课 */
  function parseCourseCell(cell, day, period, totalWeeks) {
    var lines = cellLines(cell);
    if (!lines.length) return [];
    // 优先按 V17 的「周次[节次]」锚点切分多门课；否则按分隔线切
    var blocks = splitV17Blocks(lines);
    if (!blocks.length) {
      var current = [];
      var rawLines = cellLinesRaw(cell);
      rawLines.forEach(function (ln) {
        if (/^[-—–_=]{4,}$/.test(ln)) {
          if (current.length) blocks.push(current);
          current = [];
        } else if (ln) {
          current.push(ln);
        }
      });
      if (current.length) blocks.push(current);
    }
    if (!blocks.length) blocks = [lines];

    var courses = [];
    blocks.forEach(function (block) {
      var joined = block.join(' ');
      // 青果 V17：课程名\n教师\n周次[节次]\n地点，例如 6-17[1-2]
      var compact = compactLineMatch(joined);
      var compactWeeks = compact ? S.parseWeeks(compact[1] + (compact[2] || ''), totalWeeks || 18) : [];
      var compactPeriod = compact ? parsePeriodRange(compact[3]) : null;
      var weeks = compactWeeks.length ? compactWeeks : extractWeeks(joined, totalWeeks);
      if (!weeks.length) weeks = S.rangeWeeks(1, totalWeeks || 18);
      var name = '';
      var teacher = '';
      var room = '';
      var rest = [];
      block.forEach(function (ln, idx) {
        if (looksLikeWeeks(ln) && !name) {
          // 形如「高等数学 1-16周」：先剥离周次，剩下的可能是课名
          var stripped = ln.replace(/\s*[0-9,，、~\-—–至到]+\s*周.*$/, '').trim();
          if (stripped && !name) name = stripped;
          return;
        }
        if (!name) {
          name = ln
            .replace(/[（(]\s*[0-9,，、~\-—–至到]+\s*周[^）)]*[）)]/g, '')
            .replace(/\s*[0-9,，、~\-—–至到]+\s*周.*$/, '')
            .trim();
          if (!name) return;
          var afterName = ln.slice(name.length).trim();
          if (afterName) rest.push(afterName);
          return;
        }
        rest.push(ln);
      });
      rest.forEach(function (ln) {
        var t = ln.replace(/^(教师|老师|授课教师|任课教师)\s*[:：]?\s*/, '');
        if (/^(教师|老师|授课教师|任课教师)\s*[:：]/.test(ln)) {
          if (!teacher) teacher = t;
          return;
        }
        if (!room && looksLikeRoom(t)) { room = t; return; }
        if (!teacher && /^[\u4e00-\u9fa5·\s]{2,12}$/.test(t)) { teacher = t; return; }
        if (!room && t.length <= 22 && !looksLikeWeeks(t)) room = t;
      });
      if (!name || name.length < 2) return;
      if (/(考试|考查|成绩|备注)/.test(name) && name.length < 6) return;
      courses.push({
        name: name,
        teacher: teacher,
        room: room,
        sessions: [{
          day: day,
          start: compactPeriod ? compactPeriod.start : period.start,
          end: compactPeriod ? compactPeriod.end : period.end,
          weeks: weeks,
          room: room
        }]
      });
    });
    return courses;
  }

  function cellLinesRaw(cell) {
    var out = [];
    nodeLines(cell, out);
    return out.join('')
      .split('\n')
      .map(function (s) { return s.replace(/\u00a0/g, ' ').trim(); });
  }

  /* ----------------------------------------------------------- 课程表解析 */

  function parseTimetableTable(table, opts) {
    var built = buildGrid(table);
    var grid = built.grid;
    if (!grid.length) return null;

    var totalWeeks = opts.totalWeeks || 20;
    var headerRow = -1;
    var dayCols = {};
    var periodCol = 0;

    for (var r = 0; r < Math.min(grid.length, 6); r++) {
      var texts = rowTexts(grid[r]);
      var daysFound = 0;
      texts.forEach(function (t, c) {
        var d = parseDay(t);
        if (d) { dayCols[c] = d; daysFound++; }
      });
      if (daysFound >= 4) { headerRow = r; break; }
    }

    if (headerRow < 0) {
      // 转置表：第一列是星期
      var colDays = 0;
      grid.forEach(function (row) {
        if (row[0] && parseDay(cellText(row[0]))) colDays++;
      });
      if (colDays >= 4) return parseTransposedTable(grid, opts);
      return null;
    }

    // 节次列：青果 V17 左侧常有「上午/下午/晚上」+「一/二/三/四/五」两列，
    // 不能只看表头。按数据行统计哪一列最像节次，取计数最高的列。
    var firstDayCol = 99;
    Object.keys(dayCols).forEach(function (c) { firstDayCol = Math.min(firstDayCol, +c); });
    var periodCounts = {};
    for (var pr = headerRow + 1; pr < grid.length; pr++) {
      for (var pc = 0; pc < firstDayCol; pc++) {
        if (grid[pr] && grid[pr][pc] && looksLikePeriodCell(cellText(grid[pr][pc]))) {
          periodCounts[pc] = (periodCounts[pc] || 0) + 1;
        }
      }
    }
    var bestCol = -1;
    var bestCount = 0;
    Object.keys(periodCounts).forEach(function (c) {
      if (periodCounts[c] > bestCount) { bestCount = periodCounts[c]; bestCol = +c; }
    });
    if (bestCol >= 0) {
      periodCol = bestCol;
    } else {
      var headerTexts = rowTexts(grid[headerRow]);
      headerTexts.forEach(function (t, c) {
        if (/节次|时间/.test(t) && !dayCols[c]) periodCol = c;
      });
    }

    var courses = [];
    var seenCells = [];
    for (var ri = headerRow + 1; ri < grid.length; ri++) {
      var row = grid[ri];
      if (!row || !row.length) continue;
      var periodCell = row[periodCol];
      var periodText = periodCell ? clean(cellText(periodCell)) : '';
      var period = parsePeriodRange(periodText);
      // 一/二/三/四/五 是「大节」，通常各含 2 个小节
      if (period && /^[一二三四五]$/.test(periodText)) {
        var big = CN_NUM[periodText];
        period = { start: (big - 1) * 2 + 1, end: big * 2 };
      }
      if (!period) {
        continue;
      }
      if (period.end > 16) continue;
      Object.keys(dayCols).forEach(function (cs) {
        var cell = row[cs];
        if (!cell) return;
        if (seenCells.indexOf(cell) >= 0) return;
        seenCells.push(cell);
        var span = Math.min(16, period.start + (cell.rowSpan || 1) - 1);
        var use = { start: period.start, end: Math.max(period.end, span) };
        var list = parseCourseCell(cell, dayCols[cs], use, totalWeeks);
        list.forEach(function (c) { courses.push(c); });
      });
    }
    if (!courses.length) return null;
    return { courses: courses, exams: [] };
  }

  function parseTransposedTable(grid, opts) {
    var totalWeeks = opts.totalWeeks || 20;
    var courses = [];
    var dayRows = [];
    grid.forEach(function (row) {
      var d = row[0] ? parseDay(cellText(row[0])) : 0;
      if (d) dayRows.push({ row: row, day: d });
    });
    if (dayRows.length < 3) return null;
    var header = rowTexts(grid[0]);
    for (var ri = 0; ri < dayRows.length; ri++) {
      var item = dayRows[ri];
      for (var c = 1; c < item.row.length; c++) {
        var period = parsePeriodRange(header[c] || '');
        if (!period) continue;
        var cell = item.row[c];
        if (!cell) continue;
        parseCourseCell(cell, item.day, period, totalWeeks).forEach(function (x) { courses.push(x); });
      }
    }
    if (!courses.length) return null;
    return { courses: courses, exams: [] };
  }

  /* 列表式课程表：课程名称 / 教师 / 上课时间 / 上课地点 */
  function parseCourseListTable(table, opts) {
    var built = buildGrid(table);
    var grid = built.grid;
    if (grid.length < 2) return null;
    var totalWeeks = opts.totalWeeks || 20;
    var header = rowTexts(grid[0]).map(function (t) { return clean(t); });
    var col = {};
    header.forEach(function (t, i) {
      if (/课程(名称)?|科目/.test(t)) col.name = i;
      else if (/教师|老师|任课/.test(t)) col.teacher = i;
      else if (/时间|节次|安排/.test(t)) col.time = i;
      else if (/地点|教室|场地/.test(t)) col.room = i;
    });
    if (col.name === undefined || col.time === undefined) return null;

    var courses = [];
    for (var r = 1; r < grid.length; r++) {
      var row = grid[r];
      if (!row) continue;
      var name = row[col.name] ? cellText(row[col.name]) : '';
      var timeText = row[col.time] ? cellText(row[col.time]) : '';
      if (!name || !timeText) continue;
      var teacher = col.teacher !== undefined && row[col.teacher] ? cellText(row[col.teacher]) : '';
      var room = col.room !== undefined && row[col.room] ? cellText(row[col.room]) : '';
      // 时间可能有多段：周一第1-2节{1-16周}；周三第3-4节{1-16周}
      var parts = timeText.split(/[;；\n]+/).map(clean).filter(Boolean);
      if (!parts.length) parts = [timeText];
      parts.forEach(function (part) {
        // 旧版列表格式：[1-16周]星期一[5-6节]/XB309
        var weeks = extractWeeks(part, totalWeeks);
        var cleaned = part
          .replace(/[\[【(（][^\]】)）]*周[^\]】)）]*[\]】)）]/g, ' ')
          .replace(/\d[\d,，、\s\-–—~至到]*周\s*[（(]?[单双]?[）)]?/g, ' ')
          .trim();
        var day = parseDay(cleaned);
        var period = parsePeriodRange(cleaned);
        if (!day || !period) return;
        if (!weeks.length) weeks = S.rangeWeeks(1, totalWeeks);
        var partRoom = cleaned.match(/[\/／]\s*([^\/／\s]{1,24})\s*$/);
        courses.push({
          name: name,
          teacher: teacher,
          room: room || (partRoom ? partRoom[1] : ''),
          sessions: [{ day: day, start: period.start, end: period.end, weeks: weeks, room: room || (partRoom ? partRoom[1] : '') }]
        });
      });
    }
    if (!courses.length) return null;
    return { courses: courses, exams: [] };
  }

  /* ------------------------------------------------------------- 考试解析 */

  function parseExamDate(text, fallbackYear) {
    var t = clean(text);
    var m = t.match(/(\d{4})\s*[-\/年.]\s*(\d{1,2})\s*[-\/月.]\s*(\d{1,2})\s*日?/);
    if (m) return m[1] + '-' + pad2(m[2]) + '-' + pad2(m[3]);
    m = t.match(/(\d{1,2})\s*[-\/月.]\s*(\d{1,2})\s*日?/);
    if (m) {
      var now = new Date();
      var year = fallbackYear || now.getFullYear();
      var month = +m[1];
      if (!fallbackYear && now.getMonth() + 1 >= 9 && month <= 6) year += 1;
      return year + '-' + pad2(month) + '-' + pad2(m[2]);
    }
    return '';
  }

  function pad2(n) {
    n = parseInt(n, 10);
    return (n < 10 ? '0' : '') + n;
  }

  function parseTimeRange(text) {
    var t = clean(text);
    var m = t.match(/(\d{1,2})\s*[:：]\s*(\d{2})\s*[-~—–至到]\s*(\d{1,2})\s*[:：]\s*(\d{2})/);
    if (m) return { start: pad2(m[1]) + ':' + m[2], end: pad2(m[3]) + ':' + m[4] };
    m = t.match(/(\d{1,2})\s*[:：]\s*(\d{2})/);
    if (m) {
      var start = pad2(m[1]) + ':' + m[2];
      return { start: start, end: S.addMinutes(start, 120) };
    }
    return null;
  }

  function parseExamTable(table, opts) {
    var built = buildGrid(table);
    var grid = built.grid;
    if (grid.length < 2) return null;
    var fallbackYear = opts.examYear || new Date().getFullYear();
    var headerRow = -1;
    var col = {};
    for (var r = 0; r < Math.min(grid.length, 4); r++) {
      var texts = rowTexts(grid[r]);
      var found = 0;
      var map = {};
      texts.forEach(function (t, i) {
        if (/课程|科目|考试名称/.test(t)) { map.name = i; found++; }
        else if (/时间|日期/.test(t)) { map.time = i; found++; }
        else if (/地点|考场|教室/.test(t)) { map.room = i; found++; }
        else if (/座位/.test(t)) { map.seat = i; found++; }
        else if (/形式|方式|类型/.test(t)) { map.type = i; found++; }
      });
      if (map.name !== undefined && map.time !== undefined && found >= 3) {
        headerRow = r; col = map; break;
      }
    }
    if (headerRow < 0) return null;

    var exams = [];
    for (var ri = headerRow + 1; ri < grid.length; ri++) {
      var row = grid[ri];
      if (!row) continue;
      var name = row[col.name] ? cellText(row[col.name]) : '';
      var timeText = row[col.time] ? cellText(row[col.time]) : '';
      if (!name || /合计|备注/.test(name)) continue;
      var date = parseExamDate(timeText, fallbackYear);
      if (!date) {
        // 日期可能在别的列
        var joined = rowTexts(row).join(' ');
        date = parseExamDate(joined, fallbackYear);
        if (!date) continue;
        timeText = joined;
      }
      var tr = parseTimeRange(timeText);
      var room = col.room !== undefined && row[col.room] ? cellText(row[col.room]) : '';
      var seat = col.seat !== undefined && row[col.seat] ? cellText(row[col.seat]) : '';
      var type = col.type !== undefined && row[col.type] ? cellText(row[col.type]) : '考试';
      exams.push({
        name: name,
        date: date,
        start: tr ? tr.start : '09:00',
        end: tr ? tr.end : '11:00',
        room: room.replace(/^地点[:：]?\s*/, ''),
        seat: seat.replace(/^座位[:：]?\s*/, ''),
        type: type || '考试',
        note: ''
      });
    }
    if (!exams.length) return null;
    return { courses: [], exams: exams };
  }

  /* --------------------------------------------------------------- HTML */

  function decodeEntities(html) {
    return String(html || '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
      .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(+n); });
  }

  function looksLikeHtml(text) {
    var t = String(text || '');
    if (/^\s*</.test(t)) return true;
    return /<(table|html|body|div|tr|td|th)\b/i.test(t);
  }

  function parseHtmlDoc(html, opts) {
    var doc;
    try {
      // 去掉脚本/样式，避免页面 JS 里的 HTML 模板（例如青果的表格字符串）
      // 被 DOMParser 误当成真实表格。
      var source = String(html || '')
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
      doc = new DOMParser().parseFromString(source, 'text/html');
    } catch (e) {
      return { courses: [], exams: [], warnings: ['HTML 解析失败：' + e.message], used: 0 };
    }
    var tables = Array.prototype.slice.call(doc.querySelectorAll('table'));
    var courses = [];
    var exams = [];
    var warnings = [];
    var used = 0;

    tables.forEach(function (table) {
      if (!table.rows || table.rows.length < 2) return;
      var headerGuess = stripTags((table.rows[0] && table.rows[0].textContent) || '');
      // 考试表优先（避免把考试表当课程表）
      if (/(考试|考核).*(课程|科目)|(课程|科目).*(考试|考核)|座位号/.test(headerGuess) || /(考试|考场)安排/.test(headerGuess)) {
        var ex = parseExamTable(table, opts);
        if (ex) { exams = exams.concat(ex.exams); used++; return; }
      }
      var tt = parseTimetableTable(table, opts);
      if (tt) { courses = courses.concat(tt.courses); used++; return; }
      var list = parseCourseListTable(table, opts);
      if (list) { courses = courses.concat(list.courses); used++; return; }
      var ex2 = parseExamTable(table, opts);
      if (ex2) { exams = exams.concat(ex2.exams); used++; }
    });

    if (!used) {
      // 也许页面里根本没有 table：尝试抓「课程表」文本
      var text = doc.body ? doc.body.textContent : '';
      if (/(课程表|我的课表)/.test(text)) {
        warnings.push('页面里没有找到可识别的课表格子，请确认已进入「学生课表」页面再抓取。');
      } else {
        warnings.push('没有找到课程表或考试安排表格，请在教务系统里打开对应页面后重试。');
      }
    }
    return { courses: courses, exams: exams, warnings: warnings, used: used };
  }

  // WebVPN / 青果旧版可能把课表放在 iframe 里；原生抓取时用
  // <!--XJU_IFRAME--> 把多个文档拼在一起，这里必须分开解析，
  // 否则 DOMParser 只会保留第一个文档，iframe 里的课表会被丢掉。
  function parseHtml(html, opts) {
    var parts = String(html == null ? '' : html).split(/<!--\s*XJU_IFRAME\s*-->/);
    if (parts.length < 2) {
      var single = parseHtmlDoc(parts[0], opts);
      return { courses: single.courses, exams: single.exams, warnings: single.warnings };
    }
    var courses = [];
    var exams = [];
    var warnings = [];
    var usedAny = false;
    parts.forEach(function (part) {
      if (!part || !part.trim()) return;
      var r = parseHtmlDoc(part, opts);
      if (!r.used) return;
      usedAny = true;
      courses = courses.concat(r.courses);
      exams = exams.concat(r.exams);
      r.warnings.forEach(function (w) { if (warnings.indexOf(w) < 0) warnings.push(w); });
    });
    if (!usedAny) {
      warnings.push('抓到的页面里没有找到可识别的课程表或考试安排表格，请确认已进入对应页面再抓取。');
    }
    return { courses: courses, exams: exams, warnings: warnings };
  }

  /* --------------------------------------------------------------- JSON */

  function isFlatCourse(c) {
    return c && c.name && !Array.isArray(c.sessions) && (c.day !== undefined || c.weeks !== undefined);
  }

  function coursesFromJson(list, opts) {
    var out = [];
    (list || []).forEach(function (c) {
      if (!c || !c.name) return;
      if (Array.isArray(c.sessions) && c.sessions.length) {
        out.push(c);
        return;
      }
      var days = [];
      if (Array.isArray(c.days)) days = c.days;
      else if (c.day !== undefined) days = [c.day];
      var weeks = c.weeks !== undefined ? S.parseWeeks(c.weeks, opts.totalWeeks || 30) : S.rangeWeeks(1, opts.totalWeeks || 20);
      var periods = c.periods || c.period || {};
      var start = c.start !== undefined ? c.start : periods.start;
      var end = c.end !== undefined ? c.end : periods.end;
      if (start === undefined && c['节次']) {
        var pr = parsePeriodRange(String(c['节次']));
        if (pr) { start = pr.start; end = pr.end; }
      }
      if (!days.length || start === undefined) return;
      days.forEach(function (d) {
        var day = typeof d === 'number' ? d : (DAY_MAP[String(d).replace(/^周/, '')] || parseDay(d));
        if (!day) return;
        out.push({
          name: c.name,
          teacher: c.teacher || c['教师'] || '',
          room: c.room || c['地点'] || c['教室'] || '',
          color: c.color,
          note: c.note || '',
          sessions: [{
            day: day,
            start: parseInt(start, 10),
            end: parseInt(end, 10) || parseInt(start, 10),
            weeks: weeks,
            room: c.room || c['地点'] || ''
          }]
        });
      });
    });
    return out;
  }

  function parseJson(text, opts) {
    var data;
    try {
      data = JSON.parse(text);
    } catch (e) {
      return null;
    }
    var root = data;
    if (data && data.data && typeof data.data === 'object') root = data.data;
    var courses = root.courses || root.courseList || root.lessons || root.kb || [];
    var exams = root.exams || root.examList || root.examinations || [];
    if (Array.isArray(root) && root.length && root[0] && (root[0].name || root[0].courseName)) {
      courses = root;
      exams = [];
    }
    if (!Array.isArray(courses)) courses = [];
    if (!Array.isArray(exams)) exams = [];
    return {
      courses: coursesFromJson(courses, opts),
      exams: exams,
      settings: root.settings || null,
      warnings: []
    };
  }

  /* --------------------------------------------------------------- 文本 */

  function splitColumns(line) {
    if (line.indexOf('|') >= 0) return line.split('|').map(clean);
    if (line.indexOf('\t') >= 0) return line.split('\t').map(clean);
    if (line.indexOf('；') >= 0) return line.split('；').map(clean);
    if (line.indexOf(';') >= 0) return line.split(';').map(clean);
    return null;
  }

  function parseTextLine(line, opts) {
    var cols = splitColumns(line);
    if (cols && cols.length >= 3) {
      var name = cols[0];
      var teacher = '', room = '', dayText = '', periodText = '', weeksText = '';
      cols.slice(1).forEach(function (c) {
        if (parseDay(c) && !dayText) { dayText = c; return; }
        if (parsePeriodRange(c) && /节|^[0-9]{1,2}\s*[-~]/.test(c) && !periodText) { periodText = c; return; }
        if (looksLikeWeeks(c) && !weeksText) { weeksText = c; return; }
        if (looksLikeRoom(c) && !room) { room = c; return; }
        if (!teacher && /^[\u4e00-\u9fa5·]{2,8}$/.test(c)) { teacher = c; }
      });
      if (!name || !dayText || !periodText) return null;
      return makeCourse(name, teacher, room, dayText, periodText, weeksText, opts);
    }

    // 无分隔符：从整行里抓关键信息
    var day = 0;
    var mDay = line.match(/(?:星期|周)([一二三四五六日天1-7])/);
    if (mDay) day = DAY_MAP[mDay[1]] || 0;
    var period = parsePeriodRange(line);
    if (!day || !period) return null;
    var weeks = extractWeeks(line, opts.totalWeeks || 30);
    var name = line
      .replace(/(?:星期|周)[一二三四五六日天1-7]/g, ' ')
      .replace(/第?\s*[0-9一二三四五六七八九十]{1,3}\s*[-~—–至到]?\s*[0-9一二三四五六七八九十]{0,3}\s*节/g, ' ')
      .replace(/[0-9,，、~\-—–至到]+\s*周\s*[（(]?[单双]?[）)]?/g, ' ')
      .replace(/[|,，;；\t]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!name) return null;
    var room = '';
    var teacher = '';
    var pieces = name.split(' ');
    name = pieces.shift() || '';
    if (name.length < 2 && pieces.length) name += pieces.shift();
    pieces.forEach(function (p) {
      if (!room && looksLikeRoom(p)) room = p;
      else if (!teacher) teacher = p;
    });
    return makeCourse(name, teacher.toUpperCase() === name ? '' : teacher, room, '周' + (day === 7 ? '日' : day), period.start + '-' + period.end + '节', weeks.join(','), opts);
  }

  function makeCourse(name, teacher, room, dayText, periodText, weeksText, opts) {
    var day = parseDay(dayText);
    var period = parsePeriodRange(periodText);
    if (!day || !period) return null;
    var weeks = weeksText ? S.parseWeeks(weeksText, opts.totalWeeks || 30) : S.rangeWeeks(1, opts.totalWeeks || 20);
    if (!weeks.length) weeks = S.rangeWeeks(1, opts.totalWeeks || 20);
    return {
      name: clean(name),
      teacher: clean(teacher),
      room: clean(room),
      sessions: [{ day: day, start: period.start, end: period.end, weeks: weeks, room: clean(room) }]
    };
  }

  function parseText(text, opts) {
    var lines = String(text || '').split(/\r?\n/).map(clean).filter(Boolean);
    var courses = [];
    var warnings = [];
    var skipped = 0;
    lines.forEach(function (line) {
      if (/^(课程|科目|课表|星期|节次|备注|说明)/.test(line) && line.length < 32) return;
      var c = parseTextLine(line, opts);
      if (c && c.name && c.name.length >= 2) courses.push(c);
      else skipped++;
    });
    if (skipped > 0 && !courses.length) {
      warnings.push('文本里没有识别出课程。每行可写成：课程名 | 教师 | 地点 | 周一 | 1-2节 | 1-16周');
    }
    return { courses: courses, exams: [], warnings: warnings };
  }

  /* --------------------------------------------------------------- 合并 */

  function mergeCourses(list) {
    var map = {};
    var order = [];
    list.forEach(function (c) {
      if (!c || !c.name) return;
      var key = c.name + '|' + (c.teacher || '');
      if (!map[key]) {
        map[key] = {
          name: c.name,
          teacher: c.teacher || '',
          room: c.room || '',
          color: c.color,
          note: c.note || '',
          sessions: []
        };
        order.push(key);
      }
      var target = map[key];
      if (!target.room && c.room) target.room = c.room;
      (c.sessions || []).forEach(function (s) {
        if (!s || !s.day || !s.start) return;
        var dup = target.sessions.some(function (x) {
          return x.day === s.day && x.start === s.start && x.end === s.end &&
            String(x.weeks) === String(s.weeks);
        });
        if (!dup) target.sessions.push(s);
      });
    });
    var out = order.map(function (k) { return map[k]; }).filter(function (c) { return c.sessions.length; });
    out.forEach(function (c, i) { if (!c.color) c.color = S.COLOR_KEYS[i % S.COLOR_KEYS.length]; });
    return out;
  }

  /* --------------------------------------------------------------- 入口 */

  function parse(input, options) {
    var opts = options || {};
    opts.totalWeeks = opts.totalWeeks || 20;
    var text = String(input == null ? '' : input);
    if (!text.trim()) {
      return { ok: false, courses: [], exams: [], warnings: ['内容为空，请重新粘贴或上传。'] };
    }
    var result = null;

    var trimmed = text.trim();
    if (trimmed.charAt(0) === '{' || trimmed.charAt(0) === '[') {
      result = parseJson(trimmed, opts);
      if (result) result.kind = 'json';
    }
    if (!result && looksLikeHtml(text)) {
      result = parseHtml(text, opts);
      result.kind = 'html';
    }
    if (!result) {
      result = parseText(text, opts);
      result.kind = 'text';
    }

    var courses = mergeCourses(result.courses || []);
    var exams = (result.exams || []).filter(function (e) { return e && e.name && e.date; });

    if (!courses.length && !exams.length) {
      return {
        ok: false,
        courses: [],
        exams: [],
        warnings: (result.warnings && result.warnings.length) ? result.warnings : ['没有识别出课程或考试，请检查导入内容。'],
        kind: result.kind || 'unknown'
      };
    }

    // 用 Store 再规整一次，确保字段合法
    var normalized = S.normalize({
      courses: courses,
      exams: exams,
      settings: opts.keepSettings ? result.settings : null,
      meta: { source: result.kind, updatedAt: Date.now(), demo: false }
    });

    var warnings = (result.warnings || []).slice();
    if (!normalized.courses.length && courses.length) {
      warnings.push('有课程缺少星期或节次，已跳过。');
    }
    return {
      ok: true,
      courses: normalized.courses,
      exams: normalized.exams,
      settings: result.settings,
      warnings: warnings,
      kind: result.kind,
      summary: {
        courses: normalized.courses.length,
        sessions: normalized.courses.reduce(function (n, c) { return n + c.sessions.length; }, 0),
        exams: normalized.exams.length
      }
    };
  }

  /* --------------------------------------------------------------- 成绩单 */

  // 青果「学生成绩查询」表格的列名各种版本略有差异，这里按表头关键字认列，
  // 认得出来就当成绩表用，认不出来（例如成绩单是图片）就退回文本解析。
  var GRADE_COLS = [
    { key: 'name', re: /^(课程名称|课程名|课程|科目名称|科目)$/ },
    { key: 'credit', re: /^(学分|课程学分)$/ },
    { key: 'score', re: /^(成绩|总成绩|总评成绩|考试成绩|分数|最终成绩)$/ },
    { key: 'point', re: /^(绩点|学分绩点|绩点成绩)$/ },
    { key: 'nature', re: /^(课程性质|课程属性|修读性质|课程类别|课程归属)$/ },
    { key: 'term', re: /^(学年学期|学期|开课学期|上课学期)$/ },
    { key: 'type', re: /^(考核方式|考试类型|考核类型)$/ }
  ];

  var GRADE_SKIP = /^(合计|总计|平均|总平均|平均分|备注|小计|说明)$/;
  var GRADE_SCORE_OK = /^(\d{1,3}(\.\d+)?|优|优秀|良|良好|中|及格|合格|通过|不及格|不合格|未通过|缓考|免修|缺考|旷考|[A-F][+-]?)$/i;

  function gradeColMap(cells) {
    var map = {};
    cells.forEach(function (cell, i) {
      var t = clean(cell).replace(/\s+/g, '');
      if (!t) return;
      for (var k = 0; k < GRADE_COLS.length; k++) {
        var key = GRADE_COLS[k].key;
        if (map[key] !== undefined) continue;
        if (GRADE_COLS[k].re.test(t)) { map[key] = i; return; }
      }
    });
    return map;
  }

  function findGradeHeader(grid) {
    var limit = Math.min(4, grid.length);
    for (var r = 0; r < limit; r++) {
      var texts = rowTexts(grid[r]);
      var joined = texts.join('|');
      if (!/(课程|科目)/.test(joined)) continue;
      if (!/(学分|成绩|绩点)/.test(joined)) continue;
      // 大多数教务系统是单行表头：这一行自己就能认出列名，绝不能把下一行（数据行）拼进来
      var direct = gradeColMap(texts);
      if (direct.name !== undefined && (direct.score !== undefined || direct.point !== undefined)) {
        return { row: r, cells: texts, bodyStart: r + 1, merged: false };
      }
      // 少数系统是两行表头（「课程」一行 +「名称/学分」一行），此时才合并下一行
      var next = (r + 1 < grid.length) ? rowTexts(grid[r + 1]) : [];
      var merged = texts.map(function (t, i) {
        return t + (next[i] && next[i] !== t ? ' ' + next[i] : '');
      });
      var mergedMap = gradeColMap(merged);
      if (mergedMap.name !== undefined && (mergedMap.score !== undefined || mergedMap.point !== undefined)) {
        return { row: r, cells: merged, bodyStart: r + 2, merged: true };
      }
      return null;
    }
    return null;
  }

  function gradeFromRow(cells, map, fallbackTerm) {
    if (!cells || !cells.length) return null;
    var name = '';
    if (map.name !== undefined) name = clean(cells[map.name] || '');
    if (!name) {
      for (var i = 0; i < cells.length; i++) {
        var t = clean(cells[i] || '');
        if (t && !GRADE_SKIP.test(t) && !/^\d+(\.\d+)?$/.test(t) && t.length >= 2) { name = t; break; }
      }
    }
    if (!name || GRADE_SKIP.test(name)) return null;
    var score = map.score !== undefined ? clean(cells[map.score] || '') : '';
    var pointRaw = map.point !== undefined ? clean(cells[map.point] || '') : '';
    var creditRaw = map.credit !== undefined ? clean(cells[map.credit] || '') : '';
    var nature = map.nature !== undefined ? clean(cells[map.nature] || '') : '';
    var term = map.term !== undefined ? clean(cells[map.term] || '') : '';
    if (!score && !pointRaw) return null;
    if (score && !GRADE_SCORE_OK.test(score)) {
      score = /^\d+(\.\d+)?$/.test(score) ? score : '';
      if (!score && !pointRaw) return null;
    }
    return {
      name: name,
      credit: creditRaw && /^\d+(\.\d+)?$/.test(creditRaw) ? Number(creditRaw) : null,
      score: score,
      point: pointRaw && /^\d+(\.\d+)?$/.test(pointRaw) ? Number(pointRaw) : null,
      nature: nature,
      term: term || fallbackTerm || ''
    };
  }

  function termFromText(text) {
    var m = String(text || '').match(/(20\d{2})\s*[-—~至]\s*(20\d{2})\s*学年\s*第?\s*([一二12])\s*学期/);
    if (!m) return '';
    return m[1] + '—' + m[2] + ' 学年 第' + (/1|一/.test(m[3]) ? '一' : '二') + '学期';
  }

  function parseGradeDoc(html) {
    var out = { grades: [], warnings: [], used: 0 };
    var doc;
    try {
      var source = String(html || '')
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
      doc = new DOMParser().parseFromString(source, 'text/html');
    } catch (e) {
      out.warnings.push('HTML 解析失败：' + e.message);
      return out;
    }
    var fallbackTerm = termFromText(doc.body ? doc.body.textContent : '');
    var tables = Array.prototype.slice.call(doc.querySelectorAll('table'));
    tables.forEach(function (table) {
      if (!table.rows || table.rows.length < 2) return;
      var built = buildGrid(table);
      var head = findGradeHeader(built.grid);
      if (!head) return;
      var map = gradeColMap(head.cells);
      if (map.score === undefined && map.point === undefined) return;
      out.used++;
      var bodyStart = head.bodyStart === undefined ? head.row + 1 : head.bodyStart;
      for (var r = bodyStart; r < built.grid.length; r++) {
        var g = gradeFromRow(rowTexts(built.grid[r]), map, fallbackTerm);
        if (g) out.grades.push(g);
      }
    });
    return out;
  }

  function gradesFromText(text) {
    var grades = [];
    var term = termFromText(text);
    String(text || '').split(/\r?\n/).forEach(function (line) {
      var t = clean(line);
      if (!t || GRADE_SKIP.test(t)) return;
      var parts = t.split(/[\s,|、]+/).filter(Boolean);
      if (parts.length < 2) return;
      var name = parts[0];
      if (/^(课程|序号|成绩单)/.test(name)) return;
      var nums = [];
      parts.slice(1).forEach(function (p) {
        if (/^\d+(\.\d+)?$/.test(p) || GRADE_SCORE_OK.test(p)) nums.push(p);
      });
      if (!nums.length) return;
      var score = '', credit = null, point = null;
      nums.forEach(function (n) {
        var v = Number(n);
        if (isNaN(v)) { if (!score) score = n; return; }
        var isDecimal = n.indexOf('.') >= 0;
        // 带小数且 <=5 的当作绩点，0-100 的当作成绩，其余按顺序补学分
        if (isDecimal && v <= 5 && point === null) { point = v; return; }
        if (v > 5 && !score) { score = n; return; }
        if (v <= 5 && credit === null) { credit = v; return; }
        if (!score) score = n;
      });
      grades.push({ name: name, credit: credit, score: score, point: point, nature: '', term: term });
    });
    return grades;
  }

  function dedupeGrades(list) {
    var seen = {};
    return list.filter(function (g) {
      var key = [g.name, g.term, g.score, g.point].join('|');
      if (seen[key]) return false;
      seen[key] = 1;
      return true;
    });
  }

  function parseGrades(input, opts) {
    opts = opts || {};
    var text = String(input == null ? '' : input);
    if (!text.trim()) return { ok: false, grades: [], warnings: ['内容为空，请重新粘贴或上传。'] };
    var grades = [], warnings = [], used = 0;
    if (looksLikeHtml(text)) {
      text.split(/<!--\s*XJU_IFRAME\s*-->/).forEach(function (part) {
        if (!part || !part.trim()) return;
        var r = parseGradeDoc(part);
        grades = grades.concat(r.grades);
        used += r.used;
        r.warnings.forEach(function (w) { if (warnings.indexOf(w) < 0) warnings.push(w); });
      });
      if (!used && !grades.length) {
        warnings.push('页面里没有找到成绩表格，请确认已进入「成绩查询」页面再抓取。');
      }
    } else {
      grades = gradesFromText(text);
      if (!grades.length) warnings.push('没有从文本里认出成绩，格式可参考：高等数学 4 88 3.3');
    }
    grades = dedupeGrades(grades).filter(function (g) { return g.name; });
    var normalized = grades.map(function (g) { return S.normalizeGrade(g); }).filter(Boolean);
    return { ok: normalized.length > 0, grades: normalized, warnings: warnings, used: used };
  }

  /** 抓回来的页面大概是哪一类：grades / schedule / exams / unknown */
  function detectPageKind(html) {
    var text = stripTags(String(html || ''));
    var hasGradeHeader = /(课程名称|课程名|科目).{0,40}(学分|绩点)/.test(text) && /(成绩|绩点)/.test(text);
    var hasTimetable = /(课程表|我的课表|节次)/.test(text) && /(星期|周次|周一)/.test(text);
    var hasExam = /(考试|考场).{0,20}(安排|时间|地点)/.test(text) || /座位号/.test(text);
    if (/成绩查询|学生成绩|成绩单|历年成绩/.test(text) && (hasGradeHeader || /绩点/.test(text))) return 'grades';
    if (hasGradeHeader && !hasTimetable) return 'grades';
    if (hasExam) return 'exams';
    if (hasTimetable) return 'schedule';
    return 'unknown';
  }

  XJU.Parser = {
    parse: parse,
    parseHtml: parseHtml,
    parseJson: parseJson,
    parseText: parseText,
    mergeCourses: mergeCourses,
    parseGrades: parseGrades,
    detectPageKind: detectPageKind,
    parseExamDate: parseExamDate,
    parseTimeRange: parseTimeRange,
    parsePeriodRange: parsePeriodRange,
    extractWeeks: extractWeeks
  };
})(window);
