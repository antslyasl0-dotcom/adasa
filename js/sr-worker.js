/* عامل رفع الدقة: يشتغل في خيط منفصل حتى لا تتجمّد الواجهة.
   سكربت كلاسيكي لا وحدة — لأن محرك ONNX يُحمَّل بـ importScripts. */
let session = null, ort = null;

function post(m, t) { self.postMessage(m, t || []); }

self.onmessage = async (e) => {
  const d = e.data;
  try {
    if (d.type === 'init') return await init(d);
    if (d.type === 'run') return await run(d);
  } catch (err) {
    post({ type: 'error', message: String(err && err.message || err) });
  }
};

async function init(d) {
  self.importScripts(d.ortUrl);
  ort = self.ort;
  ort.env.wasm.wasmPaths = d.wasmDir;
  ort.env.wasm.simd = true;
  // الخيوط تحتاج SharedArrayBuffer، وهو لا يتوفّر إلا بترويسات COOP/COEP
  ort.env.wasm.numThreads = (typeof SharedArrayBuffer !== 'undefined')
    ? Math.min(4, Math.max(1, d.cores || 1)) : 1;
  ort.env.logLevel = 'error';
  const t0 = Date.now();
  session = await ort.InferenceSession.create(d.modelUrl, { executionProviders: ['wasm'] });
  post({ type: 'ready', ms: Date.now() - t0, threads: ort.env.wasm.numThreads });
}

/* تمريرة واحدة على مربّع */
async function tile(rgba, W, H, sx, sy, tw, th) {
  const n = tw * th;
  const f = new Float32Array(3 * n);
  for (let y = 0; y < th; y++) {
    const srcY = Math.min(H - 1, sy + y);
    for (let x = 0; x < tw; x++) {
      const srcX = Math.min(W - 1, sx + x);
      const p = (srcY * W + srcX) * 4, i = y * tw + x;
      f[i] = rgba[p] / 255;
      f[n + i] = rgba[p + 1] / 255;
      f[2 * n + i] = rgba[p + 2] / 255;
    }
  }
  const r = await session.run({ pixel_values: new ort.Tensor('float32', f, [1, 3, th, tw]) });
  const o = r.reconstruction;
  return { data: o.data, w: o.dims[3], h: o.dims[2] };
}

async function run(d) {
  const rgba = new Uint8Array(d.rgba);
  const W = d.w, H = d.h;
  const T = d.tile || 256, OV = d.overlap || 16;       // تراكب يمنع ظهور خيوط
  const step = T - OV * 2;
  const cols = Math.max(1, Math.ceil((W - OV * 2) / step));
  const rows = Math.max(1, Math.ceil((H - OV * 2) / step));
  const total = cols * rows;
  const OWv = W * 2, OHv = H * 2;
  const out = new Uint8ClampedArray(OWv * OHv * 4);
  let done = 0;

  for (let ry = 0; ry < rows; ry++) {
    for (let cx = 0; cx < cols; cx++) {
      const sx = Math.max(0, Math.min(W - T, cx * step - OV));
      const sy = Math.max(0, Math.min(H - T, ry * step - OV));
      const tw = Math.min(T, W - sx), th = Math.min(T, H - sy);
      const t8 = (v) => Math.max(8, v - (v % 8));       // النموذج يطلب مضاعفات ٨
      const uw = Math.min(tw, t8(tw)), uh = Math.min(th, t8(th));
      const res = await tile(rgba, W, H, sx, sy, uw, uh);
      const n2 = res.w * res.h;
      // ننسخ القلب فقط (بلا حافة التراكب) إلا عند أطراف الصورة
      const mL = sx === 0 ? 0 : OV, mT = sy === 0 ? 0 : OV;
      const mR = sx + uw >= W ? 0 : OV, mB = sy + uh >= H ? 0 : OV;
      for (let y = mT * 2; y < (uh - mB) * 2; y++) {
        const oy = sy * 2 + y;
        if (oy >= OHv) break;
        for (let x = mL * 2; x < (uw - mR) * 2; x++) {
          const ox = sx * 2 + x;
          if (ox >= OWv) break;
          const i = y * res.w + x, q = (oy * OWv + ox) * 4;
          out[q] = res.data[i] * 255;
          out[q + 1] = res.data[n2 + i] * 255;
          out[q + 2] = res.data[2 * n2 + i] * 255;
          out[q + 3] = 255;
        }
      }
      done++;
      post({ type: 'progress', done, total });
    }
  }
  const buf = out.buffer;
  post({ type: 'done', rgba: buf, w: OWv, h: OHv }, [buf]);
}
