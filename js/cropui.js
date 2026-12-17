/* واجهة القصّ: نافذة ثابتة في الوسط والصورة تتحرّك خلفها.

   تُفتح فوق شاشة التحرير، وتعمل على لقطة من المعاينة الحالية (بالفلتر
   والتعديلات)، حتى يرى المستخدم ما سيقصّه فعلًا. ما يُعاد ليس بكسلات
   بل مستطيل منسوب إلى أبعاد الصورة، فيُطبَّق بعدها على الدقّة الكاملة. */

import {
  ASPECTS, PLATFORMS, minScale, toRect, clampView, outputSize,
} from './crop.js';
import { worthSuggesting } from './tilt.js';

const $ = (s) => document.querySelector(s);
const ar = (n) => Number(n).toLocaleString('ar-EG');
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

const L = {
  open: false, img: null, W: 0, H: 0, srcW: 0, srcH: 0,
  aspect: null, aspectId: 'orig', platformId: null,
  v: { scale: 1, tx: 0, ty: 0, angle: 0 },
  tilt: null, onDone: null, pointers: new Map(), gesture: null, built: false,
};

/* ===== الهندسة ===== */
function ratio() {
  return L.aspect == null ? L.W / L.H : L.aspect;
}

function layout() {
  const st = $('#crStage');
  const r = st.getBoundingClientRect();
  L.aw = Math.max(40, r.width);
  L.ah = Math.max(40, r.height);
  const availW = L.aw - 34, availH = L.ah - 34;
  const rr = ratio();
  let vw = availW, vh = vw / rr;
  if (vh > availH) { vh = availH; vw = vh * rr; }
  L.vw = vw; L.vh = vh;

  const cv = $('#crCv');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  L.dpr = dpr;
  cv.style.width = L.aw + 'px';
  cv.style.height = L.ah + 'px';
  cv.width = Math.round(L.aw * dpr);
  cv.height = Math.round(L.ah * dpr);
}

function fix() {
  L.v = clampView(L.W, L.H, L.vw, L.vh, L.v);
}

function render() {
  const cv = $('#crCv');
  if (!cv || !L.img) return;
  const x = cv.getContext('2d');
  x.setTransform(L.dpr, 0, 0, L.dpr, 0, 0);
  x.clearRect(0, 0, L.aw, L.ah);

  const cx = L.aw / 2, cy = L.ah / 2;
  x.save();
  x.translate(cx + L.v.tx, cy + L.v.ty);
  x.rotate((L.v.angle * Math.PI) / 180);
  x.scale(L.v.scale, L.v.scale);
  x.imageSmoothingEnabled = true;
  x.imageSmoothingQuality = 'high';
  x.drawImage(L.img, -L.W / 2, -L.H / 2);
  x.restore();

  /* تعتيم ما خارج النافذة */
  const wx = cx - L.vw / 2, wy = cy - L.vh / 2;
  x.fillStyle = 'rgba(8,8,10,.64)';
  x.beginPath();
  x.rect(0, 0, L.aw, L.ah);
  x.rect(wx, wy, L.vw, L.vh);
  x.fill('evenodd');

  /* أثلاث + إطار */
  x.strokeStyle = 'rgba(255,255,255,.26)';
  x.lineWidth = 1;
  x.beginPath();
  for (let i = 1; i < 3; i++) {
    const gx = wx + (L.vw * i) / 3, gy = wy + (L.vh * i) / 3;
    x.moveTo(gx, wy); x.lineTo(gx, wy + L.vh);
    x.moveTo(wx, gy); x.lineTo(wx + L.vw, gy);
  }
  x.stroke();

  x.strokeStyle = 'rgba(255,255,255,.9)';
  x.lineWidth = 2;
  x.strokeRect(wx + 1, wy + 1, L.vw - 2, L.vh - 2);
  /* زوايا */
  const k = Math.min(22, L.vw / 5, L.vh / 5);
  x.lineWidth = 3.5;
  x.beginPath();
  for (const [ox, oy, sx, sy] of [[0, 0, 1, 1], [L.vw, 0, -1, 1], [0, L.vh, 1, -1], [L.vw, L.vh, -1, -1]]) {
    x.moveTo(wx + ox + sx * k, wy + oy);
    x.lineTo(wx + ox, wy + oy);
    x.lineTo(wx + ox, wy + oy + sy * k);
  }
  x.stroke();
}

/* المستطيل المنسوب — هذا ما يُسلَّم للتطبيق */
function result() {
  const rect = toRect(L.W, L.H, L.vw, L.vh, L.v);
  const pl = L.platformId ? PLATFORMS.find((p) => p.id === L.platformId) : null;
  return {
    nx: rect.cx / L.W, ny: rect.cy / L.H,
    nw: rect.w / L.W, nh: rect.h / L.H,
    angle: rect.angle,
    cap: pl ? { w: pl.w, h: pl.h } : null,
    aspectId: L.aspectId, platformId: L.platformId,
    view: { ...L.v }, previewW: L.W, previewH: L.H,
  };
}

/** يحوّل المستطيل المنسوب إلى بكسلات صورة بأبعاد W×H */
export function rectFor(c, W, H) {
  return { cx: c.nx * W, cy: c.ny * H, w: c.nw * W, h: c.nh * H, angle: c.angle };
}

/** مقاس الناتج لهذا القصّ على صورة بأبعاد W×H */
export function sizeFor(c, W, H) {
  return outputSize(rectFor(c, W, H), c.cap);
}

/* ===== التحكّم باللمس ===== */
function attach() {
  const cv = $('#crCv');

  cv.addEventListener('pointerdown', (e) => {
    cv.setPointerCapture(e.pointerId);
    L.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (L.pointers.size === 2) {
      const [a, b] = [...L.pointers.values()];
      L.gesture = {
        d: Math.hypot(a.x - b.x, a.y - b.y),
        mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2,
        scale: L.v.scale, tx: L.v.tx, ty: L.v.ty,
      };
    }
    e.preventDefault();
  });

  cv.addEventListener('pointermove', (e) => {
    const prev = L.pointers.get(e.pointerId);
    if (!prev) return;
    const now = { x: e.clientX, y: e.clientY };

    if (L.pointers.size === 1) {
      L.v.tx += now.x - prev.x;
      L.v.ty += now.y - prev.y;
      L.pointers.set(e.pointerId, now);
      fix(); render();
    } else if (L.pointers.size === 2 && L.gesture) {
      L.pointers.set(e.pointerId, now);
      const [a, b] = [...L.pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const g = L.gesture;
      const k = clamp(d / Math.max(1, g.d), 0.2, 8);
      /* كبّر حول نقطة المنتصف بين الإصبعين */
      const cx = L.aw / 2, cy = L.ah / 2;
      const ax = g.mx - cx - g.tx, ay = g.my - cy - g.ty;
      L.v.scale = g.scale * k;
      L.v.tx = g.tx + (mx - g.mx) + ax * (1 - k);
      L.v.ty = g.ty + (my - g.my) + ay * (1 - k);
      fix(); render();
    }
    e.preventDefault();
  });

  const up = (e) => {
    L.pointers.delete(e.pointerId);
    if (L.pointers.size < 2) L.gesture = null;
    if (L.pointers.size === 1) {
      const [only] = [...L.pointers.keys()];
      L.pointers.set(only, L.pointers.get(only));
    }
  };
  cv.addEventListener('pointerup', up);
  cv.addEventListener('pointercancel', up);

  cv.addEventListener('wheel', (e) => {
    e.preventDefault();
    const k = clamp(1 - e.deltaY / 500, 0.8, 1.25);
    const cx = L.aw / 2, cy = L.ah / 2;
    const ax = e.clientX - cx - L.v.tx, ay = e.clientY - cy - L.v.ty;
    L.v.scale *= k;
    L.v.tx += ax * (1 - k);
    L.v.ty += ay * (1 - k);
    fix(); render();
  }, { passive: false });
}

/* ===== شرائح النسب والمنصات ===== */
function chips() {
  const asp = $('#crAspects');
  asp.innerHTML = '';
  for (const a of ASPECTS) {
    const b = document.createElement('button');
    b.textContent = a.name;
    b.className = a.id === L.aspectId && !L.platformId ? 'on' : '';
    b.onclick = () => setAspect(a.id, a.r, null);
    asp.appendChild(b);
  }
  const pl = $('#crPlats');
  pl.innerHTML = '';
  for (const p of PLATFORMS) {
    const b = document.createElement('button');
    b.textContent = p.name;
    b.className = p.id === L.platformId ? 'on' : '';
    b.onclick = () => setAspect(p.id, p.r, p.id);
    pl.appendChild(b);
  }
}

function setAspect(id, r, platformId) {
  /* احفظ نسبة التكبير عن الحدّ الأدنى حتى لا يقفز الإطار */
  const k = L.v.scale / minScale(L.W, L.H, L.vw, L.vh, L.v.angle);
  L.aspectId = platformId ? ASPECTS.find((a) => a.r === r)?.id || id : id;
  L.platformId = platformId || null;
  L.aspect = r;
  layout();
  L.v.scale = k * minScale(L.W, L.H, L.vw, L.vh, L.v.angle);
  fix(); chips(); render(); info();
}

function info() {
  const o = sizeFor(result(), L.srcW, L.srcH);
  const pl = L.platformId ? PLATFORMS.find((p) => p.id === L.platformId) : null;
  $('#crSize').textContent = `${ar(o.w)} × ${ar(o.h)}` + (pl ? ` · ${pl.name}` : '');
}

/* ===== الميل ===== */
function setTilt(deg, fromSlider) {
  L.v.angle = clamp(deg, -15, 15);
  if (!fromSlider) $('#crTilt').value = L.v.angle.toFixed(1);
  $('#crTiltV').textContent = ar(L.v.angle.toFixed(1)) + '°';
  $('#crTiltRow').classList.toggle('act', Math.abs(L.v.angle) > 0.05);
  fix(); render(); info();
}

function suggestion() {
  const el = $('#crTiltSug');
  if (!worthSuggesting(L.tilt)) { el.classList.add('hidden'); return; }
  const fix0 = -L.tilt.angle;
  el.classList.remove('hidden');
  el.innerHTML = '';
  const t = document.createElement('span');
  t.textContent = `أرى ميلًا ${ar(Math.abs(L.tilt.angle).toFixed(1))}° — `;
  const b = document.createElement('button');
  b.textContent = 'سوِّه';
  b.onclick = () => { setTilt(fix0); el.classList.add('hidden'); };
  el.append(t, b);
}

/* ===== البناء والفتح ===== */
function build() {
  if (L.built) return;
  L.built = true;
  attach();
  $('#crCancel').onclick = close;
  $('#crDone').onclick = () => {
    const r = result();
    close();
    L.onDone && L.onDone(r);
  };
  $('#crTilt').oninput = (e) => setTilt(Number(e.target.value), true);
  $('#crTilt').ondblclick = () => setTilt(0);
  $('#crReset').onclick = () => {
    L.v.angle = 0;
    L.v.tx = 0; L.v.ty = 0;
    setAspect('orig', null, null);
    setTilt(0);
    suggestion();
  };
  window.addEventListener('resize', () => {
    if (!L.open) return;
    const k = L.v.scale / minScale(L.W, L.H, L.vw, L.vh, L.v.angle);
    layout();
    L.v.scale = k * minScale(L.W, L.H, L.vw, L.vh, L.v.angle);
    fix(); render();
  });
}

/**
 * @param o.img      لقطة المعاينة (ImageBitmap أو Canvas)
 * @param o.srcW/H   أبعاد الصورة الحقيقية، لعرض مقاس الناتج
 * @param o.tilt     نتيجة detectTilt أو null
 * @param o.crop     قصّ سابق لاستئنافه أو null
 * @param o.onDone   تُستدعى بالمستطيل المنسوب
 */
export function openCropper(o) {
  build();
  L.img = o.img;
  L.W = o.img.width; L.H = o.img.height;
  L.srcW = o.srcW || L.W; L.srcH = o.srcH || L.H;
  L.tilt = o.tilt || null;
  L.onDone = o.onDone;
  L.open = true;

  const prev = o.crop;
  L.aspectId = prev ? prev.aspectId : 'orig';
  L.platformId = prev ? prev.platformId : null;
  const found = L.platformId
    ? PLATFORMS.find((p) => p.id === L.platformId)
    : ASPECTS.find((a) => a.id === L.aspectId);
  L.aspect = found ? found.r : null;

  /* مقاس جاهز مطلوب مباشرة: ابدأ بإطار نظيف بنسبته */
  let fresh = false;
  if (o.preset) {
    const pl = PLATFORMS.find((x) => x.id === o.preset);
    if (pl) {
      L.platformId = pl.id;
      L.aspect = pl.r;
      L.aspectId = (ASPECTS.find((a) => a.r === pl.r) || { id: 'orig' }).id;
      fresh = true;
    }
  }

  $('#cropper').classList.remove('hidden');
  layout();

  if (fresh) {
    const ang = prev ? prev.angle : 0;
    L.v = { scale: minScale(L.W, L.H, L.vw, L.vh, ang), tx: 0, ty: 0, angle: ang };
  } else if (prev && prev.view && prev.previewW === L.W) {
    L.v = { ...prev.view };
  } else if (prev) {
    /* لقطة بأبعاد مختلفة: أعد بناء الحالة من المستطيل المنسوب */
    const scale = L.vw / (prev.nw * L.W);
    const a = (prev.angle * Math.PI) / 180;
    const ox = (prev.nx * L.W - L.W / 2) * scale, oy = (prev.ny * L.H - L.H / 2) * scale;
    L.v = {
      scale, angle: prev.angle,
      tx: -(ox * Math.cos(a) - oy * Math.sin(a)),
      ty: -(ox * Math.sin(a) + oy * Math.cos(a)),
    };
  } else {
    L.v = { scale: minScale(L.W, L.H, L.vw, L.vh, 0), tx: 0, ty: 0, angle: 0 };
  }

  fix();
  chips();
  setTilt(L.v.angle);
  suggestion();
  render();
  info();
}

export function close() {
  L.open = false;
  L.pointers.clear();
  L.gesture = null;
  $('#cropper').classList.add('hidden');
}

export const isOpen = () => L.open;
