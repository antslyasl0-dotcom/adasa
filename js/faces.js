/* ===== موازنة الوجوه =====

   الفرق بين «تفتيح الصورة» و«تحسينها» أن الأوّل يرفع كلّ شيء بمقدار واحد،
   فيضيع السواد وتبقى الوجوه متفاوتة كما كانت. أمّا العين فلا تقرأ السطوع
   المطلق، بل تقرأ الوجوه: إذا تساوت قالت «صورة جيّدة»، وإن تفاوتت قالت
   «صورة سيّئة» ولو كانت مضاءة.

   فهذه الوحدة تبني قناعًا بحجم الصورة يحمل لكلّ وجهٍ تصحيحه هو، لا تصحيحًا
   واحدًا للجميع: يرفع المعتم، ويخفض المحروق، ويدفّئ ما ابتلّ بالضوء الأزرق،
   ويترك الجدار والسقف في عتمتهما. ثلاث قنوات في نسيج واحد:

     R = فرق التعريض بالستوب   (0.5 = لا تغيير، المدى ±٢)
     G = فرق الدفء              (0.5 = لا تغيير، المدى ±٠٫٥)
     B = فرق التشبّع            (0.5 = لا تغيير، المدى ±٠٫٥)
     A = التغطية                (كم يخصّ هذا البكسل وجهًا)

   والشيدر يقرؤه مع اختبار لون البشرة، فلا يُضيء الشعرَ ولا النظّارة
   بمقدار ما يُضيء الخدّ. */

const MASK_LONG = 256;   // القناع ناعم فلا يحتاج دقّة
const STAT_LONG = 256;   // عيّنة الإحصاء

/* أهداف البشرة بعد الموازنة، في الفضاء الإدراكي.

   هذه القيم على مقياس «موزون بالبشرة»: متوسّطٌ يُرجّح بكسلات الخدّ ويُسقط
   الشعر والنظّارة والخلفية. وهو يقرأ أعلى من متوسّط الصندوق كلّه بمرّة
   ونصف إلى مرّتين، فالأهداف هنا أعلى ممّا يبدو مناسبًا للعين على الصورة. */
const TARGET_LUM = 0.335;
const TARGET_WARM = 0.24;   // (أحمر − أزرق)
const TARGET_SAT = 0.28;

/* وزن «هذا بكسل بشرة»: صبغة في نطاق الأحمر إلى الأصفر، تشبّع معتدل،
   وأرضية سطوع منخفضة جدًّا لأنّ الوجه المعتم هو بالضبط ما نريد رفعه. */
export function skinWeight(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (mx < 0.012 || d < 1e-6) return 0;
  let h;
  if (mx === r) h = ((g - b) / d) / 6;
  else if (mx === g) h = (2 + (b - r) / d) / 6;
  else h = (4 + (r - g) / d) / 6;
  if (h < 0) h += 1;
  const s = d / mx;
  // النطاق يلتفّ حول الصفر: من الوردي (0.93) إلى الأصفر (0.17)
  const hh = h > 0.6 ? h - 1 : h;
  const wh = sstep(-0.075, -0.025, hh) * (1 - sstep(0.125, 0.175, hh));
  const ws = sstep(0.045, 0.11, s) * (1 - sstep(0.72, 0.92, s));
  const wv = sstep(0.012, 0.05, mx);
  return wh * ws * wv;
}

function sstep(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a || 1e-9)));
  return t * t * (3 - 2 * t);
}
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/* إحصاء وجهٍ واحد داخل بيضاويّ مركزيّ من صندوقه، موزونًا بلون البشرة.
   الصندوق يشمل الشعر والخلفية، والبيضاوي يقلّلهما، والوزن يُتمّ العمل. */
function faceStats(px, W, H, box) {
  const cx = box[0] + box[2] / 2, cy = box[1] + box[3] / 2;
  const rx = box[2] * 0.42, ry = box[3] * 0.46;
  const x0 = Math.max(0, Math.floor(cx - rx)), x1 = Math.min(W - 1, Math.ceil(cx + rx));
  const y0 = Math.max(0, Math.floor(cy - ry)), y1 = Math.min(H - 1, Math.ceil(cy + ry));
  let sw = 0, sl = 0, swarm = 0, ssat = 0, n = 0;
  for (let y = y0; y <= y1; y++) {
    const dy = (y - cy) / ry;
    for (let x = x0; x <= x1; x++) {
      const dx = (x - cx) / rx;
      if (dx * dx + dy * dy > 1) continue;
      const i = (y * W + x) * 4;
      const r = px[i] / 255, g = px[i + 1] / 255, b = px[i + 2] / 255;
      n++;
      const w = skinWeight(r, g, b);
      if (w <= 0.001) continue;
      sw += w;
      sl += w * (0.2126 * r + 0.7152 * g + 0.0722 * b);
      swarm += w * (r - b);
      ssat += w * (Math.max(r, g, b) - Math.min(r, g, b));
    }
  }
  if (sw < 6) return null;                     // بشرةٌ أقلّ من أن يُبنى عليها
  return { lum: sl / sw, warm: swarm / sw, sat: ssat / sw, cover: sw / Math.max(1, n) };
}

/* يبني القناع. boxes بإحداثيات بكسل الصورة الممرّرة.
   يُرجع null إن لم يُعثر على وجهٍ صالح. */
export function buildFaceMask(source, w, h, boxes) {
  if (!boxes || !boxes.length) return null;

  const k = Math.min(1, STAT_LONG / Math.max(w, h));
  const sw = Math.max(8, Math.round(w * k)), sh = Math.max(8, Math.round(h * k));
  const cv = document.createElement('canvas');
  cv.width = sw; cv.height = sh;
  const cx2 = cv.getContext('2d', { willReadFrequently: true });
  cx2.drawImage(source, 0, 0, sw, sh);
  const px = cx2.getImageData(0, 0, sw, sh).data;

  const faces = [];
  for (const b of boxes) {
    const sb = [b[0] * k, b[1] * k, b[2] * k, b[3] * k];
    if (sb[2] < 3 || sb[3] < 3) continue;
    const st = faceStats(px, sw, sh, sb);
    if (st) faces.push({ box: sb, ...st });
  }
  cv.width = cv.height = 0;
  if (!faces.length) return null;

  /* الهدف: بين قيمةٍ مطلقة وبين وسيط وجوه هذه الصورة نفسها، حتى لا تُنقل
     صورةُ ليلٍ إلى نهار، ولا يُترك وجهٌ وحيدٌ معتمًا لأنّ الجميع معتم. */
  const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
  const T = clamp(0.65 * TARGET_LUM + 0.35 * med(faces.map((f) => f.lum)), 0.20, 0.42);

  for (const f of faces) {
    f.ev = clamp(Math.log2(clamp(T / Math.max(f.lum, 0.015), 0.5, 3.8)), -0.78, 1.9);
    /* الدفء في اتجاه واحد: الوجه الذي ابتلّ بالضوء الأزرق يُدفَّأ، والوجه
       الذي لونه سليم يُترك. تبريد وجهٍ سليم خسارةٌ صافية — ولا ضوء في
       الدنيا يجعل البشرة أبرد ممّا ينبغي إلا وقد صار المشهد كلّه كذلك. */
    f.dw = clamp(TARGET_WARM - f.warm, 0, 0.22);
    f.ds = clamp(TARGET_SAT - f.sat, -0.02, 0.20);
  }

  /* الرسم: بيضاويّ مريّش لكلّ وجه، والتداخل يُحلّ بمتوسّطٍ موزون بالتغطية */
  const mk = Math.min(1, MASK_LONG / Math.max(w, h));
  const mw = Math.max(8, Math.round(w * mk)), mh = Math.max(8, Math.round(h * mk));
  const acc = new Float32Array(mw * mh * 4);          // وزن · ev · dw · ds
  const rel = mk / k;                                 // من إحداثيات الإحصاء إلى القناع

  for (const f of faces) {
    const cx = (f.box[0] + f.box[2] / 2) * rel, cy = (f.box[1] + f.box[3] / 2) * rel;
    const rx = f.box[2] * 0.56 * rel, ry = f.box[3] * 0.62 * rel;
    const ox = rx * 1.55, oy = ry * 1.55;             // حدّ التريّش
    const x0 = Math.max(0, Math.floor(cx - ox)), x1 = Math.min(mw - 1, Math.ceil(cx + ox));
    const y0 = Math.max(0, Math.floor(cy - oy)), y1 = Math.min(mh - 1, Math.ceil(cy + oy));
    for (let y = y0; y <= y1; y++) {
      const dy = (y + 0.5 - cy) / ry;
      for (let x = x0; x <= x1; x++) {
        const dx = (x + 0.5 - cx) / rx;
        const d = Math.sqrt(dx * dx + dy * dy);
        const wgt = 1 - sstep(0.80, 1.5, d);          // ١ في القلب، ٠ بعد الحافّة
        if (wgt <= 0.002) continue;
        const i = (y * mw + x) * 4;
        acc[i] += wgt;
        acc[i + 1] += wgt * f.ev;
        acc[i + 2] += wgt * f.dw;
        acc[i + 3] += wgt * f.ds;
      }
    }
  }

  const data = new Uint8Array(mw * mh * 4);
  for (let i = 0, n = mw * mh; i < n; i++) {
    const w0 = acc[i * 4];
    if (w0 < 1e-5) {
      data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = 128;
      data[i * 4 + 3] = 0;
      continue;
    }
    const ev = acc[i * 4 + 1] / w0, dw = acc[i * 4 + 2] / w0, ds = acc[i * 4 + 3] / w0;
    data[i * 4]     = Math.round(clamp(ev / 4 + 0.5, 0, 1) * 255);    // ±٢ ستوب
    data[i * 4 + 1] = Math.round(clamp(dw + 0.5, 0, 1) * 255);        // ±٠٫٥
    data[i * 4 + 2] = Math.round(clamp(ds + 0.5, 0, 1) * 255);
    data[i * 4 + 3] = Math.round(Math.min(1, w0) * 255);
  }

  return { data, w: mw, h: mh, faces, target: T };
}
