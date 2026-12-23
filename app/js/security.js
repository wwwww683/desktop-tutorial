/* 新大课表：本地数据、链接与加密备份安全边界；无第三方依赖。 */
(function (global) {
  'use strict';
  var XJU = global.XJU = global.XJU || {};
  var MAX_HTML_BYTES = 5 * 1024 * 1024;
  var MAX_BACKUP_BYTES = 25 * 1024 * 1024;
  var MAX_PLAINTEXT_BYTES = 20 * 1024 * 1024;
  var ITERATIONS = 210000;
  var ALLOWED_KEYS = ['schema', 'courses', 'exams', 'events', 'diary', 'grades', 'gradeMeta', 'settings', 'meta'];
  var ARRAY_LIMITS = { courses: 2000, exams: 2000, events: 10000, diary: 10000, grades: 2000 };
  var textEncoder = global.TextEncoder ? new global.TextEncoder() : null;
  var textDecoder = global.TextDecoder ? new global.TextDecoder('utf-8', { fatal: true }) : null;

  function bytes(text) {
    if (textEncoder) return textEncoder.encode(String(text)).length;
    return unescape(encodeURIComponent(String(text))).length;
  }
  function encode(text) {
    if (textEncoder) return textEncoder.encode(text);
    var raw = unescape(encodeURIComponent(text)), out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  function decode(buffer) {
    if (textDecoder) return textDecoder.decode(buffer);
    var bytesArray = new Uint8Array(buffer), raw = '';
    for (var i = 0; i < bytesArray.length; i++) raw += String.fromCharCode(bytesArray[i]);
    return decodeURIComponent(escape(raw));
  }
  function b64(buffer) {
    var data = new Uint8Array(buffer), raw = '', chunk = 8192;
    for (var i = 0; i < data.length; i += chunk) raw += String.fromCharCode.apply(null, data.subarray(i, Math.min(i + chunk, data.length)));
    return global.btoa(raw);
  }
  function unb64(text) {
    if (typeof text !== 'string' || !text || !/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4) throw new Error('备份编码无效');
    var raw = global.atob(text), out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  function cryptoOf(value) {
    var c = value || global.crypto;
    if (!c || !c.subtle || !c.getRandomValues) throw new Error('当前环境不支持 Web Crypto，已停止备份而没有降级为明文');
    return c;
  }
  function safeHttpURL(value) {
    try {
      var text = String(value == null ? '' : value).trim();
      if (!text || text.length > 2048 || /[\u0000-\u001f\u007f]/.test(text)) return '';
      var url = new URL(text);
      if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password || !url.hostname || url.hostname.length > 253) return '';
      return url.href;
    } catch (e) { return ''; }
  }
  function checkHTML(text) {
    if (typeof text !== 'string') return { ok: false, error: '导入内容不是文本' };
    var size = bytes(text);
    if (size > MAX_HTML_BYTES) return { ok: false, error: '导入内容超过 5MB 上限，未进入解析器', bytes: size };
    return { ok: true, bytes: size };
  }
  function plainObject(value) {
    if (!value || Object.prototype.toString.call(value) !== '[object Object]') return false;
    var proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  }
  function inspectJSON(value, depth) {
    if (depth > 8) return false;
    if (value === undefined || value === null || typeof value === 'boolean') return true;
    if (typeof value === 'number') return isFinite(value);
    if (typeof value === 'string') return value.length <= 8 * 1024 * 1024;
    if (Array.isArray(value)) {
      if (value.length > 10000) return false;
      for (var i = 0; i < value.length; i++) if (!inspectJSON(value[i], depth + 1)) return false;
      return true;
    }
    if (!plainObject(value)) return false;
    var keys = Object.keys(value);
    if (keys.length > 100) return false;
    for (var k = 0; k < keys.length; k++) {
      if (keys[k] === '__proto__' || keys[k] === 'prototype' || keys[k] === 'constructor' || keys[k].length > 80) return false;
      if (!inspectJSON(value[keys[k]], depth + 1)) return false;
    }
    return true;
  }
  function validateState(value) {
    if (!plainObject(value)) return { ok: false, error: '备份结构无效' };
    var keys = Object.keys(value);
    for (var i = 0; i < keys.length; i++) if (ALLOWED_KEYS.indexOf(keys[i]) < 0) return { ok: false, error: '备份含未允许的顶层字段：' + keys[i] };
    ['schema', 'courses', 'exams', 'events', 'diary', 'grades', 'settings', 'meta'].forEach(function (key) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) throw new Error('备份缺少字段：' + key);
    });
    if (!Number.isInteger(value.schema) || value.schema < 1 || value.schema > 100) return { ok: false, error: '备份版本无效' };
    var names = Object.keys(ARRAY_LIMITS);
    for (var a = 0; a < names.length; a++) {
      var name = names[a];
      if (!Array.isArray(value[name]) || value[name].length > ARRAY_LIMITS[name]) return { ok: false, error: name + ' 数量或结构超出限制' };
    }
    if (!plainObject(value.settings) || !plainObject(value.meta) || (value.gradeMeta != null && !plainObject(value.gradeMeta))) return { ok: false, error: '设置或元数据结构无效' };
    if (!inspectJSON(value, 0)) return { ok: false, error: '备份字段、嵌套或文本长度超出限制' };
    var size = bytes(JSON.stringify(value));
    if (size > MAX_PLAINTEXT_BYTES) return { ok: false, error: '备份明文超过 20MB 上限' };
    return { ok: true, bytes: size };
  }
  function sanitizedState(value, Store) {
    var checked = validateState(value);
    if (!checked.ok) throw new Error(checked.error);
    if (!Store || typeof Store.normalize !== 'function') throw new Error('数据规范化模块不可用');
    var state = Store.normalize(value);
    if (!state) throw new Error('备份无法规范化');
    return state;
  }
  function deriveKey(password, salt, iterations, cryptoObj) {
    var c = cryptoOf(cryptoObj);
    return c.subtle.importKey('raw', encode(password), 'PBKDF2', false, ['deriveKey']).then(function (material) {
      return c.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt, iterations: iterations }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    });
  }
  function exportBackup(state, password, cryptoObj) {
    var c = cryptoOf(cryptoObj);
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) return Promise.reject(new Error('备份密码需为 8–128 个字符'));
    var checked;
    try { checked = validateState(state); if (!checked.ok) throw new Error(checked.error); }
    catch (e) { return Promise.reject(e); }
    var salt = new Uint8Array(16), iv = new Uint8Array(12);
    c.getRandomValues(salt); c.getRandomValues(iv);
    return deriveKey(password, salt, ITERATIONS, c).then(function (key) {
      return c.subtle.encrypt({ name: 'AES-GCM', iv: iv, tagLength: 128, additionalData: encode('xju-backup-v1') }, key, encode(JSON.stringify(state)));
    }).then(function (encrypted) {
      return JSON.stringify({ format: 'xju-encrypted-backup', version: 1, kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: ITERATIONS, salt: b64(salt) }, cipher: { name: 'AES-GCM', iv: b64(iv), tagLength: 128 }, createdAt: new Date().toISOString(), data: b64(encrypted) });
    });
  }
  function importBackup(text, password, Store, cryptoObj) {
    var c;
    try { c = cryptoOf(cryptoObj); } catch (e) { return Promise.reject(e); }
    if (typeof text !== 'string' || bytes(text) > MAX_BACKUP_BYTES) return Promise.reject(new Error('备份文件超过 25MB 上限'));
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) return Promise.reject(new Error('备份密码需为 8–128 个字符'));
    var pack, salt, iv, encrypted;
    try {
      pack = JSON.parse(text);
      if (!plainObject(pack) || pack.format !== 'xju-encrypted-backup' || pack.version !== 1 || !plainObject(pack.kdf) || !plainObject(pack.cipher)) throw new Error('备份版本或结构无效');
      if (pack.kdf.name !== 'PBKDF2' || pack.kdf.hash !== 'SHA-256' || pack.kdf.iterations !== ITERATIONS || pack.cipher.name !== 'AES-GCM' || pack.cipher.tagLength !== 128) throw new Error('备份加密参数不受支持');
      salt = unb64(pack.kdf.salt); iv = unb64(pack.cipher.iv); encrypted = unb64(pack.data);
      if (salt.length !== 16 || iv.length !== 12 || encrypted.length < 17 || encrypted.length > MAX_PLAINTEXT_BYTES + 16) throw new Error('备份加密数据长度无效');
    } catch (e) { return Promise.reject(e); }
    return deriveKey(password, salt, pack.kdf.iterations, c).then(function (key) {
      return c.subtle.decrypt({ name: 'AES-GCM', iv: iv, tagLength: 128, additionalData: encode('xju-backup-v1') }, key, encrypted);
    }).then(function (plain) {
      if (plain.byteLength > MAX_PLAINTEXT_BYTES) throw new Error('备份明文超过 20MB 上限');
      return sanitizedState(JSON.parse(decode(plain)), Store);
    }).catch(function (e) {
      if (/密码|结构|字段|限制|版本|参数|编码|长度|上限|规范化|不支持|Web Crypto/.test(e && e.message || '')) throw e;
      throw new Error('密码错误或备份损坏');
    });
  }
  function selfCheck() {
    return [
      { name: 'http(s) 链接校验', ok: !!safeHttpURL('https://www.xju.edu.cn/') && !safeHttpURL('javascript:alert(1)') && !safeHttpURL('https://user:pass@example.com/') },
      { name: '5MB 导入上限', ok: !checkHTML('x'.repeat(MAX_HTML_BYTES + 1)).ok && checkHTML('x').ok },
      { name: 'Web Crypto 可用性', ok: !!(global.crypto && global.crypto.subtle && global.crypto.getRandomValues) }
    ];
  }
  XJU.Security = {
    MAX_HTML_BYTES: MAX_HTML_BYTES, MAX_BACKUP_BYTES: MAX_BACKUP_BYTES, MAX_PLAINTEXT_BYTES: MAX_PLAINTEXT_BYTES,
    safeHttpURL: safeHttpURL, checkHTML: checkHTML, validateState: validateState, sanitizedState: sanitizedState,
    exportBackup: exportBackup, importBackup: importBackup, selfCheck: selfCheck, byteLength: bytes
  };
})(typeof window !== 'undefined' ? window : globalThis);
