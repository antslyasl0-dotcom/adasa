/* EXIF: حذف الموقع وحده، وإبقاء ما عداه.

   الكانفاس يمحو البيانات كلها عند إعادة الترميز. المطلوب عكس ذلك: تبقى
   الكاميرا والعدسة والتاريخ وزمن التعريض، ويذهب الموقع.

   الطريقة: لا نُعيد بناء شجرة TIFF من الصفر — إعادة البناء تعني إصلاح كل
   إزاحة مطلقة في الملف، وكل خطأ فيها يُفسد بيانات صحيحة. بدل ذلك نعدّل في
   مكانها:

   • إدخالة مؤشّر GPS تُحذف من IFD0 بإزاحة ما بعدها ١٢ بايتًا وإنقاص العدّاد.
     هذا آمن لأن لا شيء في الملف يشير إلى داخل كتلة الإدخالات، بل إلى بدايتها
     وحدها — وهي لا تتحرّك.
   • بايتات GPS نفسها (خطوط الطول والعرض والارتفاع والوقت) تُصفَّر، فلا تبقى
     في الملف ولو لم يقرأها أحد.
   • المصغّرة (IFD1) تُحذف أيضًا: فيها معاينة للإطار الأصلي قبل القصّ.
   • الاتجاه يُثبَّت على ١ لأن الكانفاس طبّقه فعلًا، والأبعاد تُحدَّث لتطابق
     الناتج.
   • ثم تُقصّ الحمولة عند آخر بايت تحتاجه إدخالة باقية. */

const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };
const SIG = [0x45, 0x78, 0x69, 0x66, 0, 0];          // "Exif\0\0"

const GPS_PTR = 0x8825;
const EXIF_PTR = 0x8769;
const INTEROP_PTR = 0xa005;
const ORIENTATION = 0x0112;
const PIX_W = 0xa002;
const PIX_H = 0xa003;
const THUMB_OFF = 0x0201;
const THUMB_LEN = 0x0202;

/** يجد حمولة APP1 في بايتات JPEG. يرجّع Uint8Array تبدأ بـ "Exif\0\0" أو null */
export function findExif(bytes) {
  if (!bytes || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 3 < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const m = bytes[i + 1];
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    if (m === 0xda || m === 0xd9) return null;                 // بدأت البيانات
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (len < 2 || i + 2 + len > bytes.length) return null;
    if (m === 0xe1 && SIG.every((b, k) => bytes[i + 4 + k] === b)) {
      return bytes.slice(i + 4, i + 2 + len);
    }
    i += 2 + len;
  }
  return null;
}

/* قارئ/كاتب صغير يحترم ترتيب البايتات */
function io(buf, be) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  return {
    u16: (o) => dv.getUint16(o, !be),
    u32: (o) => dv.getUint32(o, !be),
    w16: (o, v) => dv.setUint16(o, v, !be),
    w32: (o, v) => dv.setUint32(o, v, !be),
  };
}

/* يقرأ إدخالات IFD واحد. يرجّع null إن كان البناء فاسدًا */
function readIFD(d, m, tiff, off, limit) {
  const base = tiff + off;
  if (base + 2 > limit) return null;
  const n = m.u16(base);
  const blockEnd = base + 2 + n * 12 + 4;
  if (n > 512 || blockEnd > limit) return null;
  const entries = [];
  for (let i = 0; i < n; i++) {
    const p = base + 2 + i * 12;
    const tag = m.u16(p), type = m.u16(p + 2), count = m.u32(p + 4);
    const unit = TYPE_SIZE[type];
    if (!unit) { entries.push({ tag, type, count, p, size: 0, data: null }); continue; }
    const size = unit * count;
    let data = null;
    if (size > 4) {
      const vo = m.u32(p + 8);
      if (tiff + vo + size > limit) return null;
      data = { off: vo, size };
    }
    entries.push({ tag, type, count, p, size, data });
  }
  return { off, n, base, blockEnd, nextAt: base + 2 + n * 12, entries };
}

/** يكتب قيمة عددية داخل إدخالة (SHORT أو LONG، مضمّنة) */
function writeInline(m, e, v) {
  if (e.count !== 1) return;
  if (e.type === 3) m.w16(e.p + 8, v);
  else if (e.type === 4) m.w32(e.p + 8, v);
}

/**
 * يحذف الموقع والمصغّرة ويصحّح الاتجاه والأبعاد.
 * @returns Uint8Array حمولة APP1 جديدة، أو null إن تعذّر الفهم بأمان.
 */
export function sanitize(app1, out) {
  if (!app1 || app1.length < 16) return null;
  if (!SIG.every((b, k) => app1[k] === b)) return null;

  const d = app1.slice();                         // نعمل على نسخة
  const tiff = 6;
  const bo = (d[tiff] << 8) | d[tiff + 1];
  const be = bo === 0x4d4d;
  if (!be && bo !== 0x4949) return null;
  const m = io(d, be);
  if (m.u16(tiff + 2) !== 42) return null;

  const limit = d.length;
  const ifd0 = readIFD(d, m, tiff, m.u32(tiff + 4), limit);
  if (!ifd0) return null;

  /* اجمع البناء كاملًا قبل أي تعديل */
  const zero = [];                                 // مناطق تُصفَّر
  const keep = [];                                 // مناطق تبقى
  const pushIFD = (ifd, drop) => {
    (drop ? zero : keep).push({ off: ifd.off, size: ifd.blockEnd - ifd.base });
    for (const e of ifd.entries) {
      if (e.data) (drop ? zero : keep).push(e.data);
    }
  };
  pushIFD(ifd0, false);

  /* حذف الموقع هو الأصل، ومن أبقاه فعن اختيارٍ صريح من الإعدادات:
     المصوّر الذي يؤرّخ رحلةً قد يريد الإحداثيات في ملفّه. */
  const keepGps = !!(out && out.keepGps);
  let gpsEntry = null, exifIFD = null;
  for (const e of ifd0.entries) {
    if (e.tag === GPS_PTR && !keepGps) gpsEntry = e;
    else if (e.tag === EXIF_PTR) {
      exifIFD = readIFD(d, m, tiff, m.u32(e.p + 8), limit);
      if (!exifIFD) return null;
    }
  }

  /* ١) GPS: صفّر بياناته وكتلته، واحذف المؤشّر من IFD0 */
  if (gpsEntry) {
    const g = readIFD(d, m, tiff, m.u32(gpsEntry.p + 8), limit);
    if (!g) return null;
    pushIFD(g, true);
  }

  /* ٢) الـ IFD الفرعية التي تبقى */
  if (exifIFD) {
    pushIFD(exifIFD, false);
    for (const e of exifIFD.entries) {
      if (e.tag === INTEROP_PTR) {
        const it = readIFD(d, m, tiff, m.u32(e.p + 8), limit);
        if (it) pushIFD(it, false);
      }
    }
  }

  /* ٣) المصغّرة: IFD1 وبياناتها تذهب كلّها */
  const next = m.u32(ifd0.nextAt);
  let ifd1 = null;
  if (next) {
    ifd1 = readIFD(d, m, tiff, next, limit);
    if (ifd1) {
      pushIFD(ifd1, true);
      for (const e of ifd1.entries) {
        if (e.tag === THUMB_OFF && e.count === 1 && (e.type === 4 || e.type === 3)) {
          const o = e.type === 4 ? m.u32(e.p + 8) : m.u16(e.p + 8);
          const L = ifd1.entries.find((x) => x.tag === THUMB_LEN);
          const n = L ? (L.type === 4 ? m.u32(L.p + 8) : m.u16(L.p + 8)) : 0;
          if (n && tiff + o + n <= limit) zero.push({ off: o, size: n });
        }
      }
    }
  }

  /* ٤) التصفير */
  for (const r of zero) d.fill(0, tiff + r.off, Math.min(limit, tiff + r.off + r.size));

  /* ٥) حذف إدخالة GPS من IFD0: إزاحة ما بعدها ١٢ بايتًا.
        لا شيء يشير إلى داخل كتلة الإدخالات، فالإزاحة آمنة. */
  if (gpsEntry) {
    const tail = d.subarray(gpsEntry.p + 12, ifd0.nextAt + 4);
    d.copyWithin(gpsEntry.p, gpsEntry.p + 12, ifd0.nextAt + 4);
    d.fill(0, gpsEntry.p + tail.length, ifd0.nextAt + 4);
    m.w16(ifd0.base, ifd0.n - 1);
    ifd0.nextAt -= 12;
  }

  /* ٦) اقطع سلسلة الـ IFD بعد IFD0 */
  m.w32(ifd0.nextAt, 0);

  /* ٧) الاتجاه: الكانفاس طبّقه فعلًا */
  for (const e of ifd0.entries) if (e.tag === ORIENTATION) writeInline(m, e, 1);

  /* ٨) الأبعاد تطابق الناتج */
  if (exifIFD && out && out.width && out.height) {
    for (const e of exifIFD.entries) {
      if (e.tag === PIX_W) writeInline(m, e, out.width);
      else if (e.tag === PIX_H) writeInline(m, e, out.height);
    }
  }

  /* ٩) اقطع الحمولة عند آخر بايت تحتاجه إدخالة باقية */
  let end = Math.max(12, ifd0.nextAt + 4 - tiff);
  for (const r of keep) end = Math.max(end, r.off + r.size);
  end = Math.min(limit - tiff, end + (end & 1));           // محاذاة زوجية
  return d.slice(0, tiff + end);
}

/** يحقن حمولة APP1 في JPEG بعد SOI مباشرة */
export function inject(jpeg, app1) {
  if (!app1 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return jpeg;
  const len = app1.length + 2;
  if (len > 0xffff) return jpeg;
  const outBuf = new Uint8Array(jpeg.length + 4 + app1.length);
  outBuf[0] = 0xff; outBuf[1] = 0xd8;
  outBuf[2] = 0xff; outBuf[3] = 0xe1;
  outBuf[4] = (len >> 8) & 0xff; outBuf[5] = len & 0xff;
  outBuf.set(app1, 6);
  outBuf.set(jpeg.subarray(2), 6 + app1.length);
  return outBuf;
}

/** هل في هذه الحمولة موقع؟ (للعرض في الواجهة) */
export function hasGPS(app1) {
  if (!app1 || app1.length < 16 || !SIG.every((b, k) => app1[k] === b)) return false;
  const tiff = 6;
  const bo = (app1[tiff] << 8) | app1[tiff + 1];
  const be = bo === 0x4d4d;
  if (!be && bo !== 0x4949) return false;
  const m = io(app1, be);
  if (m.u16(tiff + 2) !== 42) return false;
  const ifd0 = readIFD(app1, m, tiff, m.u32(tiff + 4), app1.length);
  if (!ifd0) return false;
  const e = ifd0.entries.find((x) => x.tag === GPS_PTR);
  if (!e) return false;
  const g = readIFD(app1, m, tiff, m.u32(e.p + 8), app1.length);
  return !!(g && g.n > 0);
}

/** وصف مختصر لما سيُحفظ من بيانات، بالعربية */
export function describeExif(app1) {
  if (!app1) return null;
  const tiff = 6;
  const be = ((app1[tiff] << 8) | app1[tiff + 1]) === 0x4d4d;
  const m = io(app1, be);
  const ifd0 = readIFD(app1, m, tiff, m.u32(tiff + 4), app1.length);
  if (!ifd0) return null;
  const txt = (e) => {
    if (!e || e.type !== 2) return '';
    const start = e.size > 4 ? tiff + m.u32(e.p + 8) : e.p + 8;
    let s = '';
    for (let i = 0; i < Math.min(e.size, 64); i++) {
      const c = app1[start + i];
      if (!c) break;
      s += String.fromCharCode(c);
    }
    return s.trim();
  };
  const make = txt(ifd0.entries.find((x) => x.tag === 0x010f));
  const model = txt(ifd0.entries.find((x) => x.tag === 0x0110));
  const date = txt(ifd0.entries.find((x) => x.tag === 0x0132));
  const cam = [make, model].filter(Boolean).join(' ');
  return { cam, date: date ? date.slice(0, 10).replace(/:/g, '/') : '' };
}
