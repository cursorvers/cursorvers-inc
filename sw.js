// Service Worker for Cursorvers PWA
const CACHE_VERSION = '2.4.5'; // Updated: 2026-12-05 - 頁 (navigate と .html) は cache: 'no-cache' で毎回 server に確かめ、自サイトの css・js は network first にした (server が Cache-Control を送らないときや版の上げ忘れで、古い頁・script・css が残らないように)。2.4.4: ヒーローの後ろ一面で 4 本の動画が入れ替わる (中央寄せ、頁の幅いっぱい)。2.4.3: 検索の窓に決まった語の札を足し、取りこぼしを直し、例を 12 個にした。2.4.2: ヒーローの直し 2 巡目 (間を本番に戻し、PC は左右 2 段、例の札を窓に入ったときだけ出す)。2.4.1: ヒーローの読み込みを軽くした (窓の CSS と索引を後で読む)。2.4.0: 2026-12-05 - ヒーローを作り直し、検索の窓を足した。2.3.0: 2026-10-11 - トップの再構成に合わせて CSS を作り直した。activate で消すのを自サイトの旧版だけにした。2.2.10: ヒーローの一時停止ボタンを英語表記 (Pause / Play) に
const CACHE_PREFIX = 'cursorvers-v';
const CACHE_NAME = `${CACHE_PREFIX}${CACHE_VERSION}`;

// Static assets - Cache First
const STATIC_CACHE = [
  '/assets/css/renewal.css?v=20261008m',
  '/dist/tailwind.min.css',
  '/dist/tailwind.min.css?v=20261011a',
  '/assets/js/nav.js',
  '/assets/js/reveal.js',
  '/assets/js/cookie-consent.js',
  '/assets/search/site-search.css?v=20261205d',
  '/assets/css/hero-search.css?v=20261205f',
  '/assets/search/site-search.js?v=20261205d',
  '/assets/js/hero-search.js?v=20261205d',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
  '/assets/brand/cvr_logo_dark.png',
  '/assets/brand/cvr_logo_light.png',
  '/assets/brand/cvr_icon_dark.png',
  '/assets/brand/cvr_icon_light.png'
];

// HTML pages - Network First
const HTML_CACHE = [
  '/',
  '/index.html',
  '/services.html',
  '/contact.html',
  '/message.html'
];

// Install event - cache static assets only
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => {
        console.log('[SW] Caching static assets');
        return cache.addAll(STATIC_CACHE);
      })
  );
  // Activate immediately
  self.skipWaiting();
});

// Activate event - clean up old caches
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const cacheNames = await caches.keys();
    await Promise.all(
      cacheNames
        .filter((cacheName) => cacheName.startsWith(CACHE_PREFIX) && cacheName !== CACHE_NAME)
        .map((cacheName) => {
          console.log('[SW] Deleting old cache:', cacheName);
          return caches.delete(cacheName);
        })
    );
    await self.clients.claim();
  })());
});

// Fetch event - 動画は素通り。頁と自サイトの css・js は network first。ほかは cache first
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // 1. 動画は Service Worker の cache を使わない
  if (url.pathname.endsWith('.mp4') || url.pathname.endsWith('.webm') || url.pathname.endsWith('.mov') || url.pathname.endsWith('.m4v') || url.pathname.endsWith('.ogg')) {
    event.respondWith(fetch(event.request));
    return;
  }

  // 2. 頁 (navigate と .html) は network first。cache: 'no-cache' で毎回 server に確かめる
  if (event.request.mode === 'navigate' || url.pathname.endsWith('.html')) {
    event.respondWith(
      fetch(event.request, { cache: 'no-cache' })
        .then((response) => {
          if (response.status === 200 && !response.redirected) {
            const copy = response.clone(); // 頁へ返す前に写しを取る
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, copy);
            });
          }
          return response;
        })
        .catch(() => {
          // 通信がだめなら cache へ
          return caches.match(event.request);
        })
    );
    return;
  }

  // 3. 自サイトの css・js は network first
  if (url.origin === self.location.origin && (url.pathname.endsWith('.css') || url.pathname.endsWith('.js'))) {
    event.respondWith(
      fetch(event.request, { cache: 'no-cache' })
        .then((response) => {
          if (response.status === 200 && response.type === 'basic') {
            const copy = response.clone(); // 頁へ返す前に写しを取る
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, copy);
            });
          }
          return response;
        })
        .catch(() => {
          return caches.match(event.request);
        })
    );
    return;
  }

  // 4. それ以外は cache first
  event.respondWith(
    caches.match(event.request)
      .then((response) => {
        if (response) {
          return response;
        }

        return fetch(event.request).then((response) => {
          // Only cache successful responses
          if (!response || response.status !== 200 || response.type !== 'basic') {
            return response;
          }

          const responseToCache = response.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, responseToCache);
          });

          return response;
        });
      })
  );
});
