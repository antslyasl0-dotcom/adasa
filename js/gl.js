/* محرك WebGL2: يرفع الصورة مرة واحدة، ويعيد رسمها بكل التعديلات في تمريرة واحدة */
import { VERT, BLUR, MAIN, RL } from './shader.js';

const BAND_KEYS = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta'];

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    throw new Error('شيدر: ' + gl.getShaderInfoLog(sh));
  }
  return sh;
}

function program(gl, vs, fs) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.bindAttribLocation(p, 0, 'aPos');
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error('ربط: ' + gl.getProgramInfoLog(p));
  }
  return p;
}

export class Engine {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', {
      alpha: false, antialias: false, depth: false, stencil: false,
      premultipliedAlpha: false, preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('المتصفح لا يدعم WebGL2');
    this.gl = gl;
    this.canvas = canvas;
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);

    this.pMain = program(gl, VERT, MAIN);
    this.pBlur = program(gl, VERT, BLUR);
    this.pRL = program(gl, VERT, RL);

    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.vao = vao;

    this.texSrc = null;
    this.texOrig = null;   // الأصل قبل ترميم الوجوه (للمقارنة)
    this.curveTex = this.makeTex(256, 1);
    this.blurTexel = [1 / 768, 1 / 768];
    this.blurA = this.makeTarget(1, 1);
    this.blurB = this.makeTarget(1, 1);
    // النسبة في ريتشاردسون–لوسي تتجاوز ١، فنسيج ٨ بتات يقصّها وينفجر الحساب
    this.floatOK = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
    this.rl = [0,1,2,3,4].map(() => this.makeTarget(1, 1, this.floatOK));   // O · E0 · E1 · T1 · T2
    this.uloc = new Map();
    // قناع موازنة الوجوه، وبديلٌ محايد بحجم بكسل حتى لا يتفرّع الشيدر
    this.faceTex = null;
    this.faceNull = this.makeTex(1, 1, new Uint8Array([128, 128, 128, 0]));
  }

  makeTex(w, h, data = null, float = false) {
    const gl = this.gl;
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    if (float) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  makeTarget(w, h, float = false) {
    const gl = this.gl;
    const tex = this.makeTex(w, h, null, float);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fb, w, h, float };
  }

  resizeTarget(t, w, h) {
    if (t.w === w && t.h === h) return t;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    if (t.float) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    t.w = w; t.h = h;
    return t;
  }

  /* موضع المتغيّر يخصّ برنامجه، فالمفتاح هو البرنامج نفسه لا بادئةٌ تصفه.

     كان المفتاح نصًّا: `'m:'` للبرنامج الرئيس و`'b:'` لما سواه. والبرامج
     ثلاثة لا اثنان، فتقاسم التمويهُ وفكُّ الالتفاف البادئةَ نفسها، وفيهما
     معًا متغيّر اسمه uDir. فمن سأل أوّلًا ملك المفتاح، ثمّ أُعطي الآخرُ
     موضعًا من غير برنامجه، فرفضه WebGL وأسقط الأمر صامتًا: بقي اتجاه فكّ
     الالتفاف صفرًا، فكانت الخوارزمية تلتفّ بنواةٍ محايدة وتُخرج ما دخل —
     منزلق «استرجاع التفاصيل» لا يفعل شيئًا، ويُنفق تمريراتٍ كاملة في كل
     رسمة. خريطةٌ لكلّ برنامج تُغلق الباب مهما زاد عدد البرامج. */
  loc(prog, name) {
    let m = this.uloc.get(prog);
    if (!m) this.uloc.set(prog, (m = new Map()));
    if (!m.has(name)) m.set(name, this.gl.getUniformLocation(prog, name));
    return m.get(name);
  }

  /* رفع الصورة إلى الذاكرة الرسومية مرة واحدة */
  setImage(source, w, h) {
    const gl = this.gl;
    if (this.texSrc) gl.deleteTexture(this.texSrc);
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.texSrc = t;
    this.imgW = w; this.imgH = h;
    this.blurReady = false;
    return this;
  }

  /* قناع موازنة الوجوه: بيانات RGBA من faces.js، أو null لإلغائه */
  setFaceMask(mask) {
    const gl = this.gl;
    if (this.faceTex) { gl.deleteTexture(this.faceTex); this.faceTex = null; }
    if (!mask) return this;
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, mask.w, mask.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, mask.data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.faceTex = t;
    return this;
  }

  /* يربط القناع ويضبط قوّته — تُستدعى في المعاينة وفي كلّ بلاطة تصدير */
  bindFace(amt) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, this.faceTex || this.faceNull);
    gl.uniform1i(this.loc(this.pMain, 'uFaceMask'), 4);
    gl.uniform1f(this.loc(this.pMain, 'uFaceAmt'), this.faceTex ? (amt || 0) : 0);
  }

  /* صورة المقارنة «قبل»: الأصل كما جاء من الكاميرا. مرّر null لإلغائها. */
  setCompare(source) {
    const gl = this.gl;
    if (this.texOrig) { gl.deleteTexture(this.texOrig); this.texOrig = null; }
    if (!source) return this;
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.texOrig = t;
    return this;
  }

  /* جدول بحث المنحنى النغمي من نقاط تحكّم */
  setCurve(curve) {
    const gl = this.gl;
    const data = new Uint8Array(256 * 4);
    const ch = [curve && curve.r, curve && curve.g, curve && curve.b, curve && curve.rgb];
    for (let i = 0; i < 256; i++) {
      const x = i / 255;
      const base = sampleCurve(ch[3], x);
      data[i * 4]     = Math.round(255 * clamp01(sampleCurve(ch[0], base)));
      data[i * 4 + 1] = Math.round(255 * clamp01(sampleCurve(ch[1], base)));
      data[i * 4 + 2] = Math.round(255 * clamp01(sampleCurve(ch[2], base)));
      data[i * 4 + 3] = 255;
    }
    gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  }

  /* سلسلة التمويه: تصغير ثم مرّتا غاوس — أساس الوضوح وإزالة الضباب */
  buildBlur() {
    const gl = this.gl;
    const cap = 768;
    const scale = Math.min(1, cap / Math.max(this.imgW, this.imgH));
    const bw = Math.max(2, Math.round(this.imgW * scale));
    const bh = Math.max(2, Math.round(this.imgH * scale));
    this.resizeTarget(this.blurA, bw, bh);
    this.resizeTarget(this.blurB, bw, bh);

    gl.useProgram(this.pBlur);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(this.loc(this.pBlur, 'uTex'), 0);

    gl.viewport(0, 0, bw, bh);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurA.fb);
    gl.bindTexture(gl.TEXTURE_2D, this.texSrc);
    gl.uniform2f(this.loc(this.pBlur, 'uDir'), 1 / bw, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurB.fb);
    gl.bindTexture(gl.TEXTURE_2D, this.blurA.tex);
    gl.uniform2f(this.loc(this.pBlur, 'uDir'), 0, 1 / bh);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.blurTexel = [1 / bw, 1 / bh];
    this.blurReady = true;
  }


  /* ===== فكّ الالتفاف =====
     يُبنى مصدرٌ مفكوك بمقاس ما سيُرسم. مع قوة صفر يكتفي بجلب المنطقة،
     فيبقى المسار واحدًا سواء فُعِّل أم لا. */
  buildSource(w, h, tile, deconv) {
    const gl = this.gl;
    const [O, E0, E1, T1, T2] = this.rl;
    for (const t of this.rl) this.resizeTarget(t, w, h);

    gl.useProgram(this.pRL);
    gl.bindVertexArray(this.vao);
    const L = (n) => this.loc(this.pRL, n);
    gl.uniform1i(L('uA'), 0);
    gl.uniform1i(L('uB'), 1);
    gl.viewport(0, 0, w, h);

    const pass = (mode, texA, texB, target, dir) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texA);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, texB || texA);
      gl.uniform1i(L('uMode'), mode);
      gl.uniform2f(L('uDir'), dir ? dir[0] : 0, dir ? dir[1] : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    gl.uniform4f(L('uTile'), tile[0], tile[1], tile[2], tile[3]);
    pass(3, this.texSrc, null, O);                 // المنطقة كما التُقطت

    const amt = Math.max(0, Math.min(1, deconv || 0));
    if (amt < 0.004 || !this.floatOK) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return O.tex;
    }

    const r = 0.85 + amt * 0.6;                     // نصف قطر نواة التمويه المفترضة
    const dx = [r / w, 0], dy = [0, r / h];
    gl.uniform1f(L('uDamp'), 0.18 + amt * 0.32);
    const iters = amt < 0.3 ? 1 : amt < 0.65 ? 2 : 3;

    pass(3, this.texSrc, null, E0);                 // التقدير يبدأ من الملتقَط
    let cur = E0, nxt = E1;
    for (let i = 0; i < iters; i++) {
      pass(0, cur.tex, null, T1, dx);               // T1 = تمويه أفقي
      pass(0, T1.tex, null, T2, dy);                // T2 = تمويه التقدير
      pass(1, O.tex, T2.tex, T1);                   // T1 = النسبة المحدودة
      pass(0, T1.tex, null, T2, dx);
      pass(0, T2.tex, null, T1, dy);                // T1 = تمويه النسبة
      pass(2, cur.tex, T1.tex, nxt);                // التقدير الجديد
      const t = cur; cur = nxt; nxt = t;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return cur.tex;
  }

  setUniforms(p) {
    const gl = this.gl, L = (n) => this.loc(this.pMain, n);
    const f = (n, v) => gl.uniform1f(L('u' + n), v || 0);
    f('Exposure', p.exposure); f('Contrast', p.contrast);
    f('Highlights', p.highlights); f('Shadows', p.shadows);
    f('Whites', p.whites); f('Blacks', p.blacks);
    f('Temp', p.temp); f('Tint', p.tint);
    f('Vibrance', p.vibrance); f('Saturation', p.saturation);
    f('Clarity', p.clarity); f('Texture', p.texture); f('Dehaze', p.dehaze);
    f('Sharpen', p.sharpen); f('Denoise', p.denoise);
    f('Vignette', p.vignette); f('Grain', p.grain); f('Fade', p.fade);
    f('Skin', p.skin); f('GrainSeed', p.grainSeed || 7.3);
    gl.uniform3f(L('uShadowTint'), ...tintVec(p.shadowTint));
    gl.uniform3f(L('uHighlightTint'), ...tintVec(p.highlightTint));
    const hue = new Float32Array(8), sat = new Float32Array(8), lum = new Float32Array(8);
    for (let i = 0; i < 8; i++) {
      const b = (p.hsl && p.hsl[BAND_KEYS[i]]) || null;
      hue[i] = b ? (b.h || 0) : 0;
      sat[i] = b ? (b.s || 0) : 0;
      lum[i] = b ? (b.l || 0) : 0;
    }
    gl.uniform1fv(L('uHueShift[0]'), hue);
    gl.uniform1fv(L('uSatShift[0]'), sat);
    gl.uniform1fv(L('uLumShift[0]'), lum);
  }

  /* رسم على الشاشة */
  render(p, splitX = 1) {
    const gl = this.gl;
    if (!this.texSrc) return;
    if (!this.blurReady) this.buildBlur();
    this.setCurve(p.curve);

    const cw = this.canvas.width, ch = this.canvas.height;
    const srcTex = this.buildSource(cw, ch, [0, 0, 1, 1], p.deconv);

    gl.useProgram(this.pMain);
    gl.bindVertexArray(this.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, cw, ch);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.texOrig || this.texSrc);
    gl.uniform1i(this.loc(this.pMain, 'uTex'), 0);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, srcTex);
    gl.uniform1i(this.loc(this.pMain, 'uSrc'), 3);
    gl.uniform2f(this.loc(this.pMain, 'uSrcTexel'), 1 / cw, 1 / ch);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.blurB.tex);
    gl.uniform1i(this.loc(this.pMain, 'uBlur'), 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
    gl.uniform1i(this.loc(this.pMain, 'uCurve'), 2);
    // نصف قطر التفاصيل بمقياس ما يُعرض على الشاشة: لو حُسب على الصورة
    // الكاملة لوقع الشحذ بين نقاط العيّنة فلا يُرى في المعاينة إطلاقًا.
    gl.uniform2f(this.loc(this.pMain, 'uTexel'), 1 / this.canvas.width, 1 / this.canvas.height);
    gl.uniform2f(this.loc(this.pMain, 'uBlurTexel'), this.blurTexel[0], this.blurTexel[1]);
    gl.uniform4f(this.loc(this.pMain, 'uTile'), 0, 0, 1, 1);
    gl.uniform1f(this.loc(this.pMain, 'uSplit'), splitX);
    this.bindFace(p.faceBalance);
    this.setUniforms(p);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /* التصدير بالدقة الكاملة: يُرسم على أجزاء حتى لا تنفد ذاكرة الجهاز */
  renderToCanvas(p, outW, outH, out) {
    const gl = this.gl;
    if (!this.blurReady) this.buildBlur();
    this.setCurve(p.curve);
    const ctx = out.getContext('2d');
    out.width = outW; out.height = outH;

    const TILE = 1024;
    const cols = Math.ceil(outW / TILE), rows = Math.ceil(outH / TILE);
    const keepW = this.canvas.width, keepH = this.canvas.height;

    gl.useProgram(this.pMain);
    gl.bindVertexArray(this.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.texOrig || this.texSrc);
    gl.uniform1i(this.loc(this.pMain, 'uTex'), 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.blurB.tex);
    gl.uniform1i(this.loc(this.pMain, 'uBlur'), 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
    gl.uniform1i(this.loc(this.pMain, 'uCurve'), 2);
    gl.uniform2f(this.loc(this.pMain, 'uTexel'), 1 / outW, 1 / outH);
    gl.uniform2f(this.loc(this.pMain, 'uBlurTexel'), this.blurTexel[0], this.blurTexel[1]);
    gl.uniform1f(this.loc(this.pMain, 'uSplit'), 1);
    this.setUniforms(p);

    for (let ry = 0; ry < rows; ry++) {
      for (let cx = 0; cx < cols; cx++) {
        const x = cx * TILE, y = ry * TILE;
        const w = Math.min(TILE, outW - x), h = Math.min(TILE, outH - y);
        const tileRect = [x / outW, y / outH, w / outW, h / outH];
        // فكّ الالتفاف يُبنى لكل بلاطة على حدة بمقاسها
        const srcTex = this.buildSource(w, h, tileRect, p.deconv);

        this.canvas.width = w; this.canvas.height = h;
        gl.useProgram(this.pMain);
        gl.bindVertexArray(this.vao);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.texOrig || this.texSrc);
        gl.uniform1i(this.loc(this.pMain, 'uTex'), 0);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.blurB.tex);
        gl.uniform1i(this.loc(this.pMain, 'uBlur'), 1);
        gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
        gl.uniform1i(this.loc(this.pMain, 'uCurve'), 2);
        gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, srcTex);
        gl.uniform1i(this.loc(this.pMain, 'uSrc'), 3);
        gl.uniform2f(this.loc(this.pMain, 'uSrcTexel'), 1 / w, 1 / h);
        gl.uniform2f(this.loc(this.pMain, 'uTexel'), 1 / outW, 1 / outH);
        gl.uniform2f(this.loc(this.pMain, 'uBlurTexel'), this.blurTexel[0], this.blurTexel[1]);
        gl.uniform1f(this.loc(this.pMain, 'uSplit'), 1);
        this.bindFace(p.faceBalance);
        this.setUniforms(p);

        gl.viewport(0, 0, w, h);
        gl.uniform4f(this.loc(this.pMain, 'uTile'), tileRect[0], tileRect[1], tileRect[2], tileRect[3]);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        ctx.drawImage(this.canvas, x, y);
      }
    }
    this.canvas.width = keepW; this.canvas.height = keepH;   // استعادة حجم المعاينة
    return out;
  }

  dispose() {
    const gl = this.gl;
    if (this.texSrc) gl.deleteTexture(this.texSrc);
    if (this.texOrig) gl.deleteTexture(this.texOrig);
    if (this.faceTex) gl.deleteTexture(this.faceTex);
    this.texSrc = null; this.texOrig = null; this.faceTex = null;
  }
}

function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

/* استيفاء ناعم بين نقاط المنحنى */
export function sampleCurve(points, x) {
  if (!points || points.length < 2) return x;
  if (x <= points[0][0]) return points[0][1];
  const last = points[points.length - 1];
  if (x >= last[0]) return last[1];
  for (let i = 0; i < points.length - 1; i++) {
    const [x0, y0] = points[i], [x1, y1] = points[i + 1];
    if (x >= x0 && x <= x1) {
      const t = (x - x0) / (x1 - x0 || 1);
      const s = t * t * (3 - 2 * t);
      return y0 + (y1 - y0) * s;
    }
  }
  return x;
}

/* درجة لونية إلى متجه إزاحة RGB */
function tintVec(t) {
  if (!t || !t.amount) return [0, 0, 0];
  const h = ((t.hue || 0) % 360) / 360, s = 1, v = 1;
  const i = Math.floor(h * 6), f = h * 6 - i;
  const q = 1 - f, arr = [[1, f, 0], [q, 1, 0], [0, 1, f], [0, q, 1], [f, 0, 1], [1, 0, q]][i % 6];
  const amt = t.amount;
  return [(arr[0] - 0.5) * amt, (arr[1] - 0.5) * amt, (arr[2] - 0.5) * amt];
}
