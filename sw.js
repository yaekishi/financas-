'use strict';
/* Cache offline do app. Ao publicar uma versão nova, aumente o número da versão. */
var CACHE = 'financas-novo-v1';
var ARQUIVOS = [
  './',
  'index.html',
  'style.css',
  'app.js',
  'manifest.webmanifest',
  'icon.png',
  'icon-180.png'
];

self.addEventListener('install', function (ev) {
  ev.waitUntil(
    caches.open(CACHE).then(function (cache) { return cache.addAll(ARQUIVOS); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (ev) {
  ev.waitUntil(
    caches.keys().then(function (chaves) {
      return Promise.all(chaves.map(function (chave) {
        return chave === CACHE ? null : caches.delete(chave);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (ev) {
  if (ev.request.method !== 'GET') return; /* sincronização sempre vai à rede */
  ev.respondWith(
    caches.match(ev.request).then(function (emCache) {
      var rede = fetch(ev.request).then(function (resp) {
        if (resp && resp.ok) {
          var copia = resp.clone();
          caches.open(CACHE).then(function (cache) { cache.put(ev.request, copia); });
        }
        return resp;
      }).catch(function () { return emCache; });
      return emCache || rede;
    })
  );
});
