#!/usr/bin/env node
/* 安全边界、真实 Web Crypto 加密备份与模型摘要校验。无第三方依赖。 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { webcrypto } = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const context = {
  console, Promise, Date, Math, Uint8Array, ArrayBuffer, Blob, URL,
  TextEncoder, TextDecoder, crypto: webcrypto,
  btoa: global.btoa, atob: global.atob,
  setTimeout, clearTimeout
};
context.window = context;
context.globalThis = context;
vm.createContext(context);
['store.js', 'security.js', 'assistant.js'].forEach(file => {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'app/js', file), 'utf8'), context, { filename: file });
});
const S = context.XJU.Store, SEC = context.XJU.Security, AI = context.XJU.Assistant;
const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

test('URL 白名单只允许无凭据 http(s)，拒绝危险协议与超长输入', () => {
  assert.ok(SEC.safeHttpURL('https://www.xju.edu.cn/'));
  assert.ok(SEC.safeHttpURL('http://jwxt.xju.edu.cn/path'));
  ['javascript:alert(1)', 'file:///etc/passwd', 'ftp://example.com/a', 'https://user:pass@example.com/', 'https://example.com/\u0000', 'https://example.com/' + 'x'.repeat(2100)].forEach(url => assert.strictEqual(SEC.safeHttpURL(url), '', url));
});
test('HTML 在解析器前执行 UTF-8 字节上限', () => {
  assert.ok(SEC.checkHTML('<html>正常</html>').ok);
  assert.strictEqual(SEC.checkHTML('x'.repeat(SEC.MAX_HTML_BYTES + 1)).ok, false);
  assert.strictEqual(SEC.checkHTML('新'.repeat(SEC.MAX_HTML_BYTES)).ok, false);
});
test('备份结构白名单拒绝额外字段、缺字段、异常数组和原型污染键', () => {
  const state = S.demoState();
  assert.ok(SEC.validateState(state).ok);
  assert.strictEqual(SEC.validateState(Object.assign({}, state, { extra: true })).ok, false);
  const missing = Object.assign({}, state); delete missing.courses;
  assert.strictEqual(SEC.validateState(missing).ok, false);
  assert.strictEqual(SEC.validateState(Object.assign({}, state, { courses: 'not-array' })).ok, false);
  assert.strictEqual(SEC.validateState(JSON.parse('{"schema":1,"courses":[],"exams":[],"events":[],"diary":[],"grades":[],"settings":{},"meta":{},"__proto__":{"polluted":true}}')).ok, false);
});
test('真实 PBKDF2 + AES-GCM 导出不含明文，完整往返保留日记和教材', async () => {
  const state = S.demoState();
  state.courses[0].textbook = '独家教材标记';
  const privateDiary = vm.runInContext('(' + JSON.stringify({ id: 'secret-diary', date: '2026-11-26', mood: 3, title: '私密标题标记', content: '私密正文标记', photos: [], createdAt: 1, updatedAt: 1 }) + ')', context);
  state.diary.push(privateDiary);
  const text = await SEC.exportBackup(state, 'correct-horse');
  const pack = JSON.parse(text);
  assert.strictEqual(pack.format, 'xju-encrypted-backup');
  assert.strictEqual(pack.kdf.iterations, 210000);
  assert.strictEqual(pack.cipher.name, 'AES-GCM');
  assert.ok(!text.includes('correct-horse') && !text.includes('私密标题标记') && !text.includes('独家教材标记'));
  const restored = await SEC.importBackup(text, 'correct-horse', S);
  assert.strictEqual(restored.courses.find(c => c.id === state.courses[0].id).textbook, '独家教材标记');
  assert.ok(restored.diary.some(d => d.title === '私密标题标记'));
});
test('错误密码、篡改密文、短密码和不支持版本均失败关闭', async () => {
  const text = await SEC.exportBackup(S.demoState(), 'correct-horse');
  await assert.rejects(() => SEC.importBackup(text, 'wrong-password', S));
  const pack = JSON.parse(text);
  pack.data = (pack.data[0] === 'A' ? 'B' : 'A') + pack.data.slice(1);
  await assert.rejects(() => SEC.importBackup(JSON.stringify(pack), 'correct-horse', S));
  await assert.rejects(() => SEC.exportBackup(S.demoState(), 'short'));
  pack.version = 99;
  await assert.rejects(() => SEC.importBackup(JSON.stringify(pack), 'correct-horse', S));
});
test('超大备份文件与异常 KDF 参数在解密前拒绝', async () => {
  await assert.rejects(() => SEC.importBackup('x'.repeat(SEC.MAX_BACKUP_BYTES + 1), 'correct-horse', S), /25MB/);
  const pack = { format: 'xju-encrypted-backup', version: 1, kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: 1, salt: 'AAAAAAAAAAAAAAAAAAAAAA==' }, cipher: { name: 'AES-GCM', iv: 'AAAAAAAAAAAAAAAA', tagLength: 128 }, data: 'AAAAAAAAAAAAAAAAAAAAAA==' };
  await assert.rejects(() => SEC.importBackup(JSON.stringify(pack), 'correct-horse', S), /参数/);
});
test('三个模型均绑定精确字节数和已核实 SHA256', () => {
  const expected = {
    'qwen3-0.6b': [396705472, 'ac2d97712095a558e31573f62f466a3f9d93990898b0ec79d7c974c1780d524a'],
    'smollm2-360m': [270590880, '2fa3f013dcdd7b99f9b237717fa0b12d75bbb89984cc1274be1471a465bac9c2'],
    'gemma3-270m': [260027424, '0d29b1a23a4cb1f14fda28c9e63563fa4bbefb6f34db4f7e873bb72edd932b00']
  };
  AI.MODELS.forEach(model => {
    assert.deepStrictEqual([model.sizeBytes, model.sha256], expected[model.id]);
    assert.ok(model.url.startsWith('https://hf-mirror.com/'));
  });
});
test('摘要不匹配的模型在 IndexedDB 打开前拒绝保存', async () => {
  let opened = 0;
  context.indexedDB = { open() { opened++; throw new Error('不应打开 IndexedDB'); } };
  const model = AI.MODELS[0];
  const fake = new Blob(['GGUF-test']);
  Object.defineProperty(fake, 'size', { value: model.sizeBytes });
  context.fetch = () => Promise.resolve({ ok: true, status: 200, headers: { get: () => String(model.sizeBytes) }, body: null, blob: () => Promise.resolve(fake) });
  await assert.rejects(() => AI.downloadModel(model.id), /SHA256 不匹配/);
  assert.strictEqual(opened, 0);
});
test('摘要匹配的完整模型才写入 IndexedDB 并记录实际 SHA256', async () => {
  const model = AI.MODELS[0], originalSize = model.sizeBytes, originalHash = model.sha256;
  const fake = new Blob(['GGUF-test']), bytes = new Uint8Array(await fake.arrayBuffer());
  model.sizeBytes = fake.size;
  model.sha256 = Array.from(new Uint8Array(await webcrypto.subtle.digest('SHA-256', bytes))).map(x => x.toString(16).padStart(2, '0')).join('');
  let saved = null;
  const request = {};
  const tx = { oncomplete: null, onerror: null, onabort: null, objectStore() { return {
    put(record) { saved = record; setTimeout(() => tx.oncomplete && tx.oncomplete(), 0); },
    openCursor() { const cursor = {}; setTimeout(() => { cursor.result = null; cursor.onsuccess(); if (tx.oncomplete) tx.oncomplete(); }, 0); return cursor; }
  }; } };
  const db = { createObjectStore() {}, transaction() { return tx; } };
  context.indexedDB = { open() { setTimeout(() => { request.result = db; request.onsuccess(); }, 0); return request; } };
  context.fetch = () => Promise.resolve({ ok: true, status: 200, headers: { get: () => String(fake.size) }, body: null, blob: () => Promise.resolve(fake) });
  try {
    await AI.downloadModel(model.id);
    assert.ok(saved && saved.blob.size === fake.size && saved.sha256 === model.sha256);
  } finally {
    model.sizeBytes = originalSize; model.sha256 = originalHash;
    delete context.fetch; delete context.indexedDB;
  }
});
test('原生代码关闭 file 跨域并包含校园域、证书指纹和固定资源白名单', () => {
  const dir = path.join(ROOT, 'android/java/cn/edu/xju/schedule');
  const setup = fs.readFileSync(path.join(dir, 'WebViewSetup.java'), 'utf8');
  const main = fs.readFileSync(path.join(dir, 'MainActivity.java'), 'utf8');
  const jwxt = fs.readFileSync(path.join(dir, 'JwxtActivity.java'), 'utf8');
  const image = fs.readFileSync(path.join(dir, 'ImageSaver.java'), 'utf8');
  assert.ok(setup.includes('setAllowFileAccessFromFileURLs(false)') && setup.includes('setAllowUniversalAccessFromFileURLs(false)'));
  assert.ok(main.includes('START_URL.equals(url)') && main.includes('safeHttpUrl(url)') && main.includes('readAppResource'));
  assert.ok(main.includes('"wllama-js".equals(name)') && main.includes('"wllama-wasm".equals(name)'));
  assert.ok(jwxt.includes('campusUrl(url)') && jwxt.includes('trustedCertificates') && jwxt.includes('certificateFingerprint') && jwxt.includes('5 * 1024 * 1024'));
  assert.ok(image.includes('validPng') && image.includes('validJpeg') && image.includes('10 * 1024 * 1024'));
});
test('渲染层没有危险 javascript: 外链，外部链接使用统一确认入口', () => {
  const app = fs.readFileSync(path.join(ROOT, 'app/js/app.js'), 'utf8');
  assert.ok(app.includes('SEC.safeHttpURL') && app.includes("closest(e.target, 'a[href]')") && app.includes('bridge().openExternal'));
  assert.ok(!/href=["']javascript:/i.test(app));
});

(async () => {
  let passed = 0; const failures = [];
  for (const item of tests) {
    try { await item.fn(); passed++; console.log('PASS ' + item.name); }
    catch (error) { failures.push(item.name); console.error('FAIL ' + item.name + '\n  ' + error.stack); }
  }
  console.log(JSON.stringify({ total: tests.length, passed, failures: failures.length }));
  if (failures.length) process.exitCode = 1;
})();
