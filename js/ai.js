// واجهة الذكاء الاصطناعي: تشغيل العامل الخلفي، ثم تركيب الوجوه المرمّمة على الصورة.

/* النموذج نفسه يُعرَّف في العامل الخلفيّ (js/ai-worker.js)، لا هنا: صفحة
   وعامل من نسختين مختلفتين لا يتفقان على وصف يتبدّل، فجُعل الوصف في طرف
   واحد. وهنا لا يُرسَل شيء إلا إذا اختار المستخدم نموذجًا آخر صراحةً عبر
   ?model=... في العنوان أو window.ADASA_MODEL_URL. */
/* نماذج بديلة يختارها من أراد بـ ?gen=…

   الافتراضي GPEN-BFR-256، وهو ما يحتمله الجوال. وGFPGAN-512 أدقّ في الوجه
   الكبير لكنه يطلب ضعف الذاكرة ونحو ثماني أضعاف الزمن — صالحٌ على حاسوب،
   قاتلٌ على سفاري في الجوال. ويبقى في المستودع ليُقاس به لا ليُفرض. */
const ALT = {
  'gfpgan512': {
    key: 'gfpgan-1.4-fp16',
    urls: [0, 1, 2, 3].map((i) => new URL(`./models/gfpgan/p${i}.bin`, location.href).href),
    bytes: 170189529,
    face: 512,
  },
};

const MODEL = (() => {
  try {
    const p = new URLSearchParams(location.search);
    const g = p.get('gen');
    if (g && ALT[g]) return ALT[g];
    const q = p.get('model') || self.ADASA_MODEL_URL;
    if (q) {
      const href = new URL(q, location.href).href;
      return { key: href, urls: [href], bytes: 0 };
    }
  } catch { /* تجاهل */ }
  return null;          // لا وصف: العامل يستعمل نموذجه الافتراضي
})();

export class FaceAI {
  constructor() {
    this.worker = null;
    this.seq = 0;
    this.pending = new Map();
    this.ready = false;
    this.loading = null;
    this.ep = null;
    this.onStage = null;      // ({text}) أو ({label, pct})
  }

  get supported() {
    return typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined';
  }

  _spawn() {
    this.worker = new Worker(new URL('./ai-worker.js', import.meta.url));
    this.worker.onmessage = (e) => {
      const d = e.data;
      if (d.type === 'stage' || d.type === 'progress') { this.onStage && this.onStage(d); return; }
      const p = this.pending.get(d.id);
      if (!p) return;
      this.pending.delete(d.id);
      d.ok ? p.resolve(d.result) : p.reject(new Error(d.error));
    };
    this.worker.onerror = (e) => {
      for (const p of this.pending.values()) p.reject(new Error(e.message || 'worker error'));
      this.pending.clear();
    };
  }

  _call(cmd, payload, transfer) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, cmd, ...payload }, transfer || []);
    });
  }

  /** يحمّل النماذج مرة واحدة. يُستدعى بأمان أكثر من مرة. */
  init() {
    if (this.ready) return Promise.resolve(this.ep);
    if (this.loading) return this.loading;
    if (!this.supported) return Promise.reject(new Error('المتصفح لا يدعم هذه الميزة'));
    if (!this.worker) this._spawn();
    this.loading = this._call('init', {})
      .then(r => { this.ready = true; this.ep = r.ep; return r.ep; })
      .catch(e => { this.loading = null; throw e; });
    return this.loading;
  }

  /** كشف الوجوه فقط — سريع (٢٢٧ ك.ب)، بلا أي تنزيل كبير. */
  async detect(bitmap, threshold = 0.6) {
    await this.init();
    const copy = await createImageBitmap(bitmap);
    return this._call('detect', { bitmap: copy, threshold }, [copy]);
  }

  /** ينزّل نموذج الترميم مسبقًا (مرة واحدة على الجهاز). */
  async loadModel() {
    await this.init();
    return this._call('load', { model: MODEL });
  }

  /** هل خُزّن النموذج على الجهاز؟ (حتى لا يبدأ تنزيل كبير بلا إذن) */
  async cached() {
    if (!this.supported) return false;
    try {
      if (!this.worker) this._spawn();
      const r = await this._call('cached', { model: MODEL });
      return r.cached;
    } catch { return false; }
  }

  /**
   * يرمّم كل وجه في الصورة ويعيد ImageBitmap جديدة.
   * يرجّع null إن لم يُعثر على وجه — فيبقى الأصل كما هو.
   */
  async enhance(bitmap, { strength = 1, threshold = 0.6, maxFaces = 4, tone = true } = {}) {
    await this.init();
    // نسخة للعامل (ImageBitmap تُنقل ولا تُنسخ)
    const copy = await createImageBitmap(bitmap);
    const r = await this._call('run', { bitmap: copy, opts: { strength, threshold, maxFaces, tone, model: MODEL } }, [copy]);
    if (!r.faces.length) return { bitmap: null, faces: 0, ms: r.ms, ep: r.ep };

    const cv = document.createElement('canvas');
    cv.width = bitmap.width;
    cv.height = bitmap.height;
    const cx = cv.getContext('2d');
    cx.drawImage(bitmap, 0, 0);

    /* مقاس الرقعة يأتي من البيانات نفسها لا من رقمٍ مكتوب هنا: النماذج تختلف
       (GPEN يُخرج ٢٥٦ وGFPGAN ٥١٢)، ورقمٌ ثابت يكسر التطبيق عند كل تبديل. */
    const side = Math.round(Math.sqrt(r.faces[0].rgba.length / 4));
    const tile = document.createElement('canvas');
    tile.width = tile.height = side;
    const tx = tile.getContext('2d');

    for (const f of r.faces) {
      tx.putImageData(new ImageData(f.rgba, side, side), 0, 0);
      const m = f.inv;
      cx.save();
      cx.setTransform(m[0], m[3], m[1], m[4], m[2], m[5]);
      cx.imageSmoothingQuality = 'high';
      cx.drawImage(tile, 0, 0);
      cx.restore();
    }
    return { bitmap: await createImageBitmap(cv), faces: r.faces.length, ms: r.ms, ep: r.ep };
  }

  dispose() {
    if (this.worker) { this.worker.terminate(); this.worker = null; }
    this.ready = false;
    this.loading = null;
  }
}
