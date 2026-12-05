// 606 情報局：service worker（只為了讓手機可以「安裝」成 App）
// 原則：遊戲狀態一律走網路，/api 與 /ws 完全不經手、不快取。
// 只有在完全沒網路時，開啟網站會看到離線提示頁，而不是瀏覽器的錯誤畫面。

const CACHE = '606-shell-v1';
const OFFLINE_URL = '/offline.html';
const PRECACHE = [OFFLINE_URL, '/icons/icon-192.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || req.mode !== 'navigate') return; // 只處理開頁面；其他請求照常
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws/')) return;
  event.respondWith(fetch(req).catch(() => caches.match(OFFLINE_URL)));
});
