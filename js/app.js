/* عدسة — التطبيق */
import { Engine } from './gl.js';
import { PANELS, BANDS, PARAM_BY_ID, defaults } from './params.js';
import { PRESETS, PRESET_BY_ID, CATEGORIES, presetsOf } from './presets.js';
import { analyze, autoParams, suggestPreset, describe, STRENGTHS, SCENE_NAMES } from './analyze.js';
import { FaceAI } from './ai.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const ar = (n) => Number(n).toLocaleString('ar-EG');
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

const S = {
  bitmap: null, iw: 0, ih: 0, name: 'adasa',
  engine: null, thumbEngine: null, thumbScratch: null,
  base: defaults(),            // التعديلات اليدوية/التلقائية
  presetId: null, presetAmt: 1,
  stats: null, strength: 'balanced', quality: 'high',
  mode: 'auto', editTab: 'light', band: 'red',
  undo: [], compare: false, thumbsFor: null,
  ai: null, aiOn: true, aiAmt: 0.75, aiFaces: 0, aiBusy: false, orig: null,
};

/* ================= دمج الطبقتين ================= */
function scalePreset(pr, k) {
  if (!pr) return null;
  const o = {};
  for (const id of Object.keys(PARAM_BY_ID)) if (pr[id] !== undefined) o[id] = pr[id] * k;
  if (pr.hsl) {
    o.hsl = {};
    for (const b of Object.keys(pr.hsl)) {
      const v = pr.hsl[b];
      o.hsl[b] = { h: (v.h || 0) * k, s: (v.s || 0) * k, l: (v.l || 0) * k };
    }
  }
  for (const t of ['shadowTint', 'highlightTint']) {
    if (pr[t]) o[t] = { hue: pr[t].hue, amount: (pr[t].amount || 0) * k };
  }
  if (pr.curve && pr.curve.rgb) {
    o.curve = { rgb: pr.curve.rgb.map(([x, y]) => [x, x + (y - x) * k]) };
  }
  return o;
}

function effective() {
  const p = defaults();
  const pr = S.presetId ? scalePreset(PRESET_BY_ID[S.presetId], S.presetAmt) : null;
  for (const id of Object.keys(PARAM_BY_ID)) {
    const def = PARAM_BY_ID[id];
    const v = (S.base[id] || 0) + (pr && pr[id] !== undefined ? pr[id] : 0);
    p[id] = clamp(v, def.min, def.max);
  }
  for (const b of BANDS) {
    const a = S.base.hsl[b.id] || { h: 0, s: 0, l: 0 };
    const c = (pr && pr.hsl && pr.hsl[b.id]) || { h: 0, s: 0, l: 0 };
    p.hsl[b.id] = {
      h: clamp(a.h + c.h, -1, 1), s: clamp(a.s + c.s, -1, 1), l: clamp(a.l + c.l, -1, 1),
    };
  }
  for (const t of ['shadowTint', 'highlightTint']) {
    const c = pr && pr[t], a = S.base[t];
    p[t] = (c && c.amount) ? { hue: c.hue, amount: clamp(c.amount + (a.amount || 0), 0, 1) } : { ...a };
  }
  p.curve = (pr && pr.curve) ? pr.curve : S.base.curve;
  p.grainSeed = S.base.grainSeed;
  return p;
}

/* ================= الرسم ================= */
let raf = 0;
function draw() {
  if (raf) return;
  raf = requestAnimationFrame(() => {
    raf = 0;
    if (!S.engine || !S.bitmap) return;
    try { S.engine.render(effective(), S.compare ? 0 : 1); }
    catch (e) { toast('تعذّر الرسم: ' + e.message); }
  });
}

function fitCanvas() {
  const st = $('#stage'), v = $('#view');
  const r = st.getBoundingClientRect();
  const aw = Math.max(40, r.width - 20), ah = Math.max(40, r.height - 12);
  const arr = S.iw / S.ih;
  let w = aw, h = w / arr;
  if (h > ah) { h = ah; w = h * arr; }
  v.style.width = w + 'px'; v.style.height = h + 'px';
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  v.width = Math.max(2, Math.round(w * dpr));
  v.height = Math.max(2, Math.round(h * dpr));
}

/* ================= فتح صورة ================= */
async function loadFile(file) {
  spin(true);
  try {
    S.name = (file.name || 'adasa').replace(/\.[^.]+$/, '');
    let bmp;
    try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch { bmp = await createImageBitmap(file); }

    const eng = S.engine || (S.engine = new Engine($('#view')));
    const maxT = Math.min(eng.maxTex, 4096);
    if (Math.max(bmp.width, bmp.height) > maxT) {
      const k = maxT / Math.max(bmp.width, bmp.height);
      const small = await createImageBitmap(bmp, {
        resizeWidth: Math.round(bmp.width * k), resizeHeight: Math.round(bmp.height * k),
      });
      bmp.close && bmp.close();
      bmp = small;
    }
    S.bitmap = bmp; S.orig = bmp; S.iw = bmp.width; S.ih = bmp.height;

    $('#welcome').classList.add('hidden');
    $('#editor').classList.remove('hidden');
    fitCanvas();
    eng.setImage(bmp, bmp.width, bmp.height);
    eng.setCompare(null);

    /* مصدر مصغّر لمصغّرات الفلاتر */
    const tk = 320 / Math.max(bmp.width, bmp.height);
    const tb = tk < 1
      ? await createImageBitmap(bmp, { resizeWidth: Math.max(2, Math.round(bmp.width * tk)), resizeHeight: Math.max(2, Math.round(bmp.height * tk)) })
      : bmp;
    if (!S.thumbEngine) {
      const c = document.createElement('canvas'); c.width = 8; c.height = 8;
      S.thumbEngine = new Engine(c);
      S.thumbScratch = document.createElement('canvas');
    }
    S.thumbEngine.setImage(tb, tb.width, tb.height);
    S.thumbsFor = null;

    /* التحليل */
    S.base = defaults(); S.presetId = null; S.presetAmt = 1; S.undo = [];
    const cv = document.createElement('canvas');
    cv.width = bmp.width; cv.height = bmp.height;
    cv.getContext('2d').drawImage(bmp, 0, 0);
    S.stats = analyze(cv);

    /* حقيقة الوجوه من الكاشف، بدل التخمين بلون البشرة */
    S.aiFaces = 0;
    try {
      const d = await S.ai.detect(bmp);
      S.aiFaces = d.count;
      S.stats.faceCount = d.count;
      S.stats.hasFace = d.count > 0;
      if (d.count > 0 && S.stats.scene !== 'people' && d.faces[0].score > 0.8) S.stats.scene = 'people';
    } catch { /* الكاشف اختياري — التحليل يكفي بدونه */ }

    $('#sceneTag').textContent = SCENE_NAMES[S.stats.scene];
    $('#autoInfo').textContent = describe(S.stats);
    $('#btnAutoFilter').textContent = 'اضبط + «' + PRESET_BY_ID[suggestPreset(S.stats)].name + '»';
    $('#autoDetail').textContent = advice(S.stats);
    $('#saveInfo').textContent = `${ar(S.iw)} × ${ar(S.ih)} بكسل`;
    $('#tglSkin').checked = false;
    syncUndo();
    buildSliders();
    draw();
    /* تطبيق التصحيح مباشرة — هذا ما طلبه المستخدم: زرّ واحد وخلاص */
    applyAuto(false, true);
    syncAI();
    /* ثم يأتي الذكاء الاصطناعي فوقه، إن كان النموذج محمّلًا */
    if (S.aiOn && S.aiFaces > 0 && await S.ai.cached()) applyAI();
  } catch (e) {
    toast('تعذّر فتح الصورة: ' + e.message);
  } finally { spin(false); }
}

function advice(s) {
  const t = [];
  if (s.isBlurry) t.push('الحدّة ضعيفة — الزيادة محدودة حتى لا يظهر التشويش');
  if (s.clipHi > 0.02) t.push(`${ar(Math.round(s.clipHi * 100))}٪ من الصورة إبرازات محروقة`);
  if (s.clipLo > 0.02) t.push(`${ar(Math.round(s.clipLo * 100))}٪ ظلال مسدودة`);
  if (s.isNoisy) t.push('تشويش محسوس — فُعِّل تقليل التشويش');
  if (!t.length) t.push('الصورة بحالة جيدة');
  return t.join(' · ');
}

/* ================= التصحيح التلقائي ================= */
function applyAuto(withFilter, silent) {
  if (!S.stats) return;
  pushUndo();
  const a = autoParams(S.stats, S.strength);
  const b = defaults();
  for (const id of Object.keys(PARAM_BY_ID)) b[id] = a[id] !== undefined ? a[id] : 0;
  if (a.hsl) for (const k of Object.keys(a.hsl)) b.hsl[k] = { h: 0, s: 0, l: 0, ...a.hsl[k] };
  if (a.shadowTint) b.shadowTint = a.shadowTint;
  b.grainSeed = S.base.grainSeed;
  if ($('#tglSkin').checked && S.stats.hasFace) b.skin = 0.45;
  S.base = b;
  if (withFilter) {
    S.presetId = suggestPreset(S.stats);
    S.presetAmt = 0.9;
    $("#presetAmt").value = 90; $("#presetAmtV").textContent = ar(90) + '٪';
  }
  buildSliders(); markThumbs(); draw();
  if (!silent) {
    toast(withFilter ? `ضُبطت + فلتر «${PRESET_BY_ID[S.presetId].name}»` : 'ضُبطت الصورة');
  }
}

/* ================= ترميم الوجوه بالذكاء الاصطناعي ================= */
const faceWord = (n) =>
  n === 1 ? 'وجه واحد' : n === 2 ? 'وجهان' : n <= 10 ? `${ar(n)} وجوه` : `${ar(n)} وجهًا`;

function syncAI() {
  const box = $('#aiBox');
  if (!S.ai || !S.ai.supported) { box.classList.add('hidden'); return; }
  box.classList.toggle('hidden', S.aiFaces === 0);
  if (S.aiFaces === 0) return;
  S.ai.cached().then((has) => {
    $('#aiAsk').classList.toggle('hidden', has);
    $('#aiBody').classList.toggle('hidden', !has);
    if (!has) aiState(`${faceWord(S.aiFaces)} — غير مفعّل`);
  });
}

function aiState(text, cls) {
  $('#aiState').textContent = text || '';
  const box = $('#aiBox');
  box.classList.remove('on', 'busy');
  if (cls) box.classList.add(cls);
}

function aiBar(pct) {
  const bar = $('#aiBar');
  if (pct == null) { bar.classList.add('hidden'); return; }
  bar.classList.remove('hidden');
  bar.firstElementChild.style.width = Math.round(pct * 100) + '%';
}

async function applyAI() {
  if (!S.ai || !S.orig || S.aiBusy) return;
  S.aiBusy = true;
  aiState('جارٍ المعالجة…', 'busy');
  spin(true);
  try {
    const r = await S.ai.enhance(S.orig, { strength: S.aiAmt });
    aiBar(null);
    if (!r.bitmap) {
      S.aiFaces = 0;
      aiState('لا يوجد وجه');
      $('#aiBox').classList.add('hidden');
      return;
    }
    if (S.bitmap && S.bitmap !== S.orig) S.bitmap.close && S.bitmap.close();
    S.bitmap = r.bitmap;
    S.aiFaces = r.faces;

    const eng = S.engine;
    eng.setImage(r.bitmap, r.bitmap.width, r.bitmap.height);
    eng.setCompare(S.orig);          /* «قبل» يبقى الأصل الحقيقي */

    /* تحديث مصدر المصغّرات حتى تطابق الفلاتر ما يُعرض */
    const tk = 320 / Math.max(r.bitmap.width, r.bitmap.height);
    const tb = tk < 1
      ? await createImageBitmap(r.bitmap, {
          resizeWidth: Math.max(2, Math.round(r.bitmap.width * tk)),
          resizeHeight: Math.max(2, Math.round(r.bitmap.height * tk)),
        })
      : r.bitmap;
    S.thumbEngine.setImage(tb, tb.width, tb.height);
    S.thumbsFor = null;
    if (S.mode === 'filters') buildThumbs();

    draw();
    aiState(`${faceWord(r.faces)} · ${ar((r.ms / 1000).toFixed(1))} ث`, 'on');
  } catch (e) {
    aiBar(null);
    aiState('تعذّر');
    toast('تعذّر ترميم الوجوه: ' + e.message);
  } finally {
    S.aiBusy = false;
    spin(false);
  }
}

/* إعادة التركيب من الأصل عند تغيير القوة */
let aiTimer = 0;
function aiRestrength() {
  clearTimeout(aiTimer);
  aiTimer = setTimeout(() => {
    if (S.aiAmt === 0) {
      if (S.bitmap !== S.orig) S.bitmap.close && S.bitmap.close();
      S.bitmap = S.orig;
      S.engine.setImage(S.orig, S.orig.width, S.orig.height);
      S.engine.setCompare(null);
      S.thumbsFor = null;
      draw();
      aiState('متوقف');
    } else applyAI();
  }, 260);
}

/* ================= التراجع ================= */
function pushUndo() {
  S.undo.push(JSON.stringify({ b: S.base, p: S.presetId, a: S.presetAmt }));
  if (S.undo.length > 24) S.undo.shift();
  syncUndo();
}
function popUndo() {
  const x = S.undo.pop();
  if (!x) return;
  const o = JSON.parse(x);
  S.base = o.b; S.presetId = o.p; S.presetAmt = o.a;
  $('#presetAmt').value = Math.round(o.a * 100);
  $('#presetAmtV').textContent = ar(Math.round(o.a * 100)) + '٪';
  syncUndo(); buildSliders(); markThumbs(); draw();
}
const syncUndo = () => { $('#btnUndo').disabled = S.undo.length === 0; };

/* ================= الفلاتر ================= */
let curCat = 'people';
function buildCats() {
  const el = $('#cats');
  el.innerHTML = '';
  for (const c of CATEGORIES) {
    const b = document.createElement('button');
    b.textContent = c.name;
    b.className = c.id === curCat ? 'on' : '';
    b.onclick = () => { curCat = c.id; buildCats(); buildThumbs(); };
    el.appendChild(b);
  }
  const none = document.createElement('button');
  none.textContent = 'بلا فلتر';
  none.className = S.presetId ? '' : 'on';
  none.onclick = () => { pushUndo(); S.presetId = null; buildCats(); markThumbs(); draw(); };
  el.insertBefore(none, el.firstChild);
}

function buildThumbs() {
  const el = $('#thumbs');
  el.innerHTML = '';
  const list = presetsOf(curCat);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const tw = Math.round(78 * dpr), th = Math.round(tw * (S.ih / S.iw));
  const base = { ...S.base };

  for (const pr of list) {
    const wrap = document.createElement('div');
    wrap.className = 'th' + (S.presetId === pr.id ? ' on' : '');
    wrap.dataset.id = pr.id;
    const im = document.createElement('img');
    im.className = 'ph'; im.alt = pr.name; im.decoding = 'async';
    const cap = document.createElement('span');
    cap.textContent = pr.name;
    wrap.append(im, cap);
    wrap.onclick = () => {
      pushUndo();
      S.presetId = S.presetId === pr.id ? null : pr.id;
      buildCats(); markThumbs(); draw();
      if (S.presetId) toast(pr.desc);
    };
    el.appendChild(wrap);

    /* الرسم على دفعات حتى لا تتجمّد الواجهة */
    setTimeout(() => {
      try {
        const saved = { base: S.base, pid: S.presetId, amt: S.presetAmt };
        S.base = base; S.presetId = pr.id; S.presetAmt = 1;
        S.thumbEngine.renderToCanvas(effective(), tw, Math.max(2, th), S.thumbScratch);
        im.src = S.thumbScratch.toDataURL('image/jpeg', 0.82);
        S.base = saved.base; S.presetId = saved.pid; S.presetAmt = saved.amt;
      } catch (e) { /* المصغّرة فقط — لا نوقف التطبيق */ }
    }, 10);
  }
  S.thumbsFor = JSON.stringify(base) + curCat;
}

function markThumbs() {
  $$('#thumbs .th').forEach((t) => t.classList.toggle('on', t.dataset.id === S.presetId));
}

/* ================= المنزلقات ================= */
function buildEditTabs() {
  const el = $('#editTabs');
  el.innerHTML = '';
  for (const p of PANELS) {
    const b = document.createElement('button');
    b.textContent = p.name;
    b.className = p.id === S.editTab ? 'on' : '';
    b.onclick = () => { S.editTab = p.id; buildEditTabs(); buildSliders(); };
    el.appendChild(b);
  }
}

function buildSliders() {
  const panel = PANELS.find((p) => p.id === S.editTab);
  if (!panel) return;
  const el = $('#sliders');
  el.innerHTML = '';
  for (const a of panel.params) {
    const row = document.createElement('div');
    row.className = 'sl';
    const lab = document.createElement('label');
    lab.textContent = a.name;
    const inp = document.createElement('input');
    inp.type = 'range'; inp.min = a.min; inp.max = a.max; inp.step = a.step;
    inp.value = S.base[a.id] || 0;
    if (a.grad) inp.className = 'g-' + a.grad;
    const out = document.createElement('output');
    const show = () => {
      const v = Number(inp.value);
      out.textContent = a.unit ? ar(v.toFixed(2)) : ar(Math.round(v * 100));
      row.classList.toggle('act', Math.abs(v) > 0.004);
    };
    let pushed = false;
    inp.oninput = () => {
      if (!pushed) { pushUndo(); pushed = true; }
      S.base[a.id] = Number(inp.value); show(); draw();
    };
    inp.onchange = () => { pushed = false; };
    inp.ondblclick = () => { inp.value = 0; S.base[a.id] = 0; show(); draw(); };
    show();
    row.append(lab, inp, out);
    el.appendChild(row);
  }
  $('#mixer').classList.toggle('hidden', !panel.mixer);
  if (panel.mixer) buildMixer();
}

function buildMixer() {
  const el = $('#mixer');
  el.innerHTML = '';
  const bands = document.createElement('div');
  bands.className = 'bands';
  for (const b of BANDS) {
    const btn = document.createElement('button');
    btn.style.background = `hsl(${b.hue} 72% 52%)`;
    btn.title = b.name;
    btn.setAttribute('aria-label', b.name);
    btn.className = S.band === b.id ? 'on' : '';
    btn.onclick = () => { S.band = b.id; buildMixer(); };
    bands.appendChild(btn);
  }
  el.appendChild(bands);
  const names = { h: 'التدرّج', s: 'التشبّع', l: 'السطوع' };
  for (const key of ['h', 's', 'l']) {
    const row = document.createElement('div');
    row.className = 'sl';
    const lab = document.createElement('label');
    lab.textContent = names[key];
    const inp = document.createElement('input');
    inp.type = 'range'; inp.min = -1; inp.max = 1; inp.step = 0.01;
    inp.value = S.base.hsl[S.band][key] || 0;
    const out = document.createElement('output');
    const show = () => {
      const v = Number(inp.value);
      out.textContent = ar(Math.round(v * 100));
      row.classList.toggle('act', Math.abs(v) > 0.004);
    };
    let pushed = false;
    inp.oninput = () => {
      if (!pushed) { pushUndo(); pushed = true; }
      S.base.hsl[S.band][key] = Number(inp.value); show(); draw();
    };
    inp.onchange = () => { pushed = false; };
    show();
    row.append(lab, inp, out);
    el.appendChild(row);
  }
}

/* ================= الأوضاع ================= */
function setMode(m) {
  S.mode = m;
  $$('#modes button').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
  $$('.panel').forEach((p) => p.classList.toggle('hidden', p.dataset.panel !== m));
  if (m === 'filters') {
    const key = JSON.stringify(S.base) + curCat;
    if (S.thumbsFor !== key) { buildCats(); buildThumbs(); }
  }
  requestAnimationFrame(() => { fitCanvas(); draw(); });
}

/* ================= الحفظ ================= */
const QUALITIES = [
  { id: 'high', name: 'كاملة', max: 1 },
  { id: 'med', name: 'متوسطة ٢٠٤٨', max: 2048 },
  { id: 'web', name: 'للنشر ١٤٤٠', max: 1440 },
];

async function exportBlob() {
  const q = QUALITIES.find((x) => x.id === S.quality) || QUALITIES[0];
  let ow = S.iw, oh = S.ih;
  if (q.max > 1 && Math.max(ow, oh) > q.max) {
    const k = q.max / Math.max(ow, oh);
    ow = Math.round(ow * k); oh = Math.round(oh * k);
  }
  const CAP = 16000000;
  if (ow * oh > CAP) { const k = Math.sqrt(CAP / (ow * oh)); ow = Math.round(ow * k); oh = Math.round(oh * k); }
  const out = document.createElement('canvas');
  S.engine.renderToCanvas(effective(), ow, oh, out);
  fitCanvas(); draw();   // استعادة المعاينة
  return new Promise((res) => out.toBlob((b) => res({ blob: b, w: ow, h: oh }), 'image/jpeg', 0.94));
}

async function doShare() {
  spin(true);
  try {
    const { blob } = await exportBlob();
    const f = new File([blob], `${S.name}-adasa.jpg`, { type: 'image/jpeg' });
    if (navigator.canShare && navigator.canShare({ files: [f] })) {
      await navigator.share({ files: [f] });
    } else { download(blob); toast('المشاركة غير مدعومة — حُفظت الصورة'); }
  } catch (e) {
    if (e && e.name !== 'AbortError') toast('تعذّرت المشاركة: ' + e.message);
  } finally { spin(false); }
}

async function doDownload() {
  spin(true);
  try {
    const { blob, w, h } = await exportBlob();
    download(blob);
    toast(`حُفظت ${ar(w)} × ${ar(h)}`);
  } catch (e) { toast('تعذّر الحفظ: ' + e.message); }
  finally { spin(false); }
}

function download(blob) {
  const u = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = u; a.download = `${S.name}-adasa.jpg`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 4000);
}

/* ================= أدوات ================= */
let tt = 0;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(tt);
  tt = setTimeout(() => t.classList.remove('show'), 2200);
}
const spin = (on) => $('#spin').classList.toggle('hidden', !on);

/* ================= التهيئة ================= */
function initSegments() {
  const st = $('#strength');
  for (const s of STRENGTHS) {
    const b = document.createElement('button');
    b.textContent = s.name;
    b.className = s.id === S.strength ? 'on' : '';
    b.onclick = () => {
      S.strength = s.id;
      $$('#strength button').forEach((x) => x.classList.toggle('on', x.textContent === s.name));
      if (S.stats) applyAuto(false, true);
    };
    st.appendChild(b);
  }
  const q = $('#quality');
  for (const x of QUALITIES) {
    const b = document.createElement('button');
    b.textContent = x.name;
    b.className = x.id === S.quality ? 'on' : '';
    b.onclick = () => {
      S.quality = x.id;
      $$('#quality button').forEach((y) => y.classList.toggle('on', y === b));
    };
    q.appendChild(b);
  }
}

function initCompare() {
  const st = $('#stage');
  let timer = 0;
  const start = () => {
    timer = setTimeout(() => {
      S.compare = true; $('#badge').classList.remove('hidden'); draw();
    }, 180);
  };
  const end = () => {
    clearTimeout(timer);
    if (S.compare) { S.compare = false; $('#badge').classList.add('hidden'); draw(); }
  };
  st.addEventListener('pointerdown', start);
  st.addEventListener('pointerup', end);
  st.addEventListener('pointercancel', end);
  st.addEventListener('pointerleave', end);
  st.addEventListener('contextmenu', (e) => e.preventDefault());
}

function init() {
  $('#btnPick').onclick = () => $('#file').click();
  $('#btnNew').onclick = () => $('#file').click();
  $('#file').onchange = (e) => { const f = e.target.files[0]; if (f) loadFile(f); e.target.value = ''; };
  $('#btnUndo').onclick = popUndo;
  $('#btnAuto').onclick = () => applyAuto(false);
  $('#btnAutoFilter').onclick = () => applyAuto(true);
  $('#btnReset').onclick = () => {
    pushUndo(); S.base = defaults(); S.presetId = null;
    buildCats(); buildSliders(); markThumbs(); draw(); toast('أُعيد الضبط');
  };
  $('#tglSkin').onchange = (e) => {
    pushUndo();
    S.base.skin = e.target.checked ? 0.45 : 0;
    if (e.target.checked && S.stats && !S.stats.hasFace) toast('لم أتعرّف على وجه واضح — التنعيم قد لا يفيد');
    buildSliders(); draw();
  };
  $('#presetAmt').oninput = (e) => {
    S.presetAmt = e.target.value / 100;
    $('#presetAmtV').textContent = ar(e.target.value) + '٪';
    draw();
  };
  $('#aiAmt').oninput = (e) => {
    S.aiAmt = e.target.value / 100;
    $('#aiAmtV').textContent = ar(e.target.value) + '٪';
    aiRestrength();
  };
  $('#btnAiGet').onclick = async () => {
    $('#btnAiGet').disabled = true;
    aiState('جارٍ التنزيل…', 'busy');
    aiBar(0);
    try {
      await S.ai.loadModel();
      $('#aiAsk').classList.add('hidden');
      $('#aiBody').classList.remove('hidden');
      await applyAI();
    } catch (e) {
      aiBar(null);
      aiState('تعذّر التنزيل');
      toast('تعذّر تنزيل النموذج: ' + e.message);
    } finally { $('#btnAiGet').disabled = false; }
  };

  $('#btnShare').onclick = doShare;
  $('#btnDownload').onclick = doDownload;
  $$('#modes button').forEach((b) => { b.onclick = () => setMode(b.dataset.mode); });

  S.ai = new FaceAI();
  S.ai.onStage = (d) => {
    if (d.type === 'progress' && d.label === 'gen') aiBar(d.pct);
    else if (d.type === 'stage') aiState(d.text, 'busy');
  };

  initSegments();
  initCompare();
  buildCats();
  buildEditTabs();
  window.addEventListener('resize', () => { if (S.bitmap) { fitCanvas(); draw(); } });
  window.addEventListener('orientationchange', () => setTimeout(() => { if (S.bitmap) { fitCanvas(); draw(); } }, 250));

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').then(() => {
      /* عامل الخدمة يضيف ترويسات العزل؛ تحتاج إعادة تحميل واحدة لتسري،
         وعندها يستعمل النموذج أكثر من نواة (أسرع بثلاثة أضعاف). */
      if (self.crossOriginIsolated || sessionStorage.getItem('adasa-coi')) return;
      /* لا نُعيد التحميل أبدًا بعد اختيار صورة — تُفقد. تسري الترويسات في الزيارة التالية. */
      const go = () => {
        if (S.bitmap) return;
        try { sessionStorage.setItem('adasa-coi', '1'); } catch {}
        location.reload();
      };
      if (navigator.serviceWorker.controller) go();
      else navigator.serviceWorker.addEventListener('controllerchange', go, { once: true });
    }).catch(() => {});
  }
}
init();
window.__adasa = S;
window.__eff = effective;   // للاختبار
