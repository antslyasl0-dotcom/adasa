/* ===== إعدادات التطبيق =====

   فرقٌ جوهريّ بين هذه وبين المنزلقات: المنزلق يخصّ صورةً واحدة ويموت معها،
   وهذه تخصّ التطبيق نفسه وتبقى بعد إغلاق المتصفّح. كانت «القوّة» و«الجودة»
   تُضبطان لكلّ صورة ثمّ تعودان إلى أصلهما مع الصورة التالية — فصارتا هنا
   اختيارًا تتّخذه مرّة.

   تُحفظ في localStorage وحده: لا حساب، ولا خادم، ولا شيء يغادر الجهاز.
   ومفتاح Claude ليس هنا — موضعه js/claude.js معمّى بعبارة سرّك. */

const STORE = 'adasa-settings';

export const DEFAULTS = {
  strength: 'balanced',   // قوّة الضبط التلقائي
  quality: 'high',        // مقاس الحفظ
  autoOnOpen: true,       // يضبط الصورة بمجرّد فتحها
  /* مطفأةٌ افتراضيًّا بطلبك: الموازنة تغيّر الصورة تغييرًا كبيرًا — ترفع
     الوجه المعتم وتخفض المحروق وتدفّئ ما ابتلّ بضوءٍ ملوّن — وليس كلّ
     أحدٍ يريد ذلك من غير أن يطلبه. */
  faceBalance: false,
  skin: false,            // تنعيم البشرة
  stripGps: true,         // حذف الموقع من EXIF عند الحفظ
  taste: true,            // التعلّم من تعديلاتك
};

let cache = null;

function read() {
  if (cache) return cache;
  cache = { ...DEFAULTS };
  try {
    const raw = JSON.parse(localStorage.getItem(STORE) || 'null');
    // المفاتيح المعروفة وحدها تُقبل، فإعدادٌ قديمٌ حُذف لا يعود من التخزين
    if (raw && typeof raw === 'object') {
      for (const k of Object.keys(DEFAULTS)) {
        if (raw[k] !== undefined && typeof raw[k] === typeof DEFAULTS[k]) cache[k] = raw[k];
      }
    }
  } catch { /* تخزينٌ معطَّل أو ممتلئ — الافتراضات تكفي */ }
  return cache;
}

export function all() { return { ...read() }; }

export function get(k) { return read()[k]; }

export function set(k, v) {
  if (!(k in DEFAULTS)) return;
  read()[k] = v;
  try { localStorage.setItem(STORE, JSON.stringify(cache)); } catch { /* لا بأس */ }
}

export function reset() {
  cache = { ...DEFAULTS };
  try { localStorage.removeItem(STORE); } catch { /* لا بأس */ }
}

/* هل خرج الإعداد عن أصله؟ لوسم «مُغيَّر» في الصفحة */
export function changed() {
  const c = read();
  return Object.keys(DEFAULTS).filter((k) => c[k] !== DEFAULTS[k]);
}
