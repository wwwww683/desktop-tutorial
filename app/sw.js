/* 新大课表 Service Worker：离线优先，缓存应用外壳 */
(function () {
  'use strict';
  var VERSION = 'xju-schedule-v22';
  var SHELL = [
    './',
    './index.html',
    './css/app.css',
    './js/store.js',
    './js/parser.js',
    './js/todo.js',
    './js/assistant.js',
    './js/security.js',
    './js/app.js',
    './vendor/wllama/index.min.js',
    './vendor/wllama/wllama.wasm',
    './vendor/wllama/LICENSE',
    './manifest.webmanifest',
    './icons/icon.svg',
    './icons/icon-192.png',
    './icons/icon-512.png'
  ];

  self.addEventListener('install', function (e) {
    e.waitUntil(
      caches.open(VERSION).then(function (cache) {
        return cache.addAll(SHELL.map(function (u) {
          return new Request(new URL(u, self.registration.scope).href, { cache: 'reload' });
        }));
      }).then(function () { return self.skipWaiting(); })
    );
  });

  self.addEventListener('activate', function (e) {
    e.waitUntil(
      caches.keys().then(function (keys) {
        return Promise.all(keys.filter(function (k) { return k !== VERSION; }).map(function (k) { return caches.delete(k); }));
      }).then(function () { return self.clients.claim(); })
    );
  });

  self.addEventListener('fetch', function (e) {
    var req = e.request;
    if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;

    if (req.mode === 'navigate') {
      e.respondWith(
        fetch(req).then(function (res) {
          var copy = res.clone();
          caches.open(VERSION).then(function (c) { c.put('./index.html', copy); });
          return res;
        }).catch(function () {
          return caches.match('./index.html').then(function (hit) { return hit || caches.match('./'); });
        })
      );
      return;
    }

    e.respondWith(
      caches.match(req).then(function (hit) {
        if (hit) {
          // 后台静默更新
          fetch(req).then(function (res) {
            if (res && res.ok) caches.open(VERSION).then(function (c) { c.put(req, res); });
          }).catch(function () {});
          return hit;
        }
        return fetch(req).then(function (res) {
          if (res && res.ok) {
            var copy = res.clone();
            caches.open(VERSION).then(function (c) { c.put(req, copy); });
          }
          return res;
        });
      })
    );
  });
})();
