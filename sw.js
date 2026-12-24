'use strict';
/* Cache offline. Rede primeiro: versão nova aparece ao abrir; cache é só reserva offline.
   O cache 'financas-config' é o backup redundante da config/estado no aparelho:
   nunca é apagado na ativação e a chave dele nunca é servida nem buscada na rede. */
var CACHE = 'financas-novo-v54';
var CACHE_BACKUP = 'financas-config';
var ARQUIVOS = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest', 'image.png'];

self.addEventListener('install', function (ev) {
  ev.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(ARQUIVOS); })
    .then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (ev) {
  ev.waitUntil(caches.keys().then(function (chaves) {
    return Promise.all(chaves.map(function (ch) {
      return (ch === CACHE || ch === CACHE_BACKUP) ? null : caches.delete(ch);
    }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (ev) {
  if (ev.request.method !== 'GET') return;
  try {
    if (new URL(ev.request.url).pathname.slice(-18) === '/config-backup.json') return;
  } catch (e) { /* URL estranha: segue o fluxo normal */ }
  ev.respondWith(
    fetch(ev.request).then(function (resp) {
      if (resp && resp.ok) {
        var copia = resp.clone();
        caches.open(CACHE).then(function (c) { c.put(ev.request, copia); });
      }
      return resp;
    }).catch(function () {
      return caches.open(CACHE).then(function (c) { return c.match(ev.request); });
    })
  );
});
