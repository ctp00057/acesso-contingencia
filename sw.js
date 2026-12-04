/* Guarda o app no tablet para abrir sem internet. Troque VERSAO a cada atualização. */
const VERSAO = 'acesso-v3';
const ARQUIVOS = ['./', './index.html', './css/app.css', './js/regras.js', './js/db.js', './js/app.js',
  './vendor/xlsx.full.min.js', './manifest.json', './icone.svg', './icone-512.png'];
self.addEventListener('install', e => {
  // cache: 'reload' busca direto do servidor (sem isso, o navegador pode reaproveitar a versão antiga por até 10 min)
  e.waitUntil(caches.open(VERSAO).then(c => c.addAll(ARQUIVOS.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSAO).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('message', e => { if (e.data === 'pular') self.skipWaiting(); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request)));
});
