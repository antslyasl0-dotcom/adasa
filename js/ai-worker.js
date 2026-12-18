// عامل خلفي: كشف الوجوه (YuNet) وترميمها (GFPGAN) خارج خيط الواجهة.
// يستقبل صورة، يرجّع قصاصات وجوه مرمّمة مع مصفوفة تحويل كل واحدة.

const VENDOR = new URL('../vendor/ort/', self.location).href;
importScripts(VENDOR + 'ort.min.js');

const ORT = self.ort;
ORT.env.wasm.wasmPaths = VENDOR;
ORT.env.wasm.numThreads = 1;          // يُرفع لاحقًا إن توفّر SharedArrayBuffer
ORT.env.logLevel = 'error';

const DB_NAME = 'adasa-models';
const STORE = 'chunks';
const CHUNK = 16 * 1024 * 1024;   // تخزين المتصفح يرفض الملفات الكبيرة كقطعة واحدة
const DET_SIZE = 640;

/* قالب المحاذاة القياسي (FFHQ) بمقاس ٥١٢: عين يمنى، عين يسرى، أنف، طرفا الفم.
   يُقاس إلى مقاس النموذج المستعمل، فالقالب نسبةٌ لا بكسلات. */
const TEMPLATE_512 = [
  [192.98138, 239.94708], [318.90277, 240.19366], [256.63416, 314.01935],
  [201.26117, 371.41043], [313.08905, 371.15118],
];

/* مقاس الوجه الذي يقبله النموذج الحالي. متغيّر لأن النماذج تختلف: GFPGAN
   يأخذ ٥١٢ وGPEN-BFR يأخذ ٢٥٦، والفرق بينهما في الذاكرة أضعاف. */
let FACE = 256;
let TEMPLATE = TEMPLATE_512.map(([x, y]) => [x * (FACE / 512), y * (FACE / 512)]);
let MASK = null;

function setFace(n) {
  if (n === FACE && MASK) return;
  FACE = n;
  TEMPLATE = TEMPLATE_512.map(([x, y]) => [x * (n / 512), y * (n / 512)]);
  MASK = buildMask(n);
}

let det = null, gen = null, ep = 'wasm';
let detEp = 'wasm', genEp = 'wasm';
let curModel = null;          // وصف النموذج المحمَّل، لإعادة بنائه عند التراجع
let badEp = null;             // محرّكات ثبت سقوطها على هذا الجهاز، محفوظة بين الجلسات

/* العامل يعرف نموذجه بنفسه، ولا يعتمد على أن تصفه له الصفحة.

   سبب ذلك واقعة: صفحة قديمة مع عامل جديد، فأرسلت وصفًا بالشكل القديم وسقط
   التنزيل. الآن الوصف هنا، والصفحة لا ترسل شيئًا إلا حين يختار المستخدم
   نموذجًا آخر صراحةً عبر ?model=. فأيّ نسختين تلتقيان تعملان. */
/* GPEN-BFR-256 بدل GFPGAN-512.

   السبب ليس الحجم على القرص بل الذاكرة وقت التشغيل. قياسٌ على المتصفح نفسه:

                         التنزيل   ذروة بناء الجلسة   الذروة الكلّية   الاستدلال
     GFPGAN 512 fp16     ١٧١ م.ب        ٥٨٦ م.ب        ١١٣٥ م.ب        ١٣٫٢ ث
     GPEN-BFR 256         ٨٢ م.ب        ٣٤٨ م.ب         ٤٧٣ م.ب        ٠٫٧٩ ث

   ١١٣٥ م.ب فوق ما يحتمله سفاري على الجوال، فكان يقتل اللسان ويُعيد تحميل
   الصفحة كلّما فُتحت صورة فيها وجه. والثمن أن الوجه يُرمَّم عند ٢٥٦ بكسل لا
   ٥١٢ — وهو أنعم في الوجه الكبير جدًا، لكنه يعمل. */
const GEN = {
  key: 'gpen-bfr-256',
  urls: [0, 1].map((i) => new URL(`../models/gpen/p${i}.bin`, self.location).href),
  bytes: 75792988,
  face: 256,
};

/* الصفحة لا ترسل وصفًا إلا إذا اختار المستخدم نموذجًا آخر. وأي رسالة من
   نسخة أقدم — تحمل شكلًا لا نعرفه أو لا تحمل شيئًا — تقع على النموذج
   الافتراضي بدل أن تُسقط التنزيل. */
function genModel(data) {
  const m = data && data.model;
  if (!(m && Array.isArray(m.urls) && m.urls.length)) return GEN;
  /* وصفٌ من الصفحة قد لا يذكر المقاس: الافتراض ٥١٢ وهو مقاس نماذج الترميم
     الشائعة، ومن أراد غيره ذكره. */
  return { ...m, face: m.face || 512 };
}

/* ───────────────────────── تحميل النماذج ───────────────────────── */

/* ───────────── تخزين النماذج: IndexedDB مقسّمة ───────────── */

function openDB() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

function tx(db, mode, fn) {
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    /* طلبٌ لم يجد شيئًا نتيجتُه undefined، وكان الشرط حينها يُرجع الطلبَ نفسه
       بدل اللاشيء. فمن سأل عن مفتاحٍ غائب أُعطي كائن IDBRequest، وهو لا
       يُنسَخ، فتسقط أوّلُ كتابةٍ تعتمد عليه. يُسأل عن وجود الحقل لا عن قيمته. */
    t.oncomplete = () => res(out && typeof out === 'object' && 'result' in out ? out.result : out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}

async function storeGet(db, key) {
  const meta = await tx(db, 'readonly', (s) => s.get(key + ':meta'));
  if (!meta || !meta.total) return null;
  const buf = new Uint8Array(meta.total);
  let at = 0;
  for (let i = 0; i < meta.parts; i++) {
    const part = await tx(db, 'readonly', (s) => s.get(`${key}:${i}`));
    if (!part) return null;                       // تخزين ناقص — أعِد التنزيل
    buf.set(new Uint8Array(part), at);
    at += part.byteLength;
  }
  return at === meta.total ? buf : null;
}

/* يحذف قطع نموذج ناقص حتى لا تبقى شاغلةً لحصّة التخزين. */
async function storeDrop(db, key) {
  const meta = await tx(db, 'readonly', (s) => s.get(key + ':meta'));
  const parts = (meta && meta.parts) || 64;
  await tx(db, 'readwrite', (s) => {
    for (let i = 0; i < parts; i++) s.delete(`${key}:${i}`);
    s.delete(key + ':meta');
  });
}

/* يُنزّل بلا أن يجمع الملف كلّه في الذاكرة: يملأ مخزنًا مؤقّتًا بحجم قطعة
   واحدة، يكتبه في التخزين، ثمّ يعيد استعماله. ذروة الذاكرة أثناء التنزيل
   ٣٢ م.ب مهما كبر النموذج.

   الطريقة السابقة كانت تُبقي ثلاث نسخ كاملة معًا (القطع الواردة، ثمّ المخزن
   المجمّع، ثمّ قطع التخزين) — نحو ٩٥٠ م.ب لنموذج ٣٢٤ م.ب. هذا ما كان يقتل
   لسان سفاري على الجوال في منتصف التنزيل. */
async function streamToStore(db, key, urls, label, total) {
  const pad = new Uint8Array(CHUNK);
  let fill = 0, idx = 0, got = 0;

  const flush = async () => {
    if (!fill) return;
    await tx(db, 'readwrite', (s) => s.put(pad.buffer.slice(0, fill), `${key}:${idx}`));
    idx++; fill = 0;
  };

  for (const url of urls) {
    const net = await fetch(url);
    if (!net.ok) throw new Error(`${label}: ${net.status}`);
    const reader = net.body.getReader();
    const span = total || (+net.headers.get('content-length') || 0) * urls.length;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.length;
      let off = 0;
      while (off < value.length) {
        const take = Math.min(CHUNK - fill, value.length - off);
        pad.set(value.subarray(off, off + take), fill);
        fill += take; off += take;
        if (fill === CHUNK) await flush();
      }
      if (span) post('progress', { label, pct: Math.min(1, got / span) });
    }
  }
  await flush();
  await tx(db, 'readwrite', (s) => s.put({ total: got, parts: idx, at: Date.now() }, key + ':meta'));
  return got;
}

/* المسار الأخير: بلا تخزين لا مفرّ من تجميع الملف في الذاكرة. */
async function fetchWhole(urls, label, total) {
  const pieces = [];
  let got = 0;
  for (const url of urls) {
    const net = await fetch(url);
    if (!net.ok) throw new Error(`${label}: ${net.status}`);
    const reader = net.body.getReader();
    const span = total || (+net.headers.get('content-length') || 0) * urls.length;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      pieces.push(value); got += value.length;
      if (span) post('progress', { label, pct: Math.min(1, got / span) });
    }
  }
  const buf = new Uint8Array(got);
  let at = 0;
  for (const piece of pieces) { buf.set(piece, at); at += piece.length; }
  pieces.length = 0;
  return buf;
}

async function fetchModel(model, label) {
  const { key, urls, bytes } = model;
  let db = null;
  try { db = await openDB(); } catch { /* بلا تخزين — ينزّل في كل مرة */ }

  if (db) {
    await sweepOld(db, key);
    try {
      const hit = await storeGet(db, key);
      if (hit) { post('progress', { label, pct: 1 }); return hit; }
    } catch { /* تجاهل وأعِد التنزيل */ }

    try {
      await streamToStore(db, key, urls, label, bytes);
      const saved = await storeGet(db, key);
      if (saved) return saved;
      throw new Error('تخزين ناقص');
    } catch (e) {
      try { await storeDrop(db, key); } catch { /* لا بأس */ }
      if (String(e && e.message).includes(`${label}: `)) throw e;   // الشبكة، لا التخزين
    }
  }

  return fetchWhole(urls, label, bytes);
}

/* النسخة السابقة كانت تخزّن نموذج fp32 بمفتاح عنوانه على HuggingFace.
   بعد الانتقال إلى fp16 لم يعد يُقرأ، فيبقى ٣٢٤ م.ب معلّقة في تخزين الجهاز.
   يُحذف مرّة واحدة بهدوء. */
const OLD_KEYS = [
  'https://huggingface.co/Neus/GFPGANv1.4/resolve/main/GFPGANv1.4.onnx',
  'gfpgan-1.4-fp16',   // ١٦٢ م.ب كان يُنفد ذاكرة سفاري
];
let swept = false;
/* يمسح نماذجَ لم نَعُد نستعملها من تخزين المتصفح. ويُستثنى النموذج المستعمل
   الآن: من اختار الكبير بـ ?gen= لا يُمسح من تحته فيُعاد تنزيله كل مرّة. */
async function sweepOld(db, keep) {
  if (swept) return;
  swept = true;
  for (const k of OLD_KEYS) {
    if (k === keep) continue;
    try {
      const meta = await tx(db, 'readonly', (s) => s.get(k + ':meta'));
      if (meta) await storeDrop(db, k);
    } catch { /* التنظيف اختياري */ }
  }
}

async function isCached(key) {
  try {
    const db = await openDB();
    const meta = await tx(db, 'readonly', (s) => s.get(key + ':meta'));
    return !!(meta && meta.total);
  } catch { return false; }
}

/* ذاكرة المحرّكات الساقطة.

   WebGPU قد يبني الجلسة بنجاح ثمّ يسقط عند أوّل تشغيل: يُقسّم المحرّك الرسمَ
   بين الرسوميات والمعالج، فتصل عقدةً على المعالج بمدخلٍ خاطئ الشكل. وقع هذا
   على آيفون مع GPEN: «input_shape_size == requested_shape_size was false.
   Input shape:{3,3}, requested shape:{1,1,4,4}» — نواة التمويه في StyleGAN،
   وهي ثابتة في الملف، وصلت بشكلٍ غير شكلها.

   السقوط لا يظهر إلّا وقت التشغيل، فلا سبيل إلى استباقه بفحص. فيُجرَّب مرّة،
   وإن سقط كُتب هنا أنّه لا يصلح لهذا النموذج على هذا الجهاز، ولا يُجرَّب
   ثانيةً ما دام التخزين قائمًا. */
async function badList() {
  if (badEp) return badEp;
  try {
    const db = await openDB();
    badEp = (await tx(db, 'readonly', (s) => s.get('ep:bad'))) || {};
  } catch { badEp = {}; }
  return badEp;
}

async function markBad(tag, p) {
  const m = await badList();
  if (m[tag] === p) return;
  m[tag] = p;
  try {
    const db = await openDB();
    await tx(db, 'readwrite', (s) => s.put(m, 'ep:bad'));
  } catch { /* التذكّر تحسينٌ لا شرط */ }
}

async function makeSession(bytes, tag) {
  const bad = await badList();
  const tries = [];
  if (navigator.gpu && bad[tag] !== 'webgpu') tries.push('webgpu');
  tries.push('wasm');
  let last;
  for (const p of tries) {
    try {
      const s = await ORT.InferenceSession.create(bytes, {
        executionProviders: [p],
        graphOptimizationLevel: 'all',
      });
      ep = p;
      return { session: s, ep: p };
    } catch (e) { last = e; }
  }
  throw last;
}

// الكاشف وحده: ٢٢٧ ك.ب محليًا، يُحمَّل دائمًا
async function initDet() {
  if (det) return;
  if (self.crossOriginIsolated) {
    ORT.env.wasm.numThreads = Math.min(4, navigator.hardwareConcurrency || 1);
  }
  const url = new URL('../models/yunet.onnx', self.location).href;
  const made = await makeSession(await fetchModel({ key: url, urls: [url], bytes: 0 }, 'det'), 'det:yunet');
  det = made.session;
  detEp = made.ep;
}

// نموذج الترميم: كبير، يُحمَّل عند الطلب فقط
async function initGen(model) {
  if (gen) return;
  post('stage', { text: 'تنزيل نموذج ترميم الوجوه' });
  /* بايتات النموذج في متغيّر يُفرَّغ فور انتهاء المحرّك من نسخها إلى ذاكرته:
     يبقى في الذروة نسختان لا ثلاث. */
  let bytes = await fetchModel(model, 'gen');
  post('stage', { text: 'تهيئة النموذج' });
  try {
    const made = await makeSession(bytes, 'gen:' + model.key);
    gen = made.session;
    genEp = made.ep;
    curModel = model;
  } finally {
    bytes = null;
  }
}

/* تشغيلٌ يتراجع. إن سقط على WebGPU بُنيت الجلسة من جديد على wasm — والنموذج
   في التخزين فلا تنزيل — وأُعيدت المحاولة مرّة واحدة. ما بعدها يذهب مباشرةً
   إلى wasm لأنّ السقوط صار مكتوبًا. */
async function genRun(feeds) {
  try {
    return await gen.run(feeds);
  } catch (err) {
    if (genEp !== 'webgpu' || !curModel) throw err;
    await markBad('gen:' + curModel.key, 'webgpu');
    post('stage', { text: 'تعذّر تسريع الرسوميات — إعادة المحاولة' });
    const model = curModel;
    try { await gen.release(); } catch { /* قد لا يدعمها المحرّك */ }
    gen = null;
    await initGen(model);
    return await gen.run(feeds);
  }
}

async function detRun(feeds) {
  try {
    return await det.run(feeds);
  } catch (err) {
    if (detEp !== 'webgpu') throw err;
    await markBad('det:yunet', 'webgpu');
    try { await det.release(); } catch { /* قد لا يدعمها المحرّك */ }
    det = null;
    await initDet();
    return await det.run(feeds);
  }
}

/* ───────────────────────── كشف الوجوه ───────────────────────── */

function decode(out, scale, thr) {
  const faces = [];
  for (const stride of [8, 16, 32]) {
    const cls = out[`cls_${stride}`].data;
    const obj = out[`obj_${stride}`].data;
    const box = out[`bbox_${stride}`].data;
    const kps = out[`kps_${stride}`].data;
    const cols = DET_SIZE / stride;
    for (let i = 0; i < cls.length; i++) {
      const sc = Math.sqrt(Math.max(0, Math.min(1, cls[i])) * Math.max(0, Math.min(1, obj[i])));
      if (sc <= thr) continue;
      const r = (i / cols) | 0, c = i % cols;
      const cx = (c + box[i * 4]) * stride, cy = (r + box[i * 4 + 1]) * stride;
      const w = Math.exp(box[i * 4 + 2]) * stride, h = Math.exp(box[i * 4 + 3]) * stride;
      const lm = [];
      for (let k = 0; k < 5; k++) {
        lm.push([(c + kps[i * 10 + 2 * k]) * stride / scale, (r + kps[i * 10 + 2 * k + 1]) * stride / scale]);
      }
      faces.push({ score: sc, box: [(cx - w / 2) / scale, (cy - h / 2) / scale, w / scale, h / scale], lm });
    }
  }
  faces.sort((a, b) => b.score - a.score);
  const keep = [];
  for (const f of faces) if (keep.every(k => iou(f.box, k.box) < 0.3)) keep.push(f);
  return keep;
}

function iou(a, b) {
  const ix = Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]));
  const iy = Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));
  const i = ix * iy;
  return i / (a[2] * a[3] + b[2] * b[3] - i + 1e-9);
}

async function detect(bmp, thr) {
  const scale = DET_SIZE / Math.max(bmp.width, bmp.height);
  const cv = new OffscreenCanvas(DET_SIZE, DET_SIZE);
  const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.fillStyle = '#000';
  cx.fillRect(0, 0, DET_SIZE, DET_SIZE);
  cx.drawImage(bmp, 0, 0, Math.round(bmp.width * scale), Math.round(bmp.height * scale));
  const px = cx.getImageData(0, 0, DET_SIZE, DET_SIZE).data;
  const N = DET_SIZE * DET_SIZE;
  const t = new Float32Array(3 * N);
  for (let i = 0; i < N; i++) {           // BGR، بدون تطبيع
    t[i] = px[i * 4 + 2];
    t[N + i] = px[i * 4 + 1];
    t[2 * N + i] = px[i * 4];
  }
  const out = await detRun({ input: new ORT.Tensor('float32', t, [1, 3, DET_SIZE, DET_SIZE]) });
  return decode(out, scale, thr);
}

/* ───────────────────────── المحاذاة ───────────────────────── */

// تحويل تشابه (دوران + تكبير + إزاحة) يطابق المعالم بالقالب — صيغة مغلقة
function similarity(src, dst) {
  const n = src.length;
  let sx = 0, sy = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) { sx += src[i][0]; sy += src[i][1]; dx += dst[i][0]; dy += dst[i][1]; }
  sx /= n; sy /= n; dx /= n; dy /= n;
  let a = 0, b = 0, d = 0;
  for (let i = 0; i < n; i++) {
    const px = src[i][0] - sx, py = src[i][1] - sy;
    const qx = dst[i][0] - dx, qy = dst[i][1] - dy;
    a += px * qx + py * qy;
    b += px * qy - py * qx;
    d += px * px + py * py;
  }
  const c = a / d, s = b / d;
  return [c, -s, dx - (c * sx - s * sy), s, c, dy - (s * sx + c * sy)];
}

function invert(m) {
  const det2 = m[0] * m[4] - m[1] * m[3];
  const i0 = m[4] / det2, i1 = -m[1] / det2, i3 = -m[3] / det2, i4 = m[0] / det2;
  return [i0, i1, -(i0 * m[2] + i1 * m[5]), i3, i4, -(i3 * m[2] + i4 * m[5])];
}

/* ───────────────────────── الترميم ───────────────────────── */

/* قناع ناعم الأطراف في فضاء الوجه المحاذى. المقادير نسبة من المقاس حتى
   تبقى الحافة بالنعومة نفسها في ٢٥٦ وفي ٥١٢. */
function buildMask(n) {
  const m = new Float32Array(n * n);
  const inset = n * (14 / 512), feather = n * (42 / 512);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const d = Math.min(x - inset, y - inset, n - 1 - inset - x, n - 1 - inset - y);
      m[y * n + x] = Math.max(0, Math.min(1, d / feather));
    }
  }
  return m;
}

// يطابق متوسط وانحراف كل قناة بالأصل حتى لا تختلف البشرة عن الرقبة
function matchTone(out, src) {
  const N = FACE * FACE;
  let sw = 0;
  for (let i = 0; i < N; i++) sw += MASK[i];
  sw += 1e-6;
  for (let c = 0; c < 3; c++) {
    let mn = 0, mo = 0;
    for (let i = 0; i < N; i++) { mn += out[c * N + i] * MASK[i]; mo += src[c * N + i] * MASK[i]; }
    mn /= sw; mo /= sw;
    let vn = 0, vo = 0;
    for (let i = 0; i < N; i++) {
      vn += (out[c * N + i] - mn) ** 2 * MASK[i];
      vo += (src[c * N + i] - mo) ** 2 * MASK[i];
    }
    const k = Math.max(0.7, Math.min(1.4, Math.sqrt(vo / sw) / (Math.sqrt(vn / sw) + 1e-6)));
    for (let i = 0; i < N; i++) {
      out[c * N + i] = Math.max(0, Math.min(1, (out[c * N + i] - mn) * k + mo));
    }
  }
}

async function run(bmp, opts) {
  const t0 = performance.now();
  await initDet();
  const faces = await detect(bmp, opts.threshold ?? 0.6);
  if (!faces.length) return { faces: [], ms: Math.round(performance.now() - t0), ep };
  const model = genModel(opts);
  setFace(model.face || 512);
  await initGen(model);

  const cv = new OffscreenCanvas(FACE, FACE);
  const cx = cv.getContext('2d', { willReadFrequently: true });
  const N = FACE * FACE;
  const results = [];
  const limit = Math.min(faces.length, opts.maxFaces ?? 4);

  for (let f = 0; f < limit; f++) {
    post('stage', { text: `ترميم الوجه ${f + 1} من ${limit}` });
    const M = similarity(faces[f].lm, TEMPLATE);
    /* كم يُصغَّر الوجه ليدخل النموذج. أقلّ من واحد يعني أن الأصل أكبر ممّا
       يُخرجه النموذج — فليس عنده ما يضيفه، وإلصاق خرجه كاملًا يمحو تفاصيل
       موجودة. قياس على وجه ٨١٠ بكسل: حدّة منطقة العين تهوي من ٩٩ إلى ٣٫٤.
       فتُخفَّض المزجة بقدر ما يَفضُل الأصل على النموذج. */
    const fit = Math.sqrt(M[0] * M[0] + M[3] * M[3]);
    cx.setTransform(M[0], M[3], M[1], M[4], M[2], M[5]);
    cx.clearRect(0, 0, FACE, FACE);
    cx.drawImage(bmp, 0, 0);
    cx.setTransform(1, 0, 0, 1, 0, 0);

    const px = cx.getImageData(0, 0, FACE, FACE).data;
    const src = new Float32Array(3 * N);
    const inp = new Float32Array(3 * N);
    for (let i = 0; i < N; i++) {
      for (let c = 0; c < 3; c++) {
        const v = px[i * 4 + c] / 255;
        src[c * N + i] = v;
        inp[c * N + i] = (v - 0.5) / 0.5;
      }
    }
    const o = await genRun({ input: new ORT.Tensor('float32', inp, [1, 3, FACE, FACE]) });
    const raw = o[gen.outputNames[0]].data;
    const out = new Float32Array(3 * N);
    for (let i = 0; i < 3 * N; i++) out[i] = Math.max(0, Math.min(1, raw[i] * 0.5 + 0.5));

    if (opts.tone !== false) matchTone(out, src);

    /* المزج في الشفافية لا في اللون.

       كان يُمزج هنا: `src*(1-k) + out*k`. وكلاهما في مساحة ٢٥٦، أي أن الأصل
       فقد تفاصيله قبل أن يُمزج — فمهما خُفّضت k بقي الناتج مهروسًا. الآن
       تخرج الرقعة نقيّة، وتُحمل k في قناة ألفا، فيتولّى المزجَ المتصفحُ فوق
       الصورة بدقّتها الكاملة: ما يَفضُل من الأصل يَفضُل بتفاصيله. */
    const k = (opts.strength ?? 1) * Math.min(1, Math.max(0.35, fit));
    const rgba = new Uint8ClampedArray(N * 4);
    for (let i = 0; i < N; i++) {
      for (let c = 0; c < 3; c++) rgba[i * 4 + c] = Math.round(out[c * N + i] * 255);
      rgba[i * 4 + 3] = Math.round(MASK[i] * k * 255);
    }
    results.push({ rgba, inv: invert(M), score: faces[f].score, box: faces[f].box, fit, k });
  }
  return { faces: results, ms: Math.round(performance.now() - t0), ep, found: faces.length };
}

/* ───────────────────────── الرسائل ───────────────────────── */

function post(type, data) { self.postMessage({ type, ...data }); }

self.onmessage = async (e) => {
  const { id, cmd } = e.data;
  try {
    if (cmd === 'init') {
      await initDet();
      self.postMessage({ id, ok: true, result: { ep, ready: true } });
    } else if (cmd === 'cached') {
      self.postMessage({ id, ok: true, result: { cached: await isCached(genModel(e.data).key) } });
    } else if (cmd === 'load') {
      await initDet();
      await initGen(genModel(e.data));
      self.postMessage({ id, ok: true, result: { ep, ready: true } });
    } else if (cmd === 'detect') {
      await initDet();
      const f = await detect(e.data.bitmap, e.data.threshold ?? 0.6);
      self.postMessage({ id, ok: true, result: { count: f.length, faces: f.map(x => ({ score: x.score, box: x.box })) } });
    } else if (cmd === 'forget') {
      /* يُطلق النموذج من الذاكرة ثمّ يمحو قطعه من التخزين: ٧٢ م.ب ترجع
         إلى الجهاز. التنزيل يعود عند أوّل طلبٍ بعدها. */
      const m = genModel(e.data);
      if (gen) { try { await gen.release(); } catch { /* قد لا تُدعم */ } gen = null; }
      curModel = null;
      const db = await openDB();
      await storeDrop(db, m.key);
      self.postMessage({ id, ok: true, result: { forgotten: true } });
    } else if (cmd === 'run') {
      const r = await run(e.data.bitmap, e.data.opts || {});
      self.postMessage({ id, ok: true, result: r }, r.faces.map(f => f.rgba.buffer));
    }
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err && err.message || err) });
  }
};
