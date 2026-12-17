// واجهة الذكاء الاصطناعي: تشغيل العامل الخلفي، ثم تركيب الوجوه المرمّمة على الصورة.

/* النموذج مستضاف في المستودع نفسه بدقّة نصفية (fp16): نصف حجم الأصل
   بالجودة نفسها (فرق غير مرئيّ، ٦١٫٨ dB). الحجم هو ما يهمّ: نسخة fp32
   كانت تبلغ بالذاكرة ذروةً تقتل لسان سفاري على الجوال في منتصف التنزيل.

   مقسّم إلى أربعة أجزاء لأن GitHub لا يقبل ملفًا أكبر من ١٠٠ م.ب، ولأن
   انقطاع الشبكة على الجوال يُضيع جزءًا واحدًا لا التنزيل كلّه.

   ويمكن توجيهه إلى نسخة أخرى عبر ?model=... في العنوان أو
   window.ADASA_MODEL_URL — عندها يُؤخذ العنوان ملفًا واحدًا. */
const MODEL = (() => {
  const one = (u) => ({ key: u, urls: [new URL(u, location.href).href], bytes: 0 });
  try {
    const q = new URLSearchParams(location.search).get('model');
    if (q) return one(q);
    if (self.ADASA_MODEL_URL) return one(self.ADASA_MODEL_URL);
  } catch { /* تجاهل */ }
  const base = new URL('../models/gfpgan/', import.meta.url).href;
  return {
    key: 'gfpgan-1.4-fp16',          // مفتاح التخزين: ثابت لا يتبع العنوان
    urls: [0, 1, 2, 3].map((i) => `${base}p${i}.bin`),
    bytes: 170189529,
  };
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

    const tile = document.createElement('canvas');
    tile.width = tile.height = 512;
    const tx = tile.getContext('2d');

    for (const f of r.faces) {
      tx.putImageData(new ImageData(f.rgba, 512, 512), 0, 0);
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
