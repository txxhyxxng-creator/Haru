var CACHE = 'planner-v53';
var ASSETS = ['./', './index.html', './style.css', './app.js', './admin.css', './admin.js', './firebase-config.js', './manifest.webmanifest',
  './push-functions/schedule.js', './push-functions/study.js', './icons/favicon-16.png', './icons/favicon-32.png', './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png',
  './icons/kakao-mark.svg', './icons/google-g.png', './fonts/noto-sans-kr-titles.woff2'];
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(ASSETS); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf('planner-') === 0 && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (url.pathname.indexOf('/__/') === 0) return;
    if (req.mode !== 'navigate' && ASSETS.indexOf('./' + url.pathname.slice(new URL(self.registration.scope).pathname.length)) === -1) return;
    e.respondWith(fetch(req).then(function (res) {
      if (res && res.ok) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(req, copy); }); }
      return res;
    }).catch(function () {
      return caches.match(req).then(function (hit) { return hit || (req.mode === 'navigate' ? caches.match('./index.html') : Response.error()); });
    }));
  } else if (url.hostname === 'www.gstatic.com' && url.pathname.indexOf('/firebasejs/') === 0) {
    e.respondWith(caches.match(req).then(function (hit) {
      return hit || fetch(req).then(function (res) {
        var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(req, copy); });
        return res;
      });
    }));
  }
});
self.addEventListener('push', function (e) {
  var data = {};
  try { if (e.data) data = e.data.json() || {}; } catch (err) {}
  e.waitUntil(self.registration.showNotification(data.title || '하루 (Haru)', {
    body: '예정한 활동을 확인해 보세요.',
    icon: 'icons/icon-192.png',
    tag: data.tag || 'planner-reminder'
  }));
});
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var home = self.registration.scope;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clients) {
    for (var i = 0; i < clients.length; i++) {
      var url = clients[i].url.split(/[?#]/)[0];
      if (url === home || url === home + 'index.html') {
        clients[i].postMessage('planner-today');
        return clients[i].focus();
      }
    }
    return self.clients.openWindow(home);
  }));
});
