/* القصّ والتدوير.

   النموذج: نافذة القصّ ثابتة في الوسط بنسبة محدّدة، والصورة تتحرّك خلفها
   بالسحب والتكبير والتدوير. أسهل بالإصبع من سحب مقابض الزوايا على شاشة
   صغيرة، ويضمن ألّا تظهر زوايا فارغة: نُجبر المقياس والإزاحة على إبقاء
   الصورة مغطّية للنافذة دائمًا. */

export const ASPECTS = [
  { id: 'orig', name: 'الأصل', r: null },
  { id: '1x1', name: '١:١', r: 1 },
  { id: '4x5', name: '٤:٥', r: 4 / 5 },
  { id: '3x4', name: '٣:٤', r: 3 / 4 },
  { id: '9x16', name: '٩:١٦', r: 9 / 16 },
  { id: '16x9', name: '١٦:٩', r: 16 / 9 },
];

export const PLATFORMS = [
  { id: 'ig-square', name: 'إنستغرام مربّع', r: 1, w: 1080, h: 1080 },
  { id: 'ig-port', name: 'إنستغرام عمودي', r: 4 / 5, w: 1080, h: 1350 },
  { id: 'ig-story', name: 'ستوري', r: 9 / 16, w: 1080, h: 1920 },
  { id: 'wa', name: 'واتساب', r: 9 / 16, w: 1080, h: 1920 },
  { id: 'snap', name: 'سناب شات', r: 9 / 16, w: 1080, h: 1920 },
  { id: 'x', name: 'إكس', r: 16 / 9, w: 1600, h: 900 },
];

const rad = (d) => (d * Math.PI) / 180;

/** أصغر مقياس يُبقي الصورة مغطّية لنافذة بمقاس vw×vh وزاوية angle */
export function minScale(W, H, vw, vh, angle) {
  const c = Math.abs(Math.cos(rad(angle))), s = Math.abs(Math.sin(rad(angle)));
  return Math.max((vw * c + vh * s) / W, (vw * s + vh * c) / H);
}

/**
 * يحوّل حالة العرض إلى مستطيل في إحداثيات الصورة.
 * t إزاحة مركز الصورة عن مركز النافذة بوحدات الشاشة.
 */
export function toRect(W, H, vw, vh, { scale, tx, ty, angle }) {
  const a = rad(-angle);
  const c = Math.cos(a), s = Math.sin(a);
  // مركز النافذة في إحداثيات الصورة
  const dx = -tx, dy = -ty;
  const cx = W / 2 + (dx * c - dy * s) / scale;
  const cy = H / 2 + (dx * s + dy * c) / scale;
  return { cx, cy, w: vw / scale, h: vh / scale, angle };
}

/** يقيّد المقياس والإزاحة حتى لا تخرج النافذة عن الصورة */
export function clampView(W, H, vw, vh, v) {
  const out = { ...v };
  out.scale = Math.max(out.scale, minScale(W, H, vw, vh, out.angle));
  const c = Math.abs(Math.cos(rad(out.angle))), s = Math.abs(Math.sin(rad(out.angle)));
  // نصف المحيط المحاذي للمحاور للنافذة، بوحدات الصورة
  const bw = (vw * c + vh * s) / out.scale / 2;
  const bh = (vw * s + vh * c) / out.scale / 2;
  const r = toRect(W, H, vw, vh, out);
  const nx = Math.min(Math.max(r.cx, bw), W - bw);
  const ny = Math.min(Math.max(r.cy, bh), H - bh);
  if (nx !== r.cx || ny !== r.cy) {
    // أعد الإزاحة من المركز المصحَّح
    const a = rad(out.angle);
    const cc = Math.cos(a), ss = Math.sin(a);
    const ox = (nx - W / 2) * out.scale, oy = (ny - H / 2) * out.scale;
    out.tx = -(ox * cc - oy * ss);
    out.ty = -(ox * ss + oy * cc);
  }
  return out;
}

/** مقاس الناتج: يحترم نسبة النافذة ولا يتجاوز الدقّة المتاحة */
export function outputSize(rect, cap) {
  let w = Math.round(rect.w), h = Math.round(rect.h);
  if (cap && cap.w && cap.h) return { w: cap.w, h: cap.h };
  const maxPx = 24e6;
  if (w * h > maxPx) {
    const k = Math.sqrt(maxPx / (w * h));
    w = Math.round(w * k); h = Math.round(h * k);
  }
  return { w: Math.max(1, w), h: Math.max(1, h) };
}

/** يرسم المستطيل المقصوص من المصدر إلى كانفاس جديد */
export function drawRect(src, rect, outW, outH, canvas) {
  const c = canvas || document.createElement('canvas');
  c.width = outW; c.height = outH;
  const x = c.getContext('2d');
  x.imageSmoothingEnabled = true;
  x.imageSmoothingQuality = 'high';
  x.save();
  x.translate(outW / 2, outH / 2);
  x.scale(outW / rect.w, outH / rect.h);
  /* الإشارة موجبة: النافذة محاذية للمحاور وترى الصورة مُدارة بـ angle،
     فالناتج يحمل نفس الدوران. (اختبار سلسلة الميل الكاملة يثبّت هذا.) */
  x.rotate(rad(rect.angle));
  x.translate(-rect.cx, -rect.cy);
  x.drawImage(src, 0, 0);
  x.restore();
  return c;
}

/** هل هذه الحالة تساوي «بلا قصّ ولا تدوير»؟ */
export function isIdentity(W, H, rect) {
  return (
    Math.abs(rect.angle) < 0.05 &&
    Math.abs(rect.cx - W / 2) < 1 &&
    Math.abs(rect.cy - H / 2) < 1 &&
    Math.abs(rect.w - W) < 2 &&
    Math.abs(rect.h - H) < 2
  );
}
