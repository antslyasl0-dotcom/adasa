/* عدسة — عامل الخدمة.
   مهمّتان: العمل بلا إنترنت، وإضافة ترويسات العزل (COOP/COEP) حتى يتمكّن
   نموذج الذكاء الاصطناعي من استعمال أكثر من نواة. GitHub Pages لا يرسل هذه
   الترويسات، فنضيفها هنا — وهذا ما يجعل المعالجة ٣ أضعاف أسرع. */

const V = 'adasa-v9';
const KEEP = (k) => k === V || k.startsWith('adasa-models');
const FILES = [
  './', './index.html', './css/app.css', './manifest.webmanifest',
  './js/app.js', './js/gl.js', './js/shader.js', './js/params.js',
  './js/presets.js', './js/analyze.js', './js/ai.js',
  './js/crop.js', './js/exif.js', './js/history.js', './js/taste.js',
  './js/cropui.js',
  './js/tilt.js', './js/ai-worker.js',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-180.png', './icons/icon-maskable.png',
];

/* skipWaiting يُبقي الإصلاحات تصل سريعًا. ما كان يُفسد التجربة ليس هو،
   بل سطر location.reload() في الصفحة: كان يستجيب لـ controllerchange
   فتُعيد الصفحة تحميل نفسها — وربّما والمستخدم داخل معرض الصور، فتضيع
   صورته ويعود إلى البداية. حُذف ذلك السطر، فلم يبقَ للاستيلاء أثر مرئيّ. */
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(V).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((k) => Promise.all(k.filter((x) => !KEEP(x)).map((x) => caches.delete(x))))
      .then(() => self.clients.claim()),
  );
});

/* تضيف ترويسات العزل دون المساس بالمحتوى */
function isolate(res) {
  if (!res || res.status === 0 || res.type === 'opaque') return res;
  const h = new Headers(res.headers);
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Cross-Origin-Embedder-Policy', 'require-corp');
  h.set('Cross-Origin-Resource-Policy', 'cross-origin');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

async function handle(req) {
  const hit = await caches.match(req);
  if (hit) return isolate(hit);
  let res;
  try {
    res = await fetch(req);
  } catch {
    if (req.mode === 'navigate') {
      const fallback = await caches.match('./index.html');
      if (fallback) return isolate(fallback);
    }
    return Response.error();
  }
  /* أجزاء النموذج تُحفظ في IndexedDB وحدها. لو خزّنها العامل أيضًا لصار
     على القرص نسختان (٣٤٠ م.ب) ولتضاعف الضغط على الذاكرة أثناء التنزيل. */
  const u = new URL(req.url);
  if (res.ok && u.origin === location.origin && !u.pathname.includes('/models/')) {
    const cp = res.clone();
    caches.open(V).then((c) => c.put(req, cp)).catch(() => {});
  }
  return isolate(res);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  if (req.cache === 'only-if-cached' && req.mode !== 'same-origin') return;
  e.respondWith(handle(req));
});
