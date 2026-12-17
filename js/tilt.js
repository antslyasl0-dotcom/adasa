/* كشف ميل الصورة عبر إيجاد خطوط مستقيمة فعلية.

   المحاولة الأولى كانت هيستوغرام زوايا الحوافّ. أدقّ نتائجه كانت على صورة
   طعام (خطأ ٠–١٫٤°) وأسوأها على سيلفي (خطأ يصل ١٠°) — وهذا متوقّع، فالوجه
   لا أفق فيه. المشكلة أن الهيستوغرام لا يملك ما يميّز الحالتين: فيه زوايا
   في الحالتين، وكل مقاييس الثقة التي جُرّبت عليه لم تفصل بينهما.

   الحل: لا نقيس الزوايا، بل نجد الخطوط. خط مستقيم طويل مدعوم ببكسلات
   متّصلة شيء يمكن التحقّق منه وقياس طوله. فالثقة تصير كمّية حقيقية:
   كم خطًّا طويلًا وُجد، وكم تتّفق زواياها. سيلفي لا تعطي خطوطًا طويلة،
   فلا اقتراح — وهذا هو السلوك الصحيح. */

const DEG = 180 / Math.PI;

/* يحوّل الصورة إلى رمادي مصغّر + تدرّجات سوبل */
function edges(src, maxSide) {
  const k = Math.min(1, maxSide / Math.max(src.width, src.height));
  const w = Math.max(32, Math.round(src.width * k));
  const h = Math.max(32, Math.round(src.height * k));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const cx = c.getContext('2d', { willReadFrequently: true });
  cx.drawImage(src, 0, 0, w, h);
  const px = cx.getImageData(0, 0, w, h).data;

  const g = new Float32Array(w * h);
  for (let i = 0, n = w * h; i < n; i++) {
    g[i] = (px[i * 4] * 0.299 + px[i * 4 + 1] * 0.587 + px[i * 4 + 2] * 0.114) / 255;
  }
  const mag = new Float32Array(w * h);
  const ang = new Float32Array(w * h);       // اتجاه الحافّة بالدرجات
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = (g[i - w + 1] + 2 * g[i + 1] + g[i + w + 1]) - (g[i - w - 1] + 2 * g[i - 1] + g[i + w - 1]);
      const gy = (g[i + w - 1] + 2 * g[i + w] + g[i + w + 1]) - (g[i - w - 1] + 2 * g[i - w] + g[i - w + 1]);
      mag[i] = Math.hypot(gx, gy);
      ang[i] = Math.atan2(gy, gx) * DEG + 90;   // عمودي على التدرّج
    }
  }
  return { w, h, mag, ang };
}

/* عتبة عند المئين المطلوب من قوّة الحوافّ */
function threshold(mag, keep) {
  const s = [];
  for (let i = 0; i < mag.length; i += 3) s.push(mag[i]);
  s.sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * (1 - keep)))] || 0.2;
}

/* يبحث عن خطوط شبه أفقية بزاوية ضمن ±RANGE.
   تصويت موجَّه بالتدرّج: كل بكسل حافّة يصوّت لزاويته هو فقط، لا لكل الزوايا —
   أسرع وأحدّ. ثم يُتحقّق من كل مرشّح بالسير على الخط وقياس الدعم الفعلي. */
function findLines(E, RANGE, minFrac) {
  const { w, h, mag, ang } = E;
  const thr = threshold(mag, 0.10);
  const STEP = 0.5;                                  // دقّة الزاوية
  const nT = Math.round(2 * RANGE / STEP) + 1;
  const nR = Math.ceil(Math.hypot(w, h)) + 1;
  const off = Math.ceil(nR / 2);
  const acc = new Float32Array(nT * nR);

  const mx = Math.max(2, (w * 0.03) | 0), my = Math.max(2, (h * 0.03) | 0);
  for (let y = my; y < h - my; y++) {
    for (let x = mx; x < w - mx; x++) {
      const i = y * w + x;
      if (mag[i] < thr) continue;
      let a = ((ang[i] % 180) + 270) % 180 - 90;     // إلى [-90, 90)
      if (a < -RANGE || a > RANGE) continue;
      const ti = Math.round((a + RANGE) / STEP);
      const t = (ti * STEP - RANGE) / DEG;
      const r = Math.round(-x * Math.sin(t) + y * Math.cos(t)) + off;
      if (r < 0 || r >= nR) continue;
      const base = ti * nR + r;
      acc[base] += mag[i];
      if (r > 0) acc[base - 1] += mag[i] * 0.5;
      if (r < nR - 1) acc[base + 1] += mag[i] * 0.5;
    }
  }

  /* أقوى المرشّحين، مع كبح الجوار حتى لا يتكرّر الخط نفسه */
  const cand = [];
  for (let ti = 0; ti < nT; ti++) {
    for (let r = 1; r < nR - 1; r++) {
      const v = acc[ti * nR + r];
      if (v <= 0) continue;
      if (v < acc[ti * nR + r - 1] || v < acc[ti * nR + r + 1]) continue;
      cand.push({ ti, r, v });
    }
  }
  cand.sort((a, b) => b.v - a.v);

  const lines = [];
  const used = [];
  const minLen = minFrac * w;
  for (const c of cand) {
    if (lines.length >= 24) break;
    if (used.some((u) => Math.abs(u.ti - c.ti) < 6 && Math.abs(u.r - c.r) < 6)) continue;
    used.push(c);
    const deg = c.ti * STEP - RANGE;
    const t = deg / DEG;
    const sin = Math.sin(t), cos = Math.cos(t);
    const rho = c.r - off;

    /* سر على الخط وقِس أطول امتداد مدعوم فعليًا.
       الحوافّ الحقيقية متعرّجة وفيها فجوات (انقطاع، حجب، ضوء)، فنتسامح مع
       فجوة قصيرة متّصلة بدل قطع الامتداد عند أول بكسل ضائع. */
    let run = 0, best = 0, support = 0, gap = 0;
    const maxGap = Math.max(3, w * 0.02);
    for (let x = 0; x < w; x++) {
      const y = Math.round((rho + x * sin) / cos);
      let hit = false;
      for (let dy = -2; dy <= 2 && !hit; dy++) {
        const yy = y + dy;
        if (yy < 1 || yy >= h - 1) continue;
        const i = yy * w + x;
        if (mag[i] < thr) continue;
        const a = ((ang[i] % 180) + 270) % 180 - 90;
        if (Math.abs(a - deg) < 5) hit = true;
      }
      if (hit) { run++; support++; gap = 0; if (run > best) best = run; }
      else if (++gap <= maxGap) run++;               // فجوة قصيرة لا تقطع الخط
      else { run = 0; gap = 0; }
    }
    if (best >= minLen) lines.push({ deg, length: best / w, support: support / w });
  }
  return lines;
}

/* يقلب المحورين: الخطوط الرأسية تصير أفقية فتُكشف بنفس الروتين */
function transpose(E) {
  const { w, h, mag, ang } = E;
  const m2 = new Float32Array(w * h), a2 = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      m2[x * h + y] = mag[y * w + x];
      a2[x * h + y] = 90 - ang[y * w + x];           // الانعكاس حول القطر
    }
  }
  return { w: h, h: w, mag: m2, ang: a2 };
}

/**
 * يرجّع { angle, confidence, lines } — الزاوية بالدرجات، موجبها يعني أن
 * تصحيح الصورة يقتضي تدويرها بـ −angle.
 */
export function detectTilt(src, { maxSide = 520, range = 15, minFrac = 0.17 } = {}) {
  const E = edges(src, maxSide);
  const hor = findLines(E, range, minFrac);
  const ver = findLines(transpose(E), range, minFrac).map((l) => ({ ...l, deg: -l.deg }));
  const all = [...hor, ...ver];
  if (!all.length) return { angle: 0, confidence: 0, lines: 0 };

  /* الزاوية المرجّحة بأطوال الخطوط، حول أقوى تجمّع */
  all.sort((a, b) => b.length - a.length);
  const anchor = all[0].deg;
  const near = all.filter((l) => Math.abs(l.deg - anchor) <= 3);
  let num = 0, den = 0;
  for (const l of near) { num += l.deg * l.length; den += l.length; }
  const angle = num / den;

  /* الثقة من كمّيات يمكن التحقّق منها: كم خطًّا اتّفق، وكم طولها،
     وكم نصيبها من كل الخطوط الموجودة. */
  const total = all.reduce((s, l) => s + l.length, 0);
  const agree = den / total;
  const mass = Math.min(1, den / 1.6);
  const count = Math.min(1, near.length / 4);
  const confidence = Math.max(0, Math.min(1, agree * mass * count * 1.6));

  return {
    angle: Math.abs(angle) < 0.3 ? 0 : +angle.toFixed(2),
    confidence: +confidence.toFixed(2),
    lines: near.length,
  };
}

/* العتبة التي صمد عندها القياس: فوقها كان الخطأ أقل من درجة ونصف في
   معظم الحالات على صور حقيقية. تحتها لا يُقترح شيء — وهو السلوك الصحيح
   لصورة لا مستقيمات فيها. */
export const TILT_MIN_CONFIDENCE = 0.55;
export const worthSuggesting = (t) =>
  !!t && t.confidence >= TILT_MIN_CONFIDENCE && Math.abs(t.angle) >= 0.5;
