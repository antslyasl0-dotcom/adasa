/* عدسة — عامل الخدمة.
   مهمّتان: العمل بلا إنترنت، وإضافة ترويسات العزل (COOP/COEP) حتى يتمكّن
   نموذج الذكاء الاصطناعي من استعمال أكثر من نواة. GitHub Pages لا يرسل هذه
   الترويسات، فنضيفها هنا — وهذا ما يجعل المعالجة ٣ أضعاف أسرع. */

const V = 'adasa-v17';
const KEEP = (k) => k === V || k.startsWith('adasa-models');
const FILES = [
  './', './index.html', './css/app.css', './manifest.webmanifest',
  './js/app.js', './js/gl.js', './js/shader.js', './js/params.js', './js/faces.js', './js/settings.js',
  './js/presets.js', './js/analyze.js', './js/ai.js',
  './js/crop.js', './js/exif.js', './js/history.js', './js/taste.js',
  './js/cropui.js', './js/recipe.js', './js/claude.js',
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

/* مهلة قصيرة: لا ننتظر شبكةً بطيئة أكثر من لحظات قبل اللجوء للذاكرة. */
function withTimeout(p, ms) {
  return Promise.race([
    p,
    new Promise((_, rej) => setTimeout(() => rej(new Error('بطيئة')), ms)),
  ]);
}

/* ملفات التطبيق: الشبكة أوّلًا، والذاكرة احتياطًا.

   سببها واقعة حقيقية: صفحة قديمة من ذاكرة عامل قديم، مع عامل خلفيّ جديد
   جلبه عامل خدمة أحدث استولى في الأثناء — فأرسلت الصفحة رسالةً بلغةٍ لم
   يعد الطرف الآخر يفهمها، وسقط التنزيل بـ Cannot destructure.

   كانت إعادة التحميل عند تبدّل عامل الخدمة تُخفي هذا، وقد حُذفت لأنها كانت
   تُضيع صورة المستخدم. فالعلاج الصحيح ليس إعادتها، بل ضمان أن تأتي ملفات
   الزيارة الواحدة كلّها من نشرةٍ واحدة: الشبكة أوّلًا. وبلا إنترنت تعود
   الذاكرة كما كانت، والتطبيق صغير فالفرق غير محسوس. */
async function handle(req) {
  const u = new URL(req.url);
  const mine = u.origin === location.origin;
  const isModel = u.pathname.includes('/models/');

  if (mine && !isModel) {
    try {
      const fresh = await withTimeout(fetch(req), 4000);
      if (fresh && fresh.ok) {
        const cp = fresh.clone();
        caches.open(V).then((c) => c.put(req, cp)).catch(() => {});
        return isolate(fresh);
      }
    } catch { /* بلا شبكة أو بطيئة — إلى الذاكرة */ }
    const hit = await caches.match(req);
    if (hit) return isolate(hit);
    if (req.mode === 'navigate') {
      const fallback = await caches.match('./index.html');
      if (fallback) return isolate(fallback);
    }
    return Response.error();
  }

  /* أجزاء النموذج وما كان من خارج الموقع: الذاكرة أوّلًا، ولا تُخزَّن أجزاء
     النموذج هنا أبدًا — فهي في IndexedDB، ونسختان على القرص تضاعف الضغط. */
  const hit = await caches.match(req);
  if (hit) return isolate(hit);
  try {
    return isolate(await fetch(req));
  } catch {
    return Response.error();
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  if (req.cache === 'only-if-cached' && req.mode !== 'same-origin') return;
  e.respondWith(handle(req));
});
