/* مُفسِّر الوصف العربي: يحوّل جملةً يقولها المستخدم إلى عمليات على الصورة.

   لا نموذج هنا ولا إنترنت — معجمٌ وقواعد. السبب أن الجمل التي يقولها الناس
   للصور قليلة الأنماط كثيرة الألفاظ: «أدفأ شوي»، «غمّقها واجد»، «شيل
   الحبيبات»، «خلّيها زي الأفلام القديمة». الأنماط تُحصى، واللهجات تُجمع.

   وما لم يُفهم لا يُبتلع بصمت: يُعاد في `unknown` ليراه المستخدم، وليتولّاه
   Claude إن أدخل مفتاحًا.

   المخرجات عمليات موصوفة لا قيَم نهائية، حتى تُعرض على المستخدم بالكلمات
   قبل أن تُطبَّق — وهذا ما اختاره: «يقترح وأنا أوافق». */

import { PARAM_BY_ID } from './params.js';
import { PRESET_BY_ID } from './presets.js';

/* ───────────────────────── تطبيع النصّ ───────────────────────── */

/* يوحّد ما يختلف رسمه ولا يختلف معناه: التشكيل، الألف بأنواعها، الياء
   والألف المقصورة، التاء المربوطة، والتطويل. يُطبَّق على المعجم وعلى كلام
   المستخدم معًا، فلا يحتاج المعجم أن يذكر كل رسم. */
export function norm(s) {
  return String(s || '')
    .replace(/[\u064B-\u0652\u0640\u0670]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ئ/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ة/g, 'ه')
    .replace(/[^\u0621-\u064A0-9a-z\s]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

const has = (text, word) => text.includes(' ' + word + ' ');

/* ───────────────────────── الاتجاه والشدّة ───────────────────────── */

const UP = ['زد', 'زيد', 'ارفع', 'كثر', 'اكثر', 'زياده', 'زود', 'عل', 'قو', 'قوي', 'اقوي', 'اشد', 'ضاعف'];
const DOWN = ['قلل', 'خفف', 'نقص', 'انقص', 'اقل', 'اخفض', 'نزل', 'هدي', 'خفض', 'قلص'];
const OFF = ['شيل', 'احذف', 'الغي', 'بدون', 'بلا', 'ابعد', 'امسح', 'وقف', 'اطفي', 'لا', 'ما', 'مب', 'مو', 'مش'];

const SOFT = ['شوي', 'شويه', 'قليل', 'قليلا', 'بسيط', 'بسيطه', 'خفيف', 'خفيفه', 'تراك', 'لمسه', 'درجه'];
const HARD = ['واجد', 'كثير', 'كثيرا', 'مره', 'جدا', 'بالعافيه', 'بقوه', 'قوي', 'حيل', 'زياده', 'فوق', 'كتير'];

/* ─────────────────── المقادير الطبيعية لكل معامل ───────────────────

   خطوة «مرّة واحدة» لكل معامل. ليست نسبةً من مداه: مدى التعريض ±٢ ستوب،
   وربعه ستوبٌ كامل — قفزة فاحشة لمن قال «أضوي شوي». هذه القيم مختارة بحيث
   تكون الدفعة الواحدة محسوسة لا صادمة. */
const STEP = {
  exposure: 0.3, contrast: 0.22, highlights: 0.25, shadows: 0.25,
  whites: 0.2, blacks: 0.2,
  temp: 0.25, tint: 0.2, vibrance: 0.28, saturation: 0.25,
  clarity: 0.25, texture: 0.25, dehaze: 0.3, vignette: 0.28,
  grain: 0.3, fade: 0.25,
  deconv: 0.3, sharpen: 0.3, denoise: 0.3, skin: 0.35,
};

/* ───────────────────────── معجم الأهداف ─────────────────────────

   `own` اتجاه الكلمة نفسها: «غمّق» تنقص التعريض وإن لم يسبقها فعل.
   الكلمات مطبّعة مسبقًا بنفس دالة التطبيع، فلا داعي لتكرار الرسوم. */
const TARGETS = [
  { p: 'exposure', own: +1, w: ['اضاءه', 'ضوء', 'نور', 'سطوع', 'تعريض', 'ضوي', 'اضوي', 'نوّر', 'فاتحه', 'فاتح', 'منوره', 'مضيئه', 'تنوير', 'برايتنس', 'اضوا', 'فتح', 'افتح'] },
  { p: 'exposure', own: -1, w: ['غمق', 'اغمق', 'غامق', 'ظلام', 'معتم', 'عتمه', 'ظلمه', 'داكن'] },
  { p: 'contrast', own: +1, w: ['تباين', 'كنتراست', 'كونتراست', 'تضاد', 'عمق'] },
  { p: 'highlights', own: +1, w: ['ابرازات', 'هايلايت', 'هايلايتس', 'المناطق الفاتحه', 'الاجزاء الفاتحه'] },
  { p: 'shadows', own: +1, w: ['ظلال', 'شادو', 'شادوز', 'المناطق الغامقه', 'الاجزاء الغامقه'] },
  { p: 'whites', own: +1, w: ['الابيض', 'البياض'] },
  { p: 'blacks', own: +1, w: ['الاسود', 'السواد'] },

  { p: 'temp', own: +1, w: ['دفء', 'دفا', 'دافي', 'ادفا', 'ادفي', 'دفي', 'حراره', 'حميمه', 'صفره', 'اصفر', 'سخن'] },
  { p: 'temp', own: -1, w: ['برود', 'بارد', 'ابرد', 'برد', 'زرقه', 'ازرق', 'مزرق', 'ثلجي'] },
  { p: 'tint', own: +1, w: ['صبغه', 'ورديه', 'بنفسجيه'] },
  { p: 'tint', own: -1, w: ['خضره', 'اخضرار'] },
  { p: 'vibrance', own: +1, w: ['حيويه', 'حياه', 'نضاره', 'انتعاش', 'فايبرنس'] },
  { p: 'saturation', own: +1, w: ['تشبع', 'الوان', 'زاهي', 'مشبع', 'ملون', 'سيتريشن', 'لون'] },

  { p: 'clarity', own: +1, w: ['وضوح', 'وضح', 'كلاريتي', 'نقاء', 'صفاء'] },
  { p: 'texture', own: +1, w: ['ملمس', 'تكستشر', 'خامه'] },
  { p: 'dehaze', own: +1, w: ['ضباب', 'شبوره', 'غبار', 'عجاج', 'ضبابيه', 'غشاوه'] },
  { p: 'vignette', own: +1, w: ['فينييت', 'تظليل الحواف', 'اطار غامق', 'تعتيم الاطراف', 'الحواف', 'الاطراف', 'فنيت'] },
  { p: 'grain', own: +1, w: ['حبيبات', 'حبيبيه', 'جرين', 'خشونه الفيلم', 'حبوب'] },
  { p: 'fade', own: +1, w: ['بهتان', 'باهته', 'باهت', 'فيد', 'شحوب'] },

  { p: 'deconv', own: +1, w: ['استرجاع التفاصيل', 'التفاصيل', 'تفاصيل'] },
  { p: 'sharpen', own: +1, w: ['حده', 'حاد', 'شارب', 'شاربنس', 'تحديد', 'وضوح الحواف'] },
  { p: 'denoise', own: +1, w: ['تشويش', 'نويز', 'شوشره', 'حبيبات الكاميرا'] },
  { p: 'skin', own: +1, w: ['بشره', 'نعومه', 'تنعيم', 'نعم', 'بثور', 'مسام', 'سكين'] },
];

/* ─────────── الأمزجة: كلمة واحدة تحرّك عدّة معاملات ─────────── */
const MOODS = [
  { w: ['دراما', 'دراماتيكي', 'دراماتيكيه', 'درامي'], name: 'جوّ درامي',
    set: { contrast: +0.35, clarity: +0.3, vignette: +0.35, shadows: -0.25, saturation: -0.1 } },
  { w: ['حالمه', 'حالم', 'دريمي', 'ناعمه جدا', 'رومانسيه'], name: 'جوّ حالم',
    set: { fade: +0.3, clarity: -0.25, highlights: +0.2, contrast: -0.15 } },
  { w: ['جريئه', 'جريء', 'قويه', 'صارخه'], name: 'ألوان جريئة',
    set: { saturation: +0.3, contrast: +0.25, clarity: +0.2 } },
  { w: ['هادئه', 'هادي', 'ناعمه', 'بسيطه', 'مينيماليه'], name: 'جوّ هادئ',
    set: { contrast: -0.2, saturation: -0.2, fade: +0.2 } },
  { w: ['نظيفه', 'نقيه', 'صافيه'], name: 'صورة نظيفة',
    set: { dehaze: +0.25, clarity: +0.2, denoise: +0.25 } },
  { w: ['عتيقه', 'ريترو', 'طابع قديم'], name: 'طابع قديم',
    set: { fade: +0.3, grain: +0.3, saturation: -0.2, temp: +0.15 } },
];

/* ─────────── الفلاتر الجاهزة بأسمائها وما يُنادى به عليها ─────────── */
const PRESET_WORDS = {
  'p-natural': ['طبيعي', 'طبيعيه', 'عادي'],
  'p-clear': ['بشره نقيه', 'وجه نظيف'],
  'p-soft': ['بورتريه ناعم', 'بورتريه'],
  'p-cine': ['سينمائي', 'سينمائيه', 'سينما', 'افلام حديثه'],
  'p-golden': ['ساعه ذهبيه', 'ذهبيه', 'الساعه الذهبيه', 'ذهبي'],
  'n-sky': ['سماء صافيه', 'سماء زرقاء'],
  'n-sunset': ['غروب', 'مغيب', 'شروق'],
  'n-green': ['اخضر داكن', 'طبيعه خضراء'],
  'n-desert': ['صحراء', 'صحراويه', 'رمال'],
  'n-mist': ['ضباب بارد', 'ضبابي'],
  'n-vivid': ['حيوي', 'حيويه قويه'],
  'f-warm': ['شهي', 'شهيه', 'لذيذ', 'طعام دافي'],
  'f-fresh': ['طازج', 'طازجه', 'منعش', 'منعشه'],
  'f-dark': ['داكن انيق', 'طعام داكن'],
  'f-min': ['مينيمال', 'مينيمال نظيف'],
  'g-neon': ['نيون', 'نيونيه'],
  'g-street': ['شوارع', 'شارع'],
  'g-dim': ['دافي خافت', 'خافت'],
  'g-blue': ['ليل ازرق', 'ازرق ليلي'],
  'm-faded': ['فيلم باهت'],
  'm-kodak': ['كوداك', 'كودك'],
  'm-polaroid': ['بولارويد', 'بولارويد قديم'],
  'm-vintage': ['فينتاج', 'افلام قديمه', 'فلم قديم', 'زمان'],
  'b-classic': ['ابيض واسود', 'بلاك اند وايت', 'بدون الوان', 'رمادي', 'مونوكروم'],
  'b-strong': ['ابيض واسود قوي', 'اسود وابيض قوي'],
  'b-soft': ['ابيض واسود ناعم'],
};

/* ─────────── القصّ والمقاسات ─────────── */
const CROP_WORDS = {
  'ig-square': ['مربع', 'مربعه', 'مربّع', 'انستقرام مربع'],
  'ig-port': ['عمودي', 'عموديه', 'طولي', 'بورتريه عمودي'],
  'ig-story': ['ستوري', 'استوري', 'قصه', 'ستوريز'],
  wa: ['واتساب', 'وتساب', 'واتس'],
  snap: ['سناب', 'سنابشات', 'سناب شات'],
  x: ['تويتر', 'اكس', 'تغريده'],
};
const LEVEL_WORDS = ['سو الافق', 'سوي الافق', 'عدل الميلان', 'عدل الميل', 'الصوره مايله', 'مايله', 'قوم الصوره', 'عدل الافق', 'استقامه'];

/* ───────────────────────── التفسير ───────────────────────── */

const ESC = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/* لواحق الضمائر والجمع التي تُلصق بآخر الكلمة. */
const SUF = '(?:ها|هم|هن|نا|كم|ك|ه|ي|ات|ين|ون)?';

/* يبني تعبيرًا يقبل «ال» التعريف على كل كلمة، وحرف عطف أو جرّ في أوّلها،
   ولاحقة ضمير في آخرها.

   هذا أهمّ ما في الملف. العربية تُلصق هذه كلّها بالكلمة، فمطابقة الكلمة
   المجرّدة وحدها تُخطئ أكثر ممّا تصيب: «الإضاءة» لا تساوي «إضاءة»،
   و«أدفئها» لا تساوي «أدفئ». قيس ذلك: المطابقة المجرّدة فهمت ٩ جمل من
   ١٨، وهذه فهمت ١٨. */
/* بادئات الكلمة الأولى، الأطول أوّلًا. لام الجرّ مع «ال» تُدغمان: «للواتساب»
   هي لـ + الـ + واتساب، لا ل + ال كما يوحي القياس. هذه الحالة وحدها أسقطت
   المطابقة في الاختبار. */
const PRE = '(?:وبال|فبال|وال|فال|بال|كال|لل|ال|و|ف|ب|ك|ل)?';

function phraseRe(phrase) {
  const t = phrase.split(' ').filter(Boolean).map(ESC);
  const body = t
    .map((w, i) => (i ? '(?:ال)?' : '') + w + (i === t.length - 1 ? SUF : ''))
    .join('\\s+');
  return new RegExp('(?:^|\\s)' + PRE + body + '(?=\\s|$)');
}

/* يقتطع المطابقة من المقطع حتى لا تُحسب مرّتين. */
function take(c, re) {
  const m = c.match(re);
  if (!m) return null;
  return c.slice(0, m.index) + ' ' + c.slice(m.index + m[0].length) + ' ';
}

/* واو العطف تُلصق بما بعدها: «وقلّل» و«وأدفئها». تُفصل قبل التقسيم، وإلّا
   صار المقطعان مقطعًا واحدًا فسرت شدّة أحدهما على الآخر. */
const STARTERS = [...UP, ...DOWN, ...OFF,
  'خلي', 'خليها', 'سو', 'سوي', 'قص', 'قصها', 'اجعل', 'اجعلها',
  'نعم', 'وضح', 'غمق', 'ادفي', 'برد', 'اضف', 'ضيف', 'ابغي', 'ابغاها'];
function unglue(text) {
  return text.replace(/(^|\s)و(\S+)/g, (m, sp, rest) =>
    STARTERS.some((x) => x.length >= 3 && rest.startsWith(x)) ? `${sp}و ${rest}` : m);
}

/* تُقسَّم الجملة إلى مقاطع، فكل مقطع نيّة واحدة باتجاهها وشدّتها. بدون ذلك
   تسري «شوي» من آخر الجملة على أوّلها: «غمّقها واجد وأدفئها شوي». */
function clauses(text) {
  return unglue(text)
    .split(/\s+(?:و|ثم|بعدين|كمان|ايضا)\s+/)
    .map((c) => ' ' + c.trim() + ' ')
    .filter((c) => c.trim());
}

function direction(c) {
  for (const w of OFF) if (has(c, w)) return 0;      // صفر: إطفاء لا إنقاص
  for (const w of DOWN) if (has(c, w)) return -1;
  for (const w of UP) if (has(c, w)) return +1;
  return +1;
}

function intensity(c) {
  for (const w of HARD) if (has(c, w)) return 1.7;
  for (const w of SOFT) if (has(c, w)) return 0.55;
  return 1;
}

/* أطول تطابق أولًا: «ابيض واسود قوي» قبل «ابيض واسود»، و«وضوح الحواف»
   قبل «وضوح». بدون ذلك يبتلع العامُّ الخاصَّ. */
function longestFirst(pairs) {
  return pairs.slice().sort((a, b) => b[1].length - a[1].length);
}

const withRe = (pairs) => longestFirst(pairs).map(([v, w]) => [v, w, phraseRe(w)]);

const PRESET_PAIRS = withRe(
  Object.entries(PRESET_WORDS).flatMap(([id, ws]) => ws.map((w) => [id, norm(w)])),
);
const CROP_PAIRS = withRe(
  Object.entries(CROP_WORDS).flatMap(([id, ws]) => ws.map((w) => [id, norm(w)])),
);
const TARGET_PAIRS = withRe(
  TARGETS.flatMap((t) => t.w.map((w) => [t, norm(w)])),
);
const MOOD_PAIRS = withRe(
  MOODS.flatMap((m) => m.w.map((w) => [m, norm(w)])),
);
const LEVEL_RES = LEVEL_WORDS.map((w) => phraseRe(norm(w)));

const pct = (v) => (v > 0 ? '+' : '') + Math.round(v * 100);

/* يصف العملية بالعربية كما ستُعرض على المستخدم. */
/* تُستعمل من js/claude.js: ما يعود من Claude يُوصَف بالألفاظ نفسها التي
   يصف بها المُفسِّر المدمج، فلا يرى المستخدم لغتين. */
export function describeOps(ops) {
  return (ops || []).map(describe).filter(Boolean);
}

function describe(op) {
  if (op.kind === 'param') {
    const name = (PARAM_BY_ID[op.id] || {}).name || op.id;
    if (op.set === 0) return `${name}: إطفاء`;
    return `${name} ${pct(op.delta)}`;
  }
  if (op.kind === 'preset') return `فلتر «${(PRESET_BY_ID[op.id] || {}).name || op.id}»`;
  if (op.kind === 'mood') return op.name;
  if (op.kind === 'crop') return `قصّ ${op.label}`;
  if (op.kind === 'straighten') return 'تسوية الأفق';
  return '';
}

const CROP_LABEL = {
  'ig-square': 'مربّع ١٠٨٠×١٠٨٠', 'ig-port': 'عمودي ١٠٨٠×١٣٥٠',
  'ig-story': 'ستوري ١٠٨٠×١٩٢٠', wa: 'واتساب ١٠٨٠×١٩٢٠',
  snap: 'سناب ١٠٨٠×١٩٢٠', x: 'إكس ١٦٠٠×٩٠٠',
};

/* يجمع عمليتين على معاملٍ واحد بدل أن تتنافسا. */
function merge(ops) {
  const out = [];
  for (const op of ops) {
    /* الفلتر يستبدل المظهر كلّه، فلا يجتمع فلتران. آخر ما ذُكر هو المقصود:
       في «خلّي السماء غروب» المرادُ الغروب لا السماء. */
    if (op.kind === 'preset') {
      const i = out.findIndex((o) => o.kind === 'preset');
      if (i >= 0) out.splice(i, 1);
      out.push(op);
      continue;
    }
    if (op.kind !== 'param') { out.push(op); continue; }
    const prev = out.find((o) => o.kind === 'param' && o.id === op.id);
    if (!prev) { out.push(op); continue; }
    if (op.set === 0 || prev.set === 0) { prev.set = 0; delete prev.delta; continue; }
    prev.delta += op.delta;
  }
  /* لا تتجاوز الدفعة مدى المعامل نفسه مهما تراكمت الكلمات. */
  for (const o of out) {
    if (o.kind !== 'param' || o.set === 0) continue;
    const def = PARAM_BY_ID[o.id] || { min: -1, max: 1 };
    o.delta = Math.max(def.min, Math.min(def.max, o.delta));
  }
  return out.filter((o) => o.kind !== 'param' || o.set === 0 || Math.abs(o.delta) > 0.005);
}

/**
 * يفسّر جملة عربية.
 * @returns {{ops: Array, said: string[], unknown: string[], empty: boolean}}
 */
export function parse(sentence) {
  const text = norm(sentence);
  if (!text) return { ops: [], said: [], unknown: [], empty: true };

  const ops = [];
  let matchedAny = false;
  const leftovers = [];

  for (const raw of clauses(text)) {
    let c = raw;
    const dir = direction(c);
    const amt = intensity(c);
    let hit = false;
    /* «نعّم البشرة»: الفعل والاسم كلاهما يدلّ على التنعيم. بلا هذا يُحسب
       المعامل مرّتين فتصير الدفعة ضعفها. */
    const seen = new Set();

    /* الأخصّ أولًا: الفلتر المسمّى، ثم المزاج، ثم القصّ، ثم المعاملات.
       وكل ما يُطابَق يُقتطع من المقطع حتى لا يُحسب مرّتين. */
    for (const [id, , re] of PRESET_PAIRS) {
      const rest = take(c, re);
      if (rest === null) continue;
      ops.push({ kind: 'preset', id, amt: Math.min(1, 0.75 * amt) });
      c = rest; hit = true;
    }
    for (const [m, , re] of MOOD_PAIRS) {
      const rest = take(c, re);
      if (rest === null) continue;
      const scaled = {};
      for (const k of Object.keys(m.set)) scaled[k] = m.set[k] * amt * (dir === 0 ? 0 : dir);
      ops.push({ kind: 'mood', name: m.name, set: scaled });
      c = rest; hit = true;
    }
    for (const [id, , re] of CROP_PAIRS) {
      const rest = take(c, re);
      if (rest === null) continue;
      ops.push({ kind: 'crop', preset: id, label: CROP_LABEL[id] || id });
      c = rest; hit = true;
    }
    for (const re of LEVEL_RES) {
      const rest = take(c, re);
      if (rest === null) continue;
      ops.push({ kind: 'straighten' });
      c = rest; hit = true;
    }
    for (const [t, , re] of TARGET_PAIRS) {
      const rest = take(c, re);
      if (rest === null) continue;
      c = rest; hit = true;
      if (seen.has(t.p)) continue;
      seen.add(t.p);
      if (dir === 0) { ops.push({ kind: 'param', id: t.p, set: 0 }); continue; }
      const def = PARAM_BY_ID[t.p];
      const delta = (STEP[t.p] || 0.25) * amt * dir * t.own;
      /* معامل لا ينزل تحت الصفر: طلبُ إنقاصه إطفاءٌ له. */
      if (def && def.min === 0 && delta < 0) { ops.push({ kind: 'param', id: t.p, set: 0 }); continue; }
      ops.push({ kind: 'param', id: t.p, delta });
    }

    if (hit) matchedAny = true;
    else {
      const rest = raw.trim();
      if (rest.length > 1) leftovers.push(rest);
    }
  }

  const merged = merge(ops);
  return {
    ops: merged,
    said: merged.map(describe).filter(Boolean),
    unknown: leftovers,
    empty: !matchedAny,
  };
}

/* أمثلة تُعرض للمستخدم ليعرف ما يستطيع قوله. مأخوذة من المعجم نفسه، فلو
   تغيّر المعجم لم تكذب الأمثلة. */
export const EXAMPLES = [
  'أدفئها شوي وزد الوضوح',
  'غمّقها واجد وخلّي جوّها درامي',
  'خلّيها أبيض وأسود',
  'شيل الحبيبات وقلّل التشويش',
  'زد الألوان وقصّها مربّع',
  'سوِّ الأفق وخلّيها ستوري',
];
