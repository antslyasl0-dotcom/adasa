/* تحليل الصورة: هيستوغرام، قصّ، توازن أبيض، تشويش، حدّة، تصنيف المشهد.
   كل شيء يُحسب على نسخة مصغّرة (٢٥٦ بكسل) فيكون فوريًا حتى على الجوال. */

const N = 256;

/* ===== قراءة البكسلات من نسخة مصغّرة ===== */
export function sample(img, side = N) {
  const w = img.naturalWidth || img.width, hgt = img.naturalHeight || img.height;
  const sc = Math.min(1, side / Math.max(w, hgt));
  const sw = Math.max(8, Math.round(w * sc)), sh = Math.max(8, Math.round(hgt * sc));
  const c = document.createElement('canvas');
  c.width = sw; c.height = sh;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, sw, sh);
  return { data: ctx.getImageData(0, 0, sw, sh).data, w: sw, h: sh, aspect: w / hgt };
}

const lum = (r, g, b) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

/* HSV سريع */
function hsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let hh = 0;
  if (d > 1e-6) {
    if (mx === r) hh = ((g - b) / d + 6) % 6;
    else if (mx === g) hh = (b - r) / d + 2;
    else hh = (r - g) / d + 4;
    hh *= 60;
  }
  return [hh, mx > 0 ? d / mx : 0, mx];
}

/* ===== التحليل الكامل ===== */
export function analyze(img) {
  const { data, w, h, aspect } = sample(img);
  const px = w * h;
  const hist = new Float32Array(N);
  const histC = new Float32Array(N);   // هيستوغرام الكتل الوسطى — قياس مركزي كالكاميرا
  let sr = 0, sg = 0, sb = 0, sl = 0, ssat = 0;
  let clipLo = 0, clipHi = 0;
  const L = new Float32Array(px);

  // كتل مكانية ٣×٣ لمعرفة أين تتركّز الألوان
  const cellSkin = new Float32Array(9), cellBlue = new Float32Array(9), cellN = new Float32Array(9);
  const cellWarm = new Float32Array(9);
  let skinPx = 0, skyPx = 0, greenPx = 0, warmSatPx = 0, neonPx = 0, neonCool = 0, skinL = 0;

  for (let i = 0, p = 0; i < px; i++, p += 4) {
    const r = data[p], g = data[p + 1], b = data[p + 2];
    const l = lum(r, g, b);
    L[i] = l;
    hist[Math.min(255, (l * 255) | 0)]++;
    sr += r; sg += g; sb += b; sl += l;
    if (l < 0.004) clipLo++;
    if (l > 0.996) clipHi++;

    const [hu, sa, va] = hsv(r, g, b);
    ssat += sa;

    const x = (i % w), y = (i / w) | 0;
    const cell = Math.min(2, (y * 3 / h) | 0) * 3 + Math.min(2, (x * 3 / w) | 0);
    cellN[cell]++;
    if (cell === 1 || cell === 3 || cell === 4 || cell === 5 || cell === 7) {
      histC[Math.min(255, (l * 255) | 0)]++;
    }

    // بشرة: تدرّج ٥–٥٠°، تشبّع متوسط، سطوع غير منخفض
    if (hu >= 5 && hu <= 50 && sa > 0.14 && sa < 0.68 && va > 0.28 && r > g && g > b) {
      skinPx++; cellSkin[cell]++; skinL += l;
    }
    // سماء: أزرق/سماوي ساطع
    if (hu >= 180 && hu <= 250 && sa > 0.1 && va > 0.42) { skyPx++; cellBlue[cell]++; }
    // نبات
    if (hu >= 70 && hu <= 165 && sa > 0.18) greenPx++;
    // ألوان دافئة مشبعة (طعام غالبًا)
    if (((hu >= 0 && hu <= 45) || hu >= 340) && sa > 0.35 && va > 0.3) { warmSatPx++; cellWarm[cell]++; }
    // نيون: تشبّع عالٍ جدًا على خلفية مظلمة
    if (sa > 0.55 && va > 0.55) { neonPx++; if (hu >= 170 && hu <= 330) neonCool++; }
  }

  const mean = { r: sr / px / 255, g: sg / px / 255, b: sb / px / 255 };
  const meanL = sl / px, meanSat = ssat / px;

  /* النسب المئوية */
  const cum = new Float32Array(N);
  let acc = 0;
  for (let i = 0; i < N; i++) { acc += hist[i]; cum[i] = acc / px; }
  const pct = (q) => { for (let i = 0; i < N; i++) if (cum[i] >= q) return i / 255; return 1; };
  const aboveHi = 1 - cum[224];
  const blackMass = cum[8];           // ما دون ٠٫٠٣ — السواد الحقيقي
  let accC = 0, cPx = 0;
  for (let i = 0; i < N; i++) cPx += histC[i];
  const cumC = new Float32Array(N);
  for (let i = 0; i < N; i++) { accC += histC[i]; cumC[i] = accC / Math.max(1, cPx); }
  const pctC = (q) => { for (let i = 0; i < N; i++) if (cumC[i] >= q) return i / 255; return 1; };
  const p50c = pctC(0.5);       // ما فوق ٠٫٨٨ — الإبرازات المعرّضة للحرق
  const p = {
    p002: pct(0.002), p01: pct(0.01), p05: pct(0.05), p25: pct(0.25),
    p50: pct(0.5), p75: pct(0.75), p95: pct(0.95), p99: pct(0.99), p998: pct(0.998),
  };

  /* حدّة وتشويش: لابلاس على الإضاءة */
  let lapSum = 0, lapSq = 0, lapN = 0, flatHF = 0, flatN = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const c = L[i];
      const lp = 4 * c - L[i - 1] - L[i + 1] - L[i - w] - L[i + w];
      lapSum += lp; lapSq += lp * lp; lapN++;
      // مناطق مسطّحة: تباين محلي منخفض ⇒ أي تردّد عالٍ فيها تشويش
      const localRange = Math.max(L[i - 1], L[i + 1], L[i - w], L[i + w]) -
                         Math.min(L[i - 1], L[i + 1], L[i - w], L[i + w]);
      if (localRange < 0.06) { flatHF += Math.abs(lp); flatN++; }
    }
  }
  const lapVar = lapN ? lapSq / lapN - (lapSum / lapN) ** 2 : 0;
  const sharpness = Math.sqrt(lapVar);              // ~0.01 ضبابية، ~0.08+ حادّة
  const noise = flatN ? flatHF / flatN : 0;          // ~0.002 نظيفة، ~0.02 مشوّشة

  /* توازن الأبيض: متوسط الرمادي على البكسلات غير المشبعة فقط */
  let gr = 0, gg = 0, gb = 0, gn = 0;
  for (let i = 0, q = 0; i < px; i++, q += 4) {
    const r = data[q], g = data[q + 1], b = data[q + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx > 40 && mx < 245 && (mx - mn) / (mx || 1) < 0.45) { gr += r; gg += g; gb += b; gn++; }
  }
  const wb = gn > px * 0.02
    ? { r: gr / gn / 255, g: gg / gn / 255, b: gb / gn / 255 }
    : { r: mean.r, g: mean.g, b: mean.b };
  const wbGray = (wb.r + wb.g + wb.b) / 3 || 1;
  // موجب = الصورة مائلة للبرودة ⇒ نحتاج تدفئة
  const castWarmNeeded = (wb.b - wb.r) / wbGray;
  const castTintNeeded = (wb.g - (wb.r + wb.b) / 2) / wbGray;

  /* نِسَب المشهد */
  const f = {
    skin: skinPx / px, sky: skyPx / px, green: greenPx / px,
    warm: warmSatPx / px, neon: neonPx / px, neonCool: neonCool / px,
  };
  // البشرة في الكتل الوسطى/السفلى تدلّ على بورتريه حقيقي لا على جدار بلون خشبي
  const skinCenter = (cellSkin[4] / Math.max(1, cellN[4]));
  const skyTop = (cellBlue[0] + cellBlue[1] + cellBlue[2]) /
                 Math.max(1, cellN[0] + cellN[1] + cellN[2]);
  // الدفء المشبَع في الكتل الوسطى: علامة الطبق لا علامة الجدار
  const warmCenter = (cellWarm[1] + cellWarm[3] + cellWarm[4] + cellWarm[5] + cellWarm[7]) /
                     Math.max(1, cellN[1] + cellN[3] + cellN[4] + cellN[5] + cellN[7]);
  const skinLum = skinPx ? skinL / skinPx : 0;

  /* التصنيف — «ليلي» يشترط عتمة الصورة كلها لا وسيطها وحده،
     ولا يفوز على طبق دافئ مضاء في وسط إطار مظلم. */
  const scores = {
    people: f.skin * 2.2 + skinCenter * 1.6 + (aspect < 1.05 ? 0.12 : 0),
    nature: skyTop * 1.8 + f.green * 1.5 + (aspect > 1.2 ? 0.14 : 0) - warmCenter * 0.6,
    food:   warmCenter * 1.9 + f.warm * 0.7 + (aspect > 0.8 && aspect < 1.25 ? 0.12 : 0)
            - skinCenter * 1.3 - blackMass * 1.9,
    night:  (p.p75 < 0.36 ? (0.36 - p.p75) * 2.2 : 0) + blackMass * 1.7 + f.neonCool * 0.8
            - warmCenter * 0.35 - skinCenter * 1.0,
  };
  let scene = 'general', best = 0.3;
  for (const k of Object.keys(scores)) if (scores[k] > best) { best = scores[k]; scene = k; }

  return {
    w, h, aspect, hist, px,
    mean, meanL, meanSat, sharpness, noise,
    clipLo: clipLo / px, clipHi: clipHi / px,
    pct: p, p50c,
    wb, castWarmNeeded, castTintNeeded,
    frac: f, skinCenter, skyTop, warmCenter, skinLum, aboveHi, blackMass,
    scene, scores,
    hasFace: scene === 'people' && f.skin > 0.07 && skinCenter > 0.1,
    isDark: meanL < 0.3,
    isFlat: (p.p95 - p.p05) < 0.45,
    isHazy: p.p05 > 0.16 && (p.p95 - p.p05) < 0.6,
    isBlurry: sharpness < 0.022,
    isNoisy: noise > 0.012,
  };
}

/* ===== اشتقاق التصحيح التلقائي ===== */
const clampR = (v, a, b) => (v < a ? a : v > b ? b : v);

export const STRENGTHS = [
  { id: 'soft', name: 'خفيف', k: 0.6 },
  { id: 'balanced', name: 'متوازن', k: 1 },
  { id: 'strong', name: 'قويّ', k: 1.45 },
];

export function autoParams(s, strength = 'balanced', opts = {}) {
  const k = (STRENGTHS.find((x) => x.id === strength) || STRENGTHS[1]).k;
  const o = {};

  /* 1 — التعريض.
     مع وجه: نستهدف إضاءة البشرة نفسها لا وسيط الصورة، وإلا أضاءت الخلفيةُ الوجهَ أو أعتمته.
     ليلًا: نرفع قليلًا فقط — الصورة الليلية يجب أن تبقى ليلية. */
  const fb = !!opts.faceBalance;
  let ev;
  if (s.hasFace && s.skinLum > 0.02) {
    ev = Math.log2(clampR(0.58 / s.skinLum, 0.5, 2.2));
  } else {
    // في المشهد الليلي يغرق الوسيط في السواد، فنقيس على الربع الأعلى:
    // ما يهمّ هو المُضاء، لا مساحة السماء السوداء.
    const target = s.scene === 'night' ? 0.42 : s.scene === 'food' ? 0.52 : 0.47;
    const wC = s.scene === 'nature' ? 0 : s.scene === 'food' ? 0.75 : 0.5;
    const metered = s.scene === 'night' ? s.pct.p75 : s.p50c * wC + s.pct.p50 * (1 - wC);
    ev = Math.log2(clampR(target / Math.max(0.02, metered), 0.45, 2.6));
  }
  // منطقة ميتة: إن كان التعريض قريبًا من الصحيح فلا نلمسه إطلاقًا.
  // أغلب الصور سليمة، والعبث بها أسوأ من تركها.
  if (Math.abs(ev) < 0.18) ev = 0;
  else ev -= Math.sign(ev) * 0.12;
  let evCap = s.scene === 'night' ? 0.55 : 1.2;
  if (s.clipHi > 0.02) ev = Math.min(ev, 0.1);
  /* القناع ينقذ الوجوه واحدًا واحدًا، فلم يبقَ على التعريض العامّ إلا أن
     يرفع المشهد لمسةً. ترك قياس البشرة يقوده كان يرفع الغرفة كلّها لأجل
     وجهٍ معتم في زاويتها، فيذهب الليل من الصورة الليلية. */
  if (fb && ev > 0) { ev *= 0.42; evCap = Math.min(evCap, 0.42); }
  o.exposure = clampR(ev * k, -1.1, evCap);
  const gain = Math.pow(2, o.exposure);            // ما سيحدث للهيستوغرام بعد التعريض

  /* 2 — الإبرازات: بقدر ما يوجد فعلًا فوق ٠٫٨٨، زائد ما سيصعد إليه التعريض */
  const hiAfter = s.aboveHi + Math.max(0, gain - 1) * 0.3;
  o.highlights = clampR(-(0.05 + hiAfter * 0.75 + s.clipHi * 4) * k, -0.75, 0);

  /* 3 — الظلال: بقدر ما انسدّ منها */
  let shadowNeed = 0.12 + s.clipLo * 1.9 + Math.max(0, 0.09 - s.pct.p05 * gain) * 1.6;
  // موضوع مضاء جيدًا أصلًا (فلاش مثلًا): لا داعي لإخراج الخلفية المظلمة من عتمتها
  if (s.hasFace && Math.abs(ev) < 0.3) shadowNeed *= 0.55;
  if (fb) shadowNeed *= 0.32;            // فتح الظلال كان يُستعمل لإنقاذ الوجوه، وقد كُفيت
  o.shadows = clampR(shadowNeed * k, 0, 0.5);
  if (s.scene === 'food' && s.warmCenter > 0.2) o.shadows *= 0.75;
  if (s.scene === 'night') o.shadows = Math.min(o.shadows, 0.26 * k);

  /* 4 — نقطتا البياض والسواد تُحسبان بعد التعريض لا قبله */
  const whiteAfter = Math.min(1.2, s.pct.p998 * gain);
  const blackAfter = Math.min(1, s.pct.p002 * gain);
  o.whites = clampR((0.985 - whiteAfter) * 1.3 * k, -0.35, 0.28);
  o.blacks = clampR(-(blackAfter - 0.005) * 1.1 * k, -0.3, 0.25);
  if (s.clipLo > 0.03) o.blacks = Math.max(o.blacks, 0.04);
  /* أرضيّة السواد: صورةٌ لا بكسل فيها تحت العُشر تبدو مغسولة مهما أُحكم
     ضبطها. مع الموازنة نمنع رفع السواد، ونشدّه قليلًا في المشهد المعتم. */
  if (fb) o.blacks = Math.max(o.blacks, s.isDark ? 0.07 : 0.0);

  /* 5 — التباين: يُرفع للمسطّح، ولا يُخفَّض إلا قليلًا */
  const spread = s.pct.p95 - s.pct.p05;
  let ct = (0.52 - spread) * 0.7;
  // مدى واسع لا يعني تباينًا زائدًا؛ لا نخفّضه إلا إذا احترق الطرفان معًا
  if (ct < 0 && !(s.clipHi > 0.004 && s.clipLo > 0.02)) ct = 0;
  o.contrast = clampR(ct * k, -0.08, 0.35);

  /* 6 — توازن الأبيض: مخفّف، وأخفّ على الغروب والنيون المقصودين */
  // خطأ توازن الأبيض في كاميرا حديثة صغير. الميل الشديد يعني إضاءة ملوّنة
  // مقصودة — نيون، كشّافات، غروب — فنخفّف التصحيح كلّما اشتدّ الميل.
  const castMag = Math.abs(s.castWarmNeeded);
  let wbK = 0.55 * (castMag > 0.3 ? Math.max(0.15, 0.3 / castMag) : 1);
  if (s.scene === 'night') wbK = Math.min(wbK, 0.3 * (castMag > 0.3 ? 0.3 / castMag : 1));
  if (opts.keepMood) wbK *= 0.5;
  // القناع يدفّئ كلّ وجهٍ بقدره، فالتصحيح العامّ لم يعد مسؤولًا عن البشرة
  if (fb) wbK *= 0.6;
  o.temp = clampR(s.castWarmNeeded * wbK * k, -0.45, 0.45);
  o.tint = clampR(-s.castTintNeeded * wbK * 0.8 * k, -0.35, 0.35);

  /* 7 — الضباب والوضوح والملمس: التباين المحلي هو ما تقرأه العين «جودة» */
  o.dehaze = clampR(((s.isHazy ? 0.2 : 0.04) + (s.scene === 'nature' ? 0.06 : 0)) * k, 0, 0.45);
  const soft = clampR((0.17 - s.sharpness) * 2.2, 0, 0.45);   // كلّما نعُمت الصورة زاد التعويض
  o.clarity = clampR(((s.hasFace ? 0.08 : 0.17) + soft * 0.45) * k, 0, 0.45);
  o.texture = clampR(((s.hasFace ? -0.04 : 0.11) + soft * 0.25) * k, -0.2, 0.35);

  /* 8 — التفاصيل: التشويش يُقاس في المناطق المسطّحة، والحدّة تُخفَّض كلّما زاد التنعيم */
  let dn = s.noise > 0.012 ? (s.noise - 0.012) * 11 : 0;
  if (s.isDark) dn = Math.max(dn, 0.16);
  o.denoise = clampR(dn * k, 0, 0.5);
  // كل صورة رقمية تحتاج شحذ إخراج، حتى الحادّة أصلًا — والناعمة تحتاج أكثر.
  // الضبابية الشديدة وحدها يُخفَّض لها الشحذ كي لا يتحوّل إلى هالات.
  // فكّ الالتفاف يسترجع التفصيل المسجَّل؛ كلّما نعُمت الصورة زادت الحاجة إليه.
  // ويُخفَّض مع التشويش، لأنه يضخّمه كما يضخّم التفصيل.
  const dcNeed = clampR((0.19 - s.sharpness) * 3.4 + 0.22, 0, 0.75);
  o.deconv = clampR(dcNeed * k * (1 - o.denoise * 0.7), 0, 0.8);
  // الشحذ يتراجع حين يقوم فكّ الالتفاف بالعمل، كي لا تتراكب الهالات
  const sharpNeed = s.isBlurry ? 0.14 : clampR(0.4 - s.sharpness * 1.0, 0.22, 0.44);
  o.sharpen = clampR(sharpNeed * k * (1 - o.denoise * 0.5) * (1 - o.deconv * 0.55), 0, 0.65);

  /* 9 — اللون */
  // تشبّع الصورة الحقيقية ٠٫٣–٠٫٨، فالعتبة القديمة (٠٫٣) كانت تُصفّر الحيوية دائمًا
  o.vibrance = clampR((0.64 - s.meanSat) * 0.62 * k, 0.05, 0.42);
  o.saturation = clampR(s.meanSat > 0.6 ? -(s.meanSat - 0.6) * 0.45 * k : 0, -0.18, 0.06);

  /* 10 — لمسات المشهد */
  if (s.scene === 'nature' && s.skyTop > 0.18) {
    o.hsl = { blue: { s: 0.14 * k, l: -0.1 * k }, aqua: { s: 0.1 * k, l: -0.06 * k } };
  } else if (s.hasFace) {
    o.hsl = { orange: { s: -0.05 * k, l: 0.05 * k } };
  }
  if (s.scene === 'night') o.shadowTint = { hue: 220, amount: 0.05 * k };

  o.vignette = 0; o.grain = 0; o.fade = 0; o.skin = 0;
  o.faceBalance = fb ? clampR(0.9 * k, 0, 1) : 0;
  return o;
}

/* الفلتر المقترح للمشهد */
export function suggestPreset(s) {
  switch (s.scene) {
    // الاقتراح يصف طابع الصورة لا عتمتها، لأن التصحيح التلقائي عالج العتمة أصلًا
    case 'people': return s.castWarmNeeded < -0.12 ? 'p-golden'
                        : s.castWarmNeeded > 0.14 ? 'p-cine' : 'p-natural';
    case 'nature': return s.skyTop > 0.3 ? 'n-sky' : s.frac.green > 0.3 ? 'n-green' : 'n-vivid';
    case 'food':   return s.pct.p50 < 0.3 ? 'f-dark' : s.frac.green > 0.18 ? 'f-fresh' : 'f-warm';
    case 'night':  return s.frac.neonCool > 0.025 ? 'g-neon'
                        : s.castWarmNeeded < -0.25 ? 'g-dim'      // إضاءة دافئة قويّة
                        : s.castWarmNeeded > 0.15 ? 'g-blue'
                        : 'g-street';
    default:       return 'n-vivid';
  }
}

export const SCENE_NAMES = {
  people: 'أشخاص', nature: 'منظر', food: 'طعام', night: 'ليلي', general: 'عام',
};

/* ملخّص بالعربية يُعرض للمستخدم */
export function describe(s) {
  const bits = [SCENE_NAMES[s.scene]];
  if (s.clipHi > 0.015) bits.push('إبرازات محروقة');
  else if (s.pct.p50 < 0.3) bits.push('معتمة');
  else if (s.pct.p50 > 0.62) bits.push('ساطعة');
  if (s.isFlat) bits.push('تباين منخفض');
  if (s.isHazy) bits.push('ضباب');
  if (s.isNoisy) bits.push('تشويش');
  if (s.isBlurry) bits.push('حدّة ضعيفة');
  if (Math.abs(s.castWarmNeeded) > 0.09) bits.push(s.castWarmNeeded > 0 ? 'مائلة للبرودة' : 'مائلة للدفء');
  return bits.join(' · ');
}
