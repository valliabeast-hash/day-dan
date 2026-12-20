// Keeps the app shell so the home-screen app opens without network. Network first, cache as fallback.
const C = 'daydan-v10b';
const FILES = ['./', 'index.html', 'app.js', 'app.css', 'config.js', 'build.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(C).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== C).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => { const cp = r.clone(); caches.open(C).then((c) => c.put(e.request, cp)); return r; }).catch(() => caches.match(e.request).then((r) => r || caches.match('index.html'))));
});
// Chat push (Firebase Web Push). Runs only when config.js has `push` filled in; off by default.
try { importScripts('config.js'); } catch (e) { /* offline first install */ }
const P = self.DD_CONFIG && self.DD_CONFIG.push;
if (P && P.firebase) {
  try {
    importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js', 'https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js');
    firebase.initializeApp(P.firebase);
    firebase.messaging(); // shows the notification from the server's payload when the app is closed; a tap opens the chat (fcmOptions.link)
  } catch (e) { /* push stays off */ }
}
