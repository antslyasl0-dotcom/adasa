// واجهة الذكاء الاصطناعي: تشغيل العامل الخلفي، ثم تركيب الوجوه المرمّمة على الصورة.

/* النموذج نفسه يُعرَّف في العامل الخلفيّ (js/ai-worker.js)، لا هنا: صفحة
   وعامل من نسختين مختلفتين لا يتفقان على وصف يتبدّل، فجُعل الوصف في طرف
   واحد. وهنا لا يُرسَل شيء إلا إذا اختار المستخدم نموذجًا آخر صراحةً عبر
   ?model=... في العنوان أو window.ADASA_MODEL_URL. */
/* نموذجٌ آخر، للاختبار وحده.

   كان هنا بابٌ ثانٍ: ?gen=gfpgan512 يُنزّل GFPGAN-512 من المستودع. وقد
   أُغلق لسببين: النموذج ١٦٢ م.ب كان يرقد في المستودع ولا يُطلب، وقياسُ
   ذروته ٢١٥٦ م.ب — أي الحافّة نفسها التي كان سفاري يقتل اللسان عندها.
   فكان بابًا موثَّقًا يؤدّي إلى الانهيار الذي خرجنا منه.

   ويبقى ?model= لتجربة نموذجٍ أثناء التطوير، ومقصورًا على ملفّات الموقع
   نفسه: عنوانٌ خارجيّ في رابطٍ يُرسَل إليك كان يجعل التطبيق يُنزّل ما لا
   تعرف على حسابك. */
const MODEL = (() => {
  try {
    const q = new URLSearchParams(location.search).get('model') || self.ADASA_MODEL_URL;
    if (!q) return null;
    const u = new URL(q, location.href);
    if (u.origin !== location.origin) return null;
    return { key: u.href, urls: [u.href], bytes: 0 };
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
    this._cache = null;       // آخر رقعاتٍ مرمّمة، لتُركَّب بقوّةٍ أخرى بلا تشغيل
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
  /* الرقعة تُحسب مرّة، والقوّة تُركَّب.

     كانت كلّ لمسةٍ لمنزلق القوّة تُعيد الكشفَ والاستدلال كاملين — ثانيتان
     هنا، وأضعافها على الجوال — وذلك بلا سبب منذ صار المزج في قناة الشفافية:
     القوّة لم تعد تدخل في حساب النموذج، بل هي ضربٌ في شفافية الرقعة. فتُطلب
     الرقعة بقوّةٍ كاملة وتُخزَّن، ثمّ تُركَّب بأيّ قوّةٍ بلا تشغيل. أربع
     رقعات ٢٥٦×٢٥٦ تشغل نحو ميغابايت، فالثمن لا يُذكر. */
  _fresh(bitmap, o) {
    const c = this._cache;
    return !!c && c.src === bitmap && c.threshold === o.threshold
      && c.maxFaces === o.maxFaces && c.tone === o.tone;
  }

  /* يمحو النموذج المخزَّن ويُفرغ ما في الذاكرة. */
  async forget() {
    this._cache = null;
    if (!this.worker) this._spawn();
    return this._call('forget', { model: MODEL });
  }

  async enhance(bitmap, { strength = 1, threshold = 0.6, maxFaces = 4, tone = true } = {}) {
    await this.init();
    let r;
    if (this._fresh(bitmap, { threshold, maxFaces, tone })) {
      r = this._cache.r;
    } else {
      // نسخة للعامل (ImageBitmap تُنقل ولا تُنسخ)
      const copy = await createImageBitmap(bitmap);
      /* القوّة واحدٌ دائمًا في العامل: الشفافية تخرج كاملة وتُخفَّض هنا. */
      r = await this._call('run', { bitmap: copy, opts: { strength: 1, threshold, maxFaces, tone, model: MODEL } }, [copy]);
      this._cache = { src: bitmap, threshold, maxFaces, tone, r };
    }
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

    const amt = Math.max(0, Math.min(1, strength));
    for (const f of r.faces) {
      /* ImageData تُكتب كما هي بلا احترام globalAlpha، فالقوّة تُطبَّق عند
         رسم الرقعة لا عند كتابتها. */
      tx.putImageData(new ImageData(f.rgba, side, side), 0, 0);
      const m = f.inv;
      cx.save();
      cx.globalAlpha = amt;
      cx.setTransform(m[0], m[3], m[1], m[4], m[2], m[5]);
      cx.imageSmoothingQuality = 'high';
      cx.drawImage(tile, 0, 0);
      cx.restore();
    }
    /* اللوحة نفسها تُرجَع، لا نسخةٌ منها.

       كان يُبنى منها ImageBitmap، فتبقى نسختان كاملتان من صورةٍ قد تبلغ
       ٢٤ ميغابكسل — نحو ١٠٠ م.ب تُنفق بلا فائدة. وكلّ ما بعدها (القصّ،
       الرفع إلى المعالج الرسومي) يقبل اللوحة كما يقبل الصورة. */
    /* أصغر نسبة ملاءمة: كم صُغِّر أكبر وجهٍ ليدخل النموذج. أقلّ من واحد
       يعني أن الأصل أدقّ ممّا يُخرجه النموذج، فيُقال للمستخدم. */
    const fit = Math.min(...r.faces.map((f) => f.fit || 1));
    return { bitmap: cv, faces: r.faces.length, fit, ms: r.ms, ep: r.ep };
  }

  dispose() {
    if (this.worker) { this.worker.terminate(); this.worker = null; }
    this.ready = false;
    this.loading = null;
  }
}
