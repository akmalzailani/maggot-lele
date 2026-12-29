'use strict';

const CACHE_NAME = 'maggot-lele-ui-v16';
const STATIC_ASSETS = [
  './',
  './index.html',
  './login.html',
  './login-admin.html',
  './app.html',
  './admin.html',
  './style.css',
  './config.js',
  './app.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png'
];
const STATIC_URLS = new Set(STATIC_ASSETS.map(asset => new URL(asset, self.location.href).href));

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(STATIC_ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys
      .filter(key => key !== CACHE_NAME)
      .map(key => caches.delete(key))))
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  const requestUrl = new URL(event.request.url);
  if (event.request.method !== 'GET' || requestUrl.origin !== self.location.origin) return;
  if (requestUrl.hostname === 'script.google.com' || requestUrl.hostname === 'script.googleusercontent.com') return;
  if (!STATIC_URLS.has(requestUrl.href)) return;

  event.respondWith(
    caches.match(event.request).then(cached => cached || fetch(event.request))
  );
});

self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SHOW_REMINDER') {
    const message = event.data.message || 'Jangan lupa mencatat kegiatan budidaya hari ini.';
    const options = Object.assign({
      body: message,
      icon: './icons/icon-192.png',
      badge: './icons/icon-192.png',
      vibrate: [200, 100, 200, 100, 300],
      requireInteraction: true,
      tag: 'pengingat-maggot-lele',
      data: { url: './app.html' }
    }, event.data.options || {});
    event.waitUntil(self.registration.showNotification(event.data.title || 'BSF & CATFISH FARM', options));
  }
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const targetUrl = new URL(event.notification.data && event.notification.data.url || './app.html', self.location.href).href;
  event.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windowClients => {
    for (const client of windowClients) {
      if ('focus' in client) {
        return client.navigate(targetUrl).then(() => client.focus());
      }
    }
    return clients.openWindow(targetUrl);
  }));
});
