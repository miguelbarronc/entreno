// Guarda la app en el iPhone para que abra sin internet en el gimnasio.
// Al publicar cambios, sube VERSION para que el iPhone descargue la nueva.
const VERSION = '0.9.2';
const CACHE = `entreno-${VERSION}`;
const ARCHIVOS = [
  './', './index.html', './manifest.webmanifest', './css/app.css',
  './js/app.js', './js/db.js', './js/catalogo.js', './js/rutinas.js', './js/respaldo.js', './js/sesion.js', './js/progresion.js', './js/salud.js', './js/graficas.js', './js/progreso.js', './js/alimentacion.js', './js/reporte.js', './js/editor.js',
  './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((claves) => Promise.all(claves.filter((k) => k.startsWith('entreno-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then((enCache) => {
      if (enCache) return enCache;
      return fetch(req).catch(() => (req.mode === 'navigate' ? caches.match('./index.html') : Response.error()));
    }),
  );
});
