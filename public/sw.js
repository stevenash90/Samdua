/* Service worker của Sâm Dứa (PWA, từ 3.14.0).
 * Chỉ giữ tài nguyên tĩnh: trang, CSS, JS, ảnh, âm thanh. KHÔNG đụng tới /api, /health và WebSocket:
 * mọi thứ của ván chơi luôn đi thẳng tới máy chủ.
 * - Trang chính: luôn lấy từ mạng (luôn đúng phiên bản), mất mạng thì hiện offline.html.
 * - CSS/JS có ?v=…, ảnh, icon, âm thanh: lấy bản đã lưu trước (tên file đổi theo phiên bản nên không cũ).
 * Đổi VERSION ở đây mỗi lần lên phiên bản (cùng package.json và APP_VERSION trong core/app.js). */
'use strict';
const VERSION = '3.14.0';
const STATIC = 'samdua-static-' + VERSION;   // bộ cài sẵn, xoá khi lên bản mới
const MEDIA = 'samdua-media-v1';              // ảnh và âm thanh nạp dần, giữ qua các bản
const MEDIA_MAX = 400;

const Q = '?v=' + VERSION;
const PRECACHE = [
  '/offline.html', '/offline.js', '/favicon.svg', '/manifest.webmanifest',
  '/icons/icon-192.png', '/icons/apple-touch-icon.png',
  '/style.css' + Q, '/games/masoi/game.css' + Q, '/games/cotuong/game.css' + Q,
  '/core/audio.js' + Q, '/core/voice.js' + Q, '/core/app.js' + Q,
  '/games/sam/game.js' + Q, '/games/masoi/game.js' + Q, '/games/cotuong/game.js' + Q, '/core/boot.js' + Q,
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(STATIC).then(c => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('samdua-') && k !== STATIC && k !== MEDIA).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

const isMedia = p => /\.(png|webp|jpg|svg|ico|mp3|ogg)$/.test(p);

async function trim(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MEDIA_MAX; i++) await cache.delete(keys[i]);
}

async function cacheFirst(req, name) {
  const hit = await caches.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  // chỉ lưu bản đầy đủ (âm thanh hay bị trình duyệt xin từng đoạn: 206 không lưu được)
  if (res.ok && res.status === 200) {
    const cache = await caches.open(name);
    cache.put(req, res.clone()).then(() => name === MEDIA && trim(cache)).catch(() => {});
  }
  return res;
}

async function page(req) {
  try { return await fetch(req); }
  catch (e) { return (await caches.match('/offline.html')) || Response.error(); }
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;              // Google Sign-In, font: để trình duyệt tự lo
  const p = url.pathname;
  if (p === '/api' || p === '/health' || p === '/healthz' || p === '/sw.js') return;
  if (req.headers.has('range')) return;                          // âm thanh phát theo đoạn: đi thẳng
  if (req.mode === 'navigate') {
    // chỉ trang chính là ứng dụng; trang điều khoản, bảo mật… vẫn đi mạng như thường
    if (p === '/' || p === '/index.html') e.respondWith(page(req));
    return;
  }
  if (url.searchParams.has('v')) return e.respondWith(cacheFirst(req, STATIC));
  if (isMedia(p)) return e.respondWith(cacheFirst(req, MEDIA));
  // còn lại (manifest, offline.js, voices.json, narration…): mạng trước, mất mạng thì bản đã lưu
  e.respondWith(fetch(req).catch(() => caches.match(req).then(r => r || Response.error())));
});
