/* Офлайн-режим.
 * Оболочка и данные кэшируются при установке (данные — по списку из data/manifest.json).
 * Все файлы запрашиваются сначала из сети, без сети — из кэша. Новые файлы из манифеста подхватываются сами.
 * После изменения app.js / styles.css / index.html достаточно поменять CACHE, чтобы сбросить старый кэш. */
var CACHE = 'trainer-v21';
var STATE = 'trainer-state'; // снимок прогресса для уведомлений (пишет app.js)
var SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'manifest.webmanifest?v=2',
  'icons/icon-192-v2.png', 'icons/icon-512-v2.png', 'icons/apple-touch-icon-v2.png', 'icons/badge-96.png', 'data/manifest.json'];

function dataFiles() {
  return fetch('data/manifest.json', { cache: 'no-cache' }).then(function (r) { return r.json(); }).then(function (m) {
    return [m.topics, m.config, m.weeks, m.changelog, m.concepts, m.reading].concat(m.packs || []).filter(Boolean).map(function (f) { return 'data/' + f; });
  }).catch(function () { return []; });
}

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return c.addAll(SHELL.map(function (u) { return new Request(u, { cache: 'reload' }); })).then(dataFiles).then(function (files) {
      return Promise.all(files.map(function (f) { return c.add(new Request(f, { cache: 'reload' })).catch(function () {}); }));
    });
  }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE && k !== STATE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  var url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  // всё — сначала из сети (свежие файлы, иконки, манифест), без сети — из кэша
  if (true) {
    // no-cache: браузер сверяется с сервером, а не отдаёт свою копию (GitHub Pages разрешает хранить её 10 минут)
    e.respondWith(fetch(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }).then(function (res) {
      if (res.ok) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(e.request, copy); }); }
      return res;
    }).catch(function () { return caches.match(e.request, { ignoreSearch: true }); }));
  }
});

/* ===== Push-уведомления =====
 * Сервер (GitHub Actions, .github/workflows/push.yml) присылает только номер слота: {"slot":"1120"}.
 * Текст — случайный из data/config.json → push.messages ({term}, {excel} — невыученные понятия из снимка прогресса).
 * Если раунд дня уже сделан — push.done. */
function cachedJSON(cacheName, url) {
  return caches.open(cacheName).then(function (c) { return c.match(url, { ignoreSearch: true }); })
    .then(function (r) { return r ? r.json() : null; }).catch(function () { return null; });
}
function localDay() {
  var d = new Date(); function p(n) { return (n < 10 ? '0' : '') + n; }
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
function pick(arr) { return arr && arr.length ? arr[Math.floor(Math.random() * arr.length)] : null; }
function fill(text, snap) {
  var ok = true;
  var out = String(text || '').replace(/\{(due|new|streak|term|excel)\}/g, function (_, k) {
    var v = k === 'term' ? pick(snap && snap.terms) : k === 'excel' ? pick(snap && snap.excel) : (snap && snap[k]);
    if (v == null) { ok = false; return ''; } return v;
  });
  return ok ? out : null;
}
self.addEventListener('push', function (e) {
  var d = {}; try { d = e.data ? e.data.json() : {}; } catch (err) { d = {}; }
  e.waitUntil(Promise.all([cachedJSON(CACHE, 'data/config.json'), cachedJSON(STATE, 'state.json'), cachedJSON(STATE, 'last.json')]).then(function (r) {
    var P = (r[0] && r[0].push) || {}, snap = r[1], last = (r[2] && r[2].i);
    var today = snap && snap.day === localDay();
    if (snap && !today) { // счётчики устарели; серия сохраняется, только если вчера были занятия; понятия остаются
      var y = new Date(Date.now() - 864e5), yd = y.getFullYear() + '-' + (y.getMonth() < 9 ? '0' : '') + (y.getMonth() + 1) + '-' + (y.getDate() < 10 ? '0' : '') + y.getDate();
      snap = { streak: snap.day === yd ? snap.streakTomorrow : 0, terms: snap.terms, excel: snap.excel };
    }
    var t = null, body = null, idx = -1;
    if (today && snap.done) { t = P.done; body = fill(t && t.body, snap); }
    else {
      // случайный текст из push.messages, не тот же, что в прошлый раз, и только если есть чем заполнить
      var ms = (P.messages || []).map(function (m, i) { return { m: m, i: i, b: fill(m.body, snap) }; })
        .filter(function (x) { return x.b != null; });
      var pool = ms.length > 1 ? ms.filter(function (x) { return x.i !== last; }) : ms;
      var c = pick(pool); if (c) { t = c.m; body = c.b; idx = c.i; }
    }
    if (!t || body == null) { t = P['default'] || { title: 'Study Planner', body: 'Иди сюда быстро' }; body = t.body; }
    var saveLast = idx >= 0 ? caches.open(STATE).then(function (c) { return c.put('last.json', new Response(JSON.stringify({ i: idx }))); }).catch(function () {}) : Promise.resolve();
    return saveLast.then(function () {
      return self.registration.showNotification(t.title || 'Study Planner', {
        body: body, icon: 'icons/icon-192-v2.png', badge: 'icons/badge-96.png',
        tag: 'study-reminder', renotify: true, data: { url: './' }
      });
    });
  }));
});
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) if ('focus' in list[i]) return list[i].focus();
    return self.clients.openWindow('./');
  }));
});
