/* واجهة رفع الدقة: تدير العامل، وتحمّل المحرك والنموذج عند أول طلب فقط.
   النموذج ٧ ميغابايت والمحرك ١٥ — لا يُنزَّلان إلا إذا شغّلتَ الميزة،
   ثم يبقيان في ذاكرة المتصفح فلا يُنزَّلان ثانية. */

const ORT_URL = 'vendor/ort/ort.wasm.min.js';
const WASM_DIR = 'vendor/ort/';
const MODEL_URL = 'models/swin2sr-x2.onnx';

export class Upscaler {
  constructor() {
    this.worker = null;
    this.ready = false;
    this.busy = false;
    this.threads = 1;
  }

  static supported() {
    return typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined';
  }

  /* تقدير حجم التنزيل أول مرة */
  static async cached() {
    if (!('caches' in self)) return false;
    try {
      const c = await caches.open('adasa-models');
      return !!(await c.match(MODEL_URL));
    } catch { return false; }
  }

  async init(onStatus) {
    if (this.ready) return;
    if (this._initing) return this._initing;
    this._initing = new Promise((res, rej) => {
      const w = new Worker('js/sr-worker.js');
      this.worker = w;
      w.onerror = (e) => rej(new Error('تعذّر تشغيل العامل: ' + e.message));
      w.onmessage = (e) => {
        const d = e.data;
        if (d.type === 'ready') {
          this.ready = true; this.threads = d.threads;
          onStatus && onStatus({ phase: 'ready', ms: d.ms, threads: d.threads });
          res();
        } else if (d.type === 'error' && !this.ready) {
          rej(new Error(d.message));
        }
      };
      onStatus && onStatus({ phase: 'loading' });
      w.postMessage({
        type: 'init', ortUrl: new URL(ORT_URL, location.href).href,
        wasmDir: new URL(WASM_DIR, location.href).href,
        modelUrl: new URL(MODEL_URL, location.href).href,
        cores: navigator.hardwareConcurrency || 2,
      });
    });
    try { await this._initing; } finally { this._initing = null; }
  }

  /* يأخذ ImageData ويعيد ImageData بضعف الأبعاد */
  async upscale(imageData, onProgress) {
    await this.init();
    if (this.busy) throw new Error('رفع الدقة قيد التشغيل');
    this.busy = true;
    try {
      return await new Promise((res, rej) => {
        const w = this.worker;
        w.onmessage = (e) => {
          const d = e.data;
          if (d.type === 'progress') onProgress && onProgress(d.done / d.total);
          else if (d.type === 'done') res(new ImageData(new Uint8ClampedArray(d.rgba), d.w, d.h));
          else if (d.type === 'error') rej(new Error(d.message));
        };
        const buf = imageData.data.buffer.slice(0);
        w.postMessage({
          type: 'run', rgba: buf, w: imageData.width, h: imageData.height,
          tile: 256, overlap: 16,
        }, [buf]);
      });
    } finally { this.busy = false; }
  }

  dispose() {
    if (this.worker) this.worker.terminate();
    this.worker = null; this.ready = false;
  }
}
