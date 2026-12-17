/* عدسة — التطبيق */
import { Engine } from './gl.js';
import { PANELS, BANDS, PARAM_BY_ID, defaults } from './params.js';
import { PRESETS, PRESET_BY_ID, CATEGORIES, presetsOf } from './presets.js';
import { analyze, autoParams, suggestPreset, describe, STRENGTHS, SCENE_NAMES } from './analyze.js';
import { FaceAI } from './ai.js';
import { PLATFORMS, minScale, toRect, outputSize, drawRect } from './crop.js';
import { detectTilt, worthSuggesting } from './tilt.js';
import { openCropper, rectFor } from './cropui.js';
import { findExif, sanitize, inject, hasGPS, describeExif } from './exif.js';
import * as HIST from './history.js';
import * as TASTE from './taste.js';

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
  ai: null, aiOn: true, aiAmt: 0.75, aiFaces: 0, aiBusy: false,
  /* سلسلة الصور: src ← (ذكاء اصطناعي) aiFull ← (قصّ) bitmap.
     orig هو «قبل» بنفس إطار bitmap. */
  src: null, aiFull: null, orig: null, crop: null, tilt: null,
  exif: null, hadGPS: false,
  histId: null, histTs: 0, restoring: false, histScratch: null,
  proposed: null,                 // ما اقترحه التطبيق — مرجع تعلّم الذوق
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
    if (!S.compare) touchHistory();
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
async function loadFile(file, restore) {
  spin(true);
  S.restoring = !!restore;
  try {
    S.name = (file.name || 'adasa').replace(/\.[^.]+$/, '');

    /* بيانات الأصل: تُقرأ مرّة ويُحتفظ بالمقطع وحده (٦٤ ك.ب على الأكثر) */
    S.exif = null; S.hadGPS = false;
    try {
      S.exif = findExif(new Uint8Array(await file.arrayBuffer()));
      S.hadGPS = hasGPS(S.exif);
    } catch { /* البيانات تحسين لا شرط */ }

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
    /* حرّر صور الجلسة السابقة قبل استبدالها */
    for (const old of new Set([S.src, S.aiFull, S.orig, S.bitmap])) {
      if (old && old !== bmp && old.close) old.close();
    }
    S.src = bmp; S.aiFull = null; S.tilt = null;
    S.crop = (restore && restore.crop) || null;
    S.bitmap = bmp; S.orig = bmp; S.iw = bmp.width; S.ih = bmp.height;

    $('#welcome').classList.add('hidden');
    $('#editor').classList.remove('hidden');

    if (!S.thumbEngine) {
      const c = document.createElement('canvas'); c.width = 8; c.height = 8;
      S.thumbEngine = new Engine(c);
      S.thumbScratch = document.createElement('canvas');
    }

    /* السجلّ: الهويّة تُضبط قبل أول رسم حتى لا تُكتب فوق سابقتها.
       الأصل يُكتب مرّة، والحالة تُكتب كلّما سكنت اليد. */
    if (restore) {
      S.histId = restore.id;
      S.histTs = restore.ts || Date.now();
    } else {
      S.histId = HIST.newId();
      S.histTs = Date.now();
      HIST.putFile(S.histId, file).catch(() => {});
    }

    /* التحليل */
    S.base = defaults(); S.presetId = null; S.presetAmt = 1; S.undo = [];
    await rebuildCrop();

    /* كشف الميل — اقتراح يوافق عليه المستخدم، لا تصحيح يُفرض */
    try { S.tilt = detectTilt(S.bitmap); } catch { S.tilt = null; }

    /* حقيقة الوجوه من الكاشف، بدل التخمين بلون البشرة */
    S.aiFaces = 0;
    try {
      const d = await S.ai.detect(bmp);
      S.aiFaces = d.count;
      S.stats.faceCount = d.count;
      S.stats.hasFace = d.count > 0;
      if (d.count > 0 && S.stats.scene !== 'people' && d.faces[0].score > 0.8) S.stats.scene = 'people';
    } catch { /* الكاشف اختياري — التحليل يكفي بدونه */ }

    syncInfo();
    $('#tglSkin').checked = false;
    syncUndo();
    buildSliders();
    draw();
    if (restore) {
      applyState(restore.state);
      toast('عُدنا إلى حيث تركت');
    } else {
      /* تطبيق التصحيح مباشرة — هذا ما طلبه المستخدم: زرّ واحد وخلاص */
      applyAuto(false, true);
    }
    syncAI();
    /* ثم يأتي الذكاء الاصطناعي فوقه، إن كان النموذج محمّلًا */
    if (S.aiOn && !AI_CRASHED && S.aiFaces > 0 && await S.ai.cached()) applyAI();
    S.restoring = false;
    touchHistory();
  } catch (e) {
    toast('تعذّر فتح الصورة: ' + e.message);
  } finally { spin(false); }
}

/* ================= سلسلة القصّ ================= */
/* يعيد اشتقاق S.orig و S.bitmap من S.src و S.aiFull وحالة القصّ.
   الذكاء الاصطناعي يعمل على الصورة كاملة مرّة واحدة، والقصّ رسمة رخيصة
   فوقها — فتغيير الإطار لا يعيد تسع ثوانٍ من المعالجة. */
async function rebuildCrop() {
  const base = S.aiFull || S.src;
  const prev = [S.orig, S.bitmap];

  if (!S.crop) {
    S.orig = S.src;
    S.bitmap = base;
  } else {
    const r1 = rectFor(S.crop, S.src.width, S.src.height);
    const o = outputSize(r1, S.crop.cap);
    S.orig = await createImageBitmap(drawRect(S.src, r1, o.w, o.h));
    if (base === S.src) S.bitmap = S.orig;
    else {
      const r2 = rectFor(S.crop, base.width, base.height);
      S.bitmap = await createImageBitmap(drawRect(base, r2, o.w, o.h));
    }
  }
  for (const b of prev) {
    if (b && b !== S.src && b !== S.aiFull && b !== S.orig && b !== S.bitmap) b.close && b.close();
  }
  S.iw = S.bitmap.width; S.ih = S.bitmap.height;

  const eng = S.engine;
  fitCanvas();
  eng.setImage(S.bitmap, S.iw, S.ih);
  eng.setCompare(S.bitmap === S.orig ? null : S.orig);

  /* مصدر مصغّرات الفلاتر */
  const tk = 320 / Math.max(S.iw, S.ih);
  const tb = tk < 1
    ? await createImageBitmap(S.bitmap, {
        resizeWidth: Math.max(2, Math.round(S.iw * tk)),
        resizeHeight: Math.max(2, Math.round(S.ih * tk)),
      })
    : S.bitmap;
  S.thumbEngine.setImage(tb, tb.width, tb.height);
  S.thumbsFor = null;
  if (S.mode === 'filters') buildThumbs();

  /* إعادة التحليل: الإطار الجديد قد يغيّر التعريض والمشهد.
     عدد الوجوه يأتي من الكاشف لا من التحليل، فنحفظه. */
  const cv = document.createElement('canvas');
  cv.width = S.iw; cv.height = S.ih;
  cv.getContext('2d').drawImage(S.bitmap, 0, 0);
  const keep = S.stats ? { hasFace: S.stats.hasFace, faceCount: S.stats.faceCount } : null;
  S.stats = analyze(cv);
  if (keep) Object.assign(S.stats, keep);
  draw();
}

function syncInfo() {
  if (!S.stats) return;
  $('#sceneTag').textContent = SCENE_NAMES[S.stats.scene];
  $('#autoInfo').textContent = describe(S.stats);
  $('#btnAutoFilter').textContent = 'اضبط + «' + PRESET_BY_ID[suggestPreset(S.stats)].name + '»';
  $('#autoDetail').textContent = advice(S.stats);
  syncSave();
  syncCrop();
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

  /* ما تعلّمه عنك، مضافًا فوق الاقتراح */
  const bias = TASTE.biasFor(S.stats.scene);
  if (bias) {
    for (const id of Object.keys(bias)) {
      const def = PARAM_BY_ID[id];
      if (def) b[id] = clamp((b[id] || 0) + bias[id], def.min, def.max);
    }
  }
  S.base = b;
  S.proposed = { ...b };          // المرجع: ما اقترحه التطبيق بعد الميل
  syncTaste();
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

/* شاهد الانهيار.

   نموذج الترميم يبلغ بذاكرة المتصفح نحو ١٫١ ج.ب في ذروته (مقيس). على جوال
   ضيّق الذاكرة ينهي النظام اللسان بلا إنذار. وما كان يجعل ذلك كارثة أن
   النموذج — بعد تخزينه — يعمل تلقائيًا عند كل فتح صورة: انهيار، فإعادة
   تحميل، فانهيار… حتى يعرض سفاري «حدثت مشكلة بشكل متكرر».

   الحلّ: علامة تُكتب قبل أي عمل ثقيل وتُمحى بعد نجاحه. إن وجدناها عند
   الإقلاع فالمحاولة السابقة لم تكتمل — أي أن اللسان مات — فلا نعيدها
   تلقائيًا، ونقول للمستخدم ما جرى. */
const AI_MARK = 'adasa-ai-try';
const aiMark = {
  set() { try { localStorage.setItem(AI_MARK, String(+(localStorage.getItem(AI_MARK) || 0) + 1)); } catch { /* لا بأس */ } },
  clear() { try { localStorage.removeItem(AI_MARK); } catch { /* لا بأس */ } },
  fails() { try { return +(localStorage.getItem(AI_MARK) || 0); } catch { return 0; } },
};
const AI_CRASHED = aiMark.fails();      // يُقرأ مرّة عند الإقلاع، قبل أي كتابة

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
    const run = $('#btnAiRun');
    if (!has) {
      aiState(`${faceWord(S.aiFaces)} — غير مفعّل`);
      run.classList.add('hidden');
      return;
    }
    /* الزرّ يظهر ما لم يكن الترميم مطبَّقًا بالفعل على هذه الصورة. */
    run.classList.toggle('hidden', !!S.aiFull && S.aiFull !== S.src);
    if (AI_CRASHED) aiState('توقّف آخر مرة لضيق ذاكرة المتصفح — جرّب ثانية');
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
  await saveHistoryNow();      // قبل أثقل خطوة: إن مات اللسان بقي عملك
  aiMark.set();
  try {
    const r = await S.ai.enhance(S.src, { strength: S.aiAmt });
    aiMark.clear();            // وصلنا — فالذاكرة احتملته
    aiBar(null);
    if (!r.bitmap) {
      S.aiFaces = 0;
      aiState('لا يوجد وجه');
      $('#aiBox').classList.add('hidden');
      return;
    }
    if (S.aiFull && S.aiFull !== S.src) S.aiFull.close && S.aiFull.close();
    S.aiFull = r.bitmap;
    S.aiFaces = r.faces;
    await rebuildCrop();
    syncSave();
    aiState(`${faceWord(r.faces)} · ${ar((r.ms / 1000).toFixed(1))} ث`, 'on');
    $('#btnAiRun').classList.add('hidden');
  } catch (e) {
    aiBar(null);
    aiState('تعذّر');
    $('#btnAiRun').classList.remove('hidden');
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
      if (S.aiFull && S.aiFull !== S.src) S.aiFull.close && S.aiFull.close();
      S.aiFull = null;
      rebuildCrop().then(() => { syncSave(); aiState('متوقف'); });
    } else applyAI();
  }, 260);
}

/* ================= الذوق المتعلَّم ================= */
const photoWord = (n) =>
  n === 1 ? 'صورة واحدة' : n === 2 ? 'صورتين' : n <= 10 ? `${ar(n)} صور` : `${ar(n)} صورة`;

function syncTaste() {
  const box = $('#tasteNote');
  if (!S.stats) { box.classList.add('hidden'); return; }
  const st = TASTE.stats(S.stats.scene);
  if (!st.total) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  const traits = TASTE.topTraits(S.stats.scene);
  const scene = SCENE_NAMES[S.stats.scene];
  const el = $('#tasteText');
  el.innerHTML = '';
  if (!st.here) {
    el.textContent = `تعلّمت من ${photoWord(st.total)} — لا شيء بعد عن «${scene}»`;
    return;
  }
  const head = document.createElement('span');
  head.textContent = `من ${photoWord(st.here)} من «${scene}»: `;
  el.appendChild(head);
  if (!traits.length) {
    el.appendChild(document.createTextNode('اقتراحي يوافق ذوقك'));
    return;
  }
  traits.forEach((t, i) => {
    if (i) el.appendChild(document.createTextNode(' · '));
    const b = document.createElement('b');
    b.textContent = `${t.name} ${t.v > 0 ? '+' : '−'}${ar(Math.round(Math.abs(t.v) * 100))}`;
    el.appendChild(b);
  });
}

/* تُستدعى عند الحفظ أو المشاركة: صورة حفظتها صورة رضيت عنها */
function learnFromSave() {
  if (!S.stats || !S.proposed) return;
  try {
    const r = TASTE.learn(S.stats.scene, S.proposed, S.base);
    if (r) syncTaste();
  } catch { /* التعلّم تحسين لا شرط */ }
}

/* ================= السجلّ ================= */
function currentState() {
  return {
    base: S.base, presetId: S.presetId, presetAmt: S.presetAmt,
    crop: S.crop, strength: S.strength, quality: S.quality,
    aiAmt: S.aiAmt, aiOn: S.aiOn,
  };
}

function applyState(st) {
  if (!st) return;
  const d = defaults();
  S.base = { ...d, ...st.base, hsl: { ...d.hsl, ...(st.base && st.base.hsl) } };
  S.presetId = st.presetId || null;
  S.presetAmt = st.presetAmt == null ? 1 : st.presetAmt;
  S.strength = st.strength || 'balanced';
  S.quality = st.quality || 'high';
  S.aiAmt = st.aiAmt == null ? 0.75 : st.aiAmt;
  S.aiOn = st.aiOn !== false;

  $('#presetAmt').value = Math.round(S.presetAmt * 100);
  $('#presetAmtV').textContent = ar(Math.round(S.presetAmt * 100)) + '٪';
  $('#aiAmt').value = Math.round(S.aiAmt * 100);
  $('#aiAmtV').textContent = ar(Math.round(S.aiAmt * 100)) + '٪';
  $('#tglSkin').checked = (S.base.skin || 0) > 0;
  const sName = (STRENGTHS.find((x) => x.id === S.strength) || {}).name;
  $$('#strength button').forEach((b) => b.classList.toggle('on', b.textContent === sName));
  const qName = (QUALITIES.find((x) => x.id === S.quality) || {}).name;
  $$('#quality button').forEach((b) => b.classList.toggle('on', b.textContent === qName));

  S.proposed = { ...S.base };     // المرجع عند الاستئناف: ما عدتَ إليه
  buildCats(); buildSliders(); markThumbs(); syncInfo(); syncTaste(); draw();
}

/* مصغّرة من المظهر الحالي، بمحرّك المصغّرات نفسه */
async function histThumb() {
  try {
    const k = 220 / Math.max(S.iw, S.ih);
    const w = Math.max(2, Math.round(S.iw * Math.min(1, k)));
    const h = Math.max(2, Math.round(S.ih * Math.min(1, k)));
    if (!S.histScratch) S.histScratch = document.createElement('canvas');
    S.thumbEngine.renderToCanvas(effective(), w, h, S.histScratch);
    return await new Promise((r) => S.histScratch.toBlob(r, 'image/jpeg', 0.78));
  } catch { return null; }
}

let histTimer = 0;
function touchHistory() {
  if (!S.histId || S.restoring) return;
  clearTimeout(histTimer);
  histTimer = setTimeout(async () => {
    if (!S.histId) return;
    const thumb = await histThumb();
    await HIST.putItem({
      id: S.histId, ts: Date.now(), name: S.name,
      w: S.iw, h: S.ih, thumb, state: currentState(),
    });
    buildRecent();
  }, 1400);
}

/* حفظ فوريّ بلا انتظار الـ١٤٠٠ مللي. يُستدعى قبل كل عملية ثقيلة — تنزيل
   النموذج مثلًا — حتى لو أنهى المتصفح الصفحة لضيق الذاكرة وجدتَ عملك كما
   تركته في «آخر صورك». الأصل نفسه محفوظ منذ لحظة الفتح. */
async function saveHistoryNow() {
  if (!S.histId || S.restoring) return;
  clearTimeout(histTimer);
  try {
    const thumb = await histThumb();
    await HIST.putItem({
      id: S.histId, ts: Date.now(), name: S.name,
      w: S.iw, h: S.ih, thumb, state: currentState(),
    });
    buildRecent();
  } catch { /* الحفظ مساعدة، لا شرط */ }
}

let recentURLs = [];
async function buildRecent() {
  const row = $('#recentRow'), box = $('#recent');
  const items = await HIST.list();
  for (const u of recentURLs) URL.revokeObjectURL(u);
  recentURLs = [];
  row.innerHTML = '';
  box.classList.toggle('hidden', items.length === 0);
  for (const it of items) {
    const d = document.createElement('div');
    d.className = 'rc';
    const im = document.createElement('img');
    im.alt = it.name || 'صورة';
    im.decoding = 'async';
    if (it.thumb) { const u = URL.createObjectURL(it.thumb); recentURLs.push(u); im.src = u; }
    const cap = document.createElement('span');
    cap.textContent = HIST.when(it.ts);
    d.append(im, cap);
    d.onclick = () => resume(it);
    row.appendChild(d);
  }
}

/* العودة إلى شاشة البداية: الحالة محفوظة في السجلّ، فلا يضيع شيء */
function goHome() {
  clearTimeout(histTimer);
  if (S.histId && !S.restoring) {
    histThumb().then((thumb) => HIST.putItem({
      id: S.histId, ts: Date.now(), name: S.name, w: S.iw, h: S.ih,
      thumb, state: currentState(),
    })).then(buildRecent);
  }
  $('#editor').classList.add('hidden');
  $('#welcome').classList.remove('hidden');
  buildRecent();
}

async function resume(item) {
  spin(true);
  try {
    const blob = await HIST.getFile(item.id);
    if (!blob) { toast('تعذّر العثور على أصل هذه الصورة'); await HIST.remove(item.id); buildRecent(); return; }
    const f = new File([blob], (item.name || 'adasa') + '.jpg', { type: blob.type || 'image/jpeg' });
    await loadFile(f, { id: item.id, ts: item.ts, state: item.state, crop: item.state && item.state.crop });
    S.name = item.name || S.name;
  } catch (e) {
    toast('تعذّر الاستئناف: ' + e.message);
  } finally { spin(false); }
}

/* ================= لوحة القصّ ================= */
function syncCrop() {
  if (!S.bitmap) return;
  const bits = [`${ar(S.iw)} × ${ar(S.ih)}`];
  if (S.crop) {
    const pl = S.crop.platformId ? PLATFORMS.find((p) => p.id === S.crop.platformId) : null;
    bits.push(pl ? pl.name : 'إطار مخصّص');
    if (Math.abs(S.crop.angle) > 0.05) {
      bits.push(`تسوية ${ar(Math.abs(S.crop.angle).toFixed(1))}°`);
    }
  } else bits.push('الإطار الكامل');
  $('#cropInfo').textContent = bits.join(' · ');
  $('#btnCropClear').classList.toggle('hidden', !S.crop);

  const sug = $('#tiltSug');
  sug.innerHTML = '';
  if (!S.crop && worthSuggesting(S.tilt)) {
    sug.classList.remove('hidden');
    const t = document.createElement('span');
    t.textContent = `أرى ميلًا ${ar(Math.abs(S.tilt.angle).toFixed(1))}° — `;
    const b = document.createElement('button');
    b.textContent = 'سوِّه';
    b.onclick = straighten;
    sug.append(t, b);
  } else sug.classList.add('hidden');
}

function buildQuickPlats() {
  const el = $('#quickPlats');
  el.innerHTML = '';
  for (const p of PLATFORMS) {
    const b = document.createElement('button');
    b.textContent = p.name;
    b.className = S.crop && S.crop.platformId === p.id ? 'on' : '';
    b.onclick = () => openCrop(p.id);
    el.appendChild(b);
  }
}

/* تسوية الأفق بزرّ واحد: تدوير بأقلّ تكبير يُبقي الإطار ممتلئًا */
async function straighten() {
  if (!S.tilt || !S.src) return;
  const angle = -S.tilt.angle;
  const W = S.src.width, H = S.src.height;
  const vw = 1000, vh = (vw * H) / W;
  const v = { scale: minScale(W, H, vw, vh, angle), tx: 0, ty: 0, angle };
  const r = toRect(W, H, vw, vh, v);
  await setCrop({
    nx: r.cx / W, ny: r.cy / H, nw: r.w / W, nh: r.h / H, angle,
    cap: null, aspectId: 'orig', platformId: null, view: null, previewW: 0, previewH: 0,
  }, `سُوّيت ${ar(Math.abs(S.tilt.angle).toFixed(1))}°`);
}

async function setCrop(crop, msg) {
  spin(true);
  try {
    S.crop = crop;
    await rebuildCrop();
    syncInfo();
    buildQuickPlats();
    if (msg) toast(msg);
  } catch (e) {
    toast('تعذّر القصّ: ' + e.message);
  } finally { spin(false); }
}

/* لقطة من المظهر الحالي بالإطار الكامل — هي ما يراه المستخدم داخل الأداة.
   لا بدّ أن تكون غير مقصوصة حتى تبقى حالة القصّ مطلقة لا تراكمية. */
async function fullSnap() {
  const base = S.aiFull || S.src;
  const eng = S.engine;
  const swap = base !== S.bitmap;
  if (swap) eng.setImage(base, base.width, base.height);
  const k = Math.min(1, 1400 / Math.max(base.width, base.height));
  const w = Math.max(2, Math.round(base.width * k));
  const h = Math.max(2, Math.round(base.height * k));
  const c = document.createElement('canvas');
  eng.renderToCanvas(effective(), w, h, c);
  if (swap) eng.setImage(S.bitmap, S.iw, S.ih);
  fitCanvas(); draw();
  return c;
}

async function openCrop(preset) {
  if (!S.bitmap) return;
  spin(true);
  let img;
  try { img = await fullSnap(); }
  catch (e) { spin(false); toast('تعذّر فتح الأداة: ' + e.message); return; }
  spin(false);
  openCropper({
    img, srcW: S.src.width, srcH: S.src.height,
    tilt: S.tilt, crop: S.crop, preset: preset || null,
    onDone: (c) => setCrop(c, 'طُبِّق الإطار'),
  });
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
  if (m === 'crop') { syncCrop(); buildQuickPlats(); }
  if (m === 'save') syncSave();
  requestAnimationFrame(() => { fitCanvas(); draw(); });
}

/* ================= الحفظ ================= */
const QUALITIES = [
  { id: 'high', name: 'كاملة', max: 1 },
  { id: 'med', name: 'متوسطة ٢٠٤٨', max: 2048 },
  { id: 'web', name: 'للنشر ١٤٤٠', max: 1440 },
];

/* مقاس الحفظ: مقاس المنصّة إن اختِير، وإلا الجودة المطلوبة */
function exportSize() {
  const cap = S.crop && S.crop.cap;
  if (cap) return { w: cap.w, h: cap.h, fixed: true };
  const q = QUALITIES.find((x) => x.id === S.quality) || QUALITIES[0];
  let ow = S.iw, oh = S.ih;
  if (q.max > 1 && Math.max(ow, oh) > q.max) {
    const k = q.max / Math.max(ow, oh);
    ow = Math.round(ow * k); oh = Math.round(oh * k);
  }
  const CAP = 16000000;
  if (ow * oh > CAP) { const k = Math.sqrt(CAP / (ow * oh)); ow = Math.round(ow * k); oh = Math.round(oh * k); }
  return { w: Math.max(1, ow), h: Math.max(1, oh), fixed: false };
}

function syncSave() {
  if (!S.bitmap) return;
  const e = exportSize();
  const pl = S.crop && S.crop.platformId ? PLATFORMS.find((p) => p.id === S.crop.platformId) : null;
  $('#saveInfo').textContent = `${ar(e.w)} × ${ar(e.h)} بكسل` + (pl ? ` · مقاس ${pl.name}` : '');
  $('#quality').classList.toggle('dim', e.fixed);

  const note = $('#exifNote');
  if (!S.exif) {
    note.textContent = 'لا بيانات EXIF في الأصل — لن يُضاف شيء.';
  } else {
    const info = describeExif(S.exif);
    const kept = [info && info.cam, info && info.date].filter(Boolean).join(' · ');
    note.textContent = (kept ? `تُحفظ بيانات الأصل (${kept}) و` : 'تُحفظ بيانات الأصل و')
      + (S.hadGPS ? 'يُحذف موقع الالتقاط.' : 'لا موقع فيها أصلًا.');
  }
}

async function exportBlob() {
  const { w: ow, h: oh } = exportSize();
  const out = document.createElement('canvas');
  S.engine.renderToCanvas(effective(), ow, oh, out);
  fitCanvas(); draw();   // استعادة المعاينة
  let blob = await new Promise((res) => out.toBlob(res, 'image/jpeg', 0.94));

  /* أعِد بيانات الأصل بلا موقع ولا مصغّرة */
  if (S.exif && blob) {
    try {
      const clean = sanitize(S.exif, { width: ow, height: oh });
      if (clean) {
        const bytes = inject(new Uint8Array(await blob.arrayBuffer()), clean);
        blob = new Blob([bytes], { type: 'image/jpeg' });
      }
    } catch { /* الصورة أهمّ من بياناتها */ }
  }
  return { blob, w: ow, h: oh };
}

async function doShare() {
  spin(true);
  try {
    const { blob } = await exportBlob();
    const f = new File([blob], `${S.name}-adasa.jpg`, { type: 'image/jpeg' });
    if (navigator.canShare && navigator.canShare({ files: [f] })) {
      await navigator.share({ files: [f] });
    } else { download(blob); toast('المشاركة غير مدعومة — حُفظت الصورة'); }
    learnFromSave();
  } catch (e) {
    if (e && e.name !== 'AbortError') toast('تعذّرت المشاركة: ' + e.message);
  } finally { spin(false); }
}

async function doDownload() {
  spin(true);
  try {
    const { blob, w, h } = await exportBlob();
    download(blob);
    learnFromSave();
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
      syncSave();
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
  /* صورة أخرى: إلى شاشة البداية إن كان فيها سجلّ يُستأنف، وإلا إلى المنتقي */
  $('#btnNew').onclick = async () => {
    const items = await HIST.list();
    if (items.length) goHome();
    else $('#file').click();
  };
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
    await saveHistoryNow();      // قبل أثقل خطوة في التطبيق
    try {
      await S.ai.loadModel();
      $('#aiAsk').classList.add('hidden');
      $('#aiBody').classList.remove('hidden');
      await applyAI();
    } catch (e) {
      aiBar(null);
      aiState('تعذّر التنزيل');
      const m = String((e && e.message) || e);
      toast(/memory|allocat|RangeError|قصور/i.test(m)
        ? 'لم تتّسع ذاكرة المتصفح للنموذج. أغلق الألسنة الأخرى وحاول ثانية — وبقيّة التطبيق تعمل كاملًا بدونه.'
        : 'تعذّر تنزيل النموذج: ' + m);
    } finally { $('#btnAiGet').disabled = false; }
  };

  $('#btnAiRun').onclick = () => applyAI();

  $('#btnCrop').onclick = () => openCrop(null);
  $('#btnCropClear').onclick = () => setCrop(null, 'عاد الإطار الكامل');
  $('#btnShare').onclick = doShare;
  $('#btnDownload').onclick = doDownload;
  $$('#modes button').forEach((b) => { b.onclick = () => setMode(b.dataset.mode); });

  S.ai = new FaceAI();
  S.ai.onStage = (d) => {
    if (d.type === 'progress' && d.label === 'gen') aiBar(d.pct);
    else if (d.type === 'stage') aiState(d.text, 'busy');
  };

  $('#btnTasteReset').onclick = () => {
    TASTE.reset();
    syncTaste();
    if (S.stats) applyAuto(false, true);
    toast('نسيتُ ما تعلّمته');
  };
  $('#btnHistClear').onclick = async () => {
    await HIST.clear();
    S.histId = null;
    buildRecent();
    toast('مُسح السجلّ');
  };

  initSegments();
  initCompare();
  buildRecent();
  buildCats();
  buildEditTabs();
  /* ارتفاع اللوحة يتغيّر مع محتواها، فيتغيّر المسرح بعد أن يكون
     الكانفاس قد قيس. مراقب الحجم يلاحق ذلك بدل تخمين التوقيت. */
  if (window.ResizeObserver) {
    let last = '';
    new ResizeObserver((e) => {
      if (!S.bitmap) return;
      const r = e[0].contentRect;
      const key = Math.round(r.width) + 'x' + Math.round(r.height);
      if (key === last) return;
      last = key;
      fitCanvas(); draw();
    }).observe($('#stage'));
  }
  window.addEventListener('resize', () => { if (S.bitmap) { fitCanvas(); draw(); } });
  window.addEventListener('orientationchange', () => setTimeout(() => { if (S.bitmap) { fitCanvas(); draw(); } }, 250));

  if ('serviceWorker' in navigator) {
    /* عامل الخدمة يضيف ترويسات العزل، فيستعمل النموذج أكثر من نواة.
       لا تسري إلا على صفحة حمّلها هو، ولذلك كانت هنا إعادة تحميل واحدة.

       حُذفت: إعادة التحميل كانت تقع أحيانًا ومعرض الصور مفتوح، فتضيع
       الصورة قبل أن تصل ويعود المستخدم إلى البداية. العزل يسري وحده في
       الزيارة التالية بلا إعادة تحميل، وثمنه أن الزيارة الأولى وحدها
       تعمل بنواة واحدة. صورة المستخدم أغلى من ثوانٍ في أول مرة. */
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}
init();
window.__adasa = S;
window.__eff = effective;   // للاختبار
