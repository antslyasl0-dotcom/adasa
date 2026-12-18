/* Claude: الجمل التي عجز عنها المُفسِّر المدمج.

   المدمج (js/recipe.js) معجمٌ وقواعد: سريع، مجاني، يعمل بلا إنترنت، ويغطّي
   أنماط الكلام المعتادة. لكنه معجم — فما خرج عن ألفاظه لا يفهمه. هنا يتولّاه
   Claude إن أدخلتَ مفتاحًا.

   ثلاثة قيود حكمت هذا الملف:

   ١) المفتاح لا يُكتب في المستودع. الصفحة علنية، ومن فتحها قرأ ما فيها. فهو
      يُدخَل في جهازك ويُخزَّن في localStorage وحده، ولا يُرفع إلى أي مكان
      غير api.anthropic.com نفسه.

   ٢) الصورة لا تُرسَل إلا بإذن صريح في كل جلسة إعداد. وعْد التطبيق أن صورك
      لا تغادر جوالك؛ وهذه الميزة تخرقه عمدًا لمن أراد، بعلمه، وبمعاينة
      مصغّرة (٥١٢ بكسل) لا بالأصل.

   ٣) ما يعود من Claude لا يُطبَّق تلقائيًا. يُعرض بالكلمات أولًا — كما اخترتَ:
      «يقترح وأنا أوافق».

   الاتصال عبر الحزمة الرسمية @anthropic-ai/sdk، مجموعةً للمتصفح في
   vendor/anthropic/sdk.min.js، وتُحمَّل عند أول استعمال فقط حتى لا يدفع
   ثمنها من لا يستعمل الميزة. */

import { PARAM_BY_ID, ALL_PARAMS as PARAMS } from './params.js';
import { PRESETS } from './presets.js';
import { PLATFORMS } from './crop.js';

const KEY_STORE = 'adasa-claude-key';
const IMG_STORE = 'adasa-claude-img';

/* Opus 5.5: أقدر نماذج Claude العامّة اليوم وأرخص من سلفه. والجهد `low`
   لأن المهمّة قصيرة (جملة عربية ← قائمة عمليات) ولأن المنتظِر إنسانٌ
   يحمل جواله. */
const MODEL = 'claude-opus-5-5';

/* ───────────────────────── المفتاح ─────────────────────────

   المفتاح نصٌّ مكشوف في localStorage ما لم تُعطِه عبارة سرّ. أيّ شيفرة
   تعمل في الصفحة تقرؤه، ومَن استعار جهازك يفتح أدوات المطوّر ويأخذه.

   فإن أعطيتَ عبارة سرّ، لا يُخزَّن المفتاح بل تُخزَّن مُعمَّاه: مفتاح
   التعمية يُشتقّ من عبارتك بـ PBKDF2-SHA256 على ٦٠٠٬٠٠٠ دورة وملحٍ
   عشوائي، والتعمية AES-GCM. العبارة نفسها لا تُكتب في أيّ مكان ولا
   تُرسَل، وتُسأل مرّة واحدة في الجلسة ثمّ تبقى في الذاكرة حتى تُغلق
   اللسان. ومن نسيها فلا سبيل إلى استرداد المفتاح — يُمحى ويُدخَل من
   جديد، فهذا هو معنى ألّا يكون للتطبيق بابٌ خلفيّ. */

const ITER = 600000;
let unlocked = '';          // المفتاح بعد فكّ التعمية، في الذاكرة وحدها

function raw() {
  try { return localStorage.getItem(KEY_STORE) || ''; } catch { return ''; }
}

function sealed(v) {
  if (!v || v[0] !== '{') return null;
  try {
    const o = JSON.parse(v);
    return o && o.v === 1 && o.salt && o.iv && o.ct ? o : null;
  } catch { return null; }
}

const b64 = {
  enc: (b) => btoa(String.fromCharCode(...new Uint8Array(b))),
  dec: (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0)),
};

async function derive(pass, salt) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

/** هل عند التطبيق مفتاح أصلًا؟ (معمّى كان أو مكشوفًا) */
export function hasKey() {
  return !!raw();
}

/** هل المفتاح معمّى وينتظر عبارة السرّ؟ */
export function locked() {
  return !!sealed(raw()) && !unlocked;
}

/** هل هو محفوظ معمّى؟ */
export function isSealed() {
  return !!sealed(raw());
}

/** المفتاح جاهزًا للاستعمال، أو '' إن لم يوجد أو كان مقفلًا. */
export function getKey() {
  const v = raw();
  if (sealed(v)) return unlocked;
  return v;
}

/** يفكّ قفل المفتاح بعبارة السرّ. يُرجع true عند النجاح. */
export async function unlock(pass) {
  const o = sealed(raw());
  if (!o) return false;
  try {
    const k = await derive(String(pass || ''), b64.dec(o.salt));
    const out = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64.dec(o.iv) }, k, b64.dec(o.ct));
    const txt = new TextDecoder().decode(out);
    if (!/^sk-ant-/.test(txt)) return false;
    unlocked = txt;
    return true;
  } catch { return false; }          // عبارة خاطئة: AES-GCM يرفض ولا يخمّن
}

/** يُنسي المفتاح المفكوك من الذاكرة دون حذفه من التخزين. */
export function lock() { unlocked = ''; }

/**
 * يحفظ المفتاح. مع عبارة سرّ يُحفظ معمّى، وبدونها نصًّا مكشوفًا.
 * يُرجع وعدًا بـ true إن حُفظ.
 */
export async function setKey(k, pass) {
  const v = String(k || '').trim();
  unlocked = '';
  try {
    if (!v) { localStorage.removeItem(KEY_STORE); return false; }
    const p = String(pass || '');
    if (!p) { localStorage.setItem(KEY_STORE, v); return true; }
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await derive(p, salt);
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(v));
    localStorage.setItem(KEY_STORE, JSON.stringify({
      v: 1, salt: b64.enc(salt), iv: b64.enc(iv), ct: b64.enc(ct),
    }));
    unlocked = v;
    return true;
  } catch { return false; }          // وضع التصفّح الخاص، أو لا crypto.subtle
}

export function sendsImage() {
  try { return localStorage.getItem(IMG_STORE) === '1'; } catch { return false; }
}

export function setSendsImage(on) {
  try { localStorage.setItem(IMG_STORE, on ? '1' : '0'); } catch { /* تجاهل */ }
}

/* ───────────────────────── المخطَّط ─────────────────────────

   صيغة مُقيَّدة (structured outputs) لا نصٌّ حرّ: الحقول معدودة والمعرّفات
   محصورة في قوائم التطبيق نفسها. فما يعود يُطبَّق كما هو بلا تخمين، ومعرّفٌ
   مخترَع يردّه الخادم قبل أن يصلنا. */

const PARAM_IDS = PARAMS.map((p) => p.id);
const PRESET_IDS = PRESETS.map((p) => p.id);
const CROP_IDS = PLATFORMS.map((p) => p.id);

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['params', 'preset', 'preset_amount', 'crop', 'straighten', 'note', 'unknown'],
  properties: {
    params: {
      type: 'array',
      description: 'المعاملات المطلوب تحريكها. اتركها فارغة إن لم يُطلب تحريك شيء.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'delta', 'off'],
        properties: {
          id: { type: 'string', enum: PARAM_IDS },
          delta: {
            type: 'number',
            description:
              'دفعة تُضاف إلى القيمة الحالية، لا قيمة نهائية. الموجب زيادة والسالب نقص. ' +
              'الدفعة المعتادة ٠٫٢ إلى ٠٫٣، و«شوي» نصفها، و«واجد» ضِعفها تقريبًا.',
          },
          off: { type: 'boolean', description: 'صحيح يعني إطفاء المعامل (تصفيره) وتجاهل delta.' },
        },
      },
    },
    preset: {
      type: 'string',
      description: 'معرّف فلتر واحد على الأكثر، أو نصّ فارغ إن لم يُطلب فلتر.',
      enum: ['', ...PRESET_IDS],
    },
    preset_amount: { type: 'number', description: 'شدّة الفلتر من ٠ إلى ١. استعمل ٠٫٧٥ ما لم يُطلب غير ذلك.' },
    crop: {
      type: 'string',
      description: 'معرّف مقاس منصّة إن طُلب القصّ، وإلا نصّ فارغ.',
      enum: ['', ...CROP_IDS],
    },
    straighten: { type: 'boolean', description: 'صحيح إن طُلبت تسوية الأفق.' },
    note: {
      type: 'string',
      description: 'سطر عربي واحد قصير يشرح ما فهمتَه. اتركه فارغًا إن كان الأمر بيّنًا.',
    },
    unknown: {
      type: 'array',
      items: { type: 'string' },
      description:
        'ما طلبه المستخدم ولا يستطيعه التطبيق — مثل إضافة شيء إلى الصورة أو حذف شخص منها ' +
        'أو تغيير خلفية. اكتب كل طلب كما قاله، بالعربية.',
    },
  },
};

/* ───────────────────────── التعليمات ───────────────────────── */

function paramTable() {
  return PARAMS.map((p) => {
    const range = `${p.min}..${p.max}`;
    return `- ${p.id} — ${p.name} (المدى ${range})`;
  }).join('\n');
}

function presetTable() {
  return PRESETS.map((p) => `- ${p.id} — ${p.name}`).join('\n');
}

function cropTable() {
  return PLATFORMS.map((p) => `- ${p.id} — ${p.name} (${p.w}×${p.h})`).join('\n');
}

const SYSTEM =
  `أنت مُترجِم داخل تطبيق تحرير صور عربي اسمه «عدسة». يصلك ما قاله المستخدم ` +
  `بالعربية — فصحى أو لهجة خليجية — فتحوّله إلى عمليات على الصورة.\n\n` +
  `المعاملات المتاحة، وكلها دفعات تُضاف إلى القيمة الحالية لا قيَمٌ نهائية:\n` +
  paramTable() +
  `\n\nالفلاتر الجاهزة:\n` +
  presetTable() +
  `\n\nمقاسات المنصّات:\n` +
  cropTable() +
  `\n\nقواعد:\n` +
  `- لا تَزِد عن ثلاثة أو أربعة معاملات للجملة الواحدة. التعديل المفرط يُفسد الصورة.\n` +
  `- «أدفئها» = temp موجب. «بردها» = temp سالب. «غمّقها» = exposure سالب.\n` +
  `- grain و fade و sharpen و denoise و skin و deconv لا تنزل تحت الصفر: ` +
  `طلبُ إنقاصها إطفاءٌ لها (off صحيح).\n` +
  `- الفلتر يستبدل المظهر كلّه، فلا يجتمع فلتران. إن ذُكر أكثر من واحد فخُذ الأقرب.\n` +
  `- ما لا يستطيعه التطبيق — إضافة أو حذف أشياء، تبديل خلفية، تغيير ملامح، ` +
  `إنقاذ صورة مهزوزة — ضعه في unknown ولا تُقاربه بتعديلٍ لا يفي به. ` +
  `ولا تعتذر في note عمّا وضعتَه في unknown؛ التطبيق يعرضه بنفسه.\n` +
  `- إن لم تفهم الجملة أصلًا فأعِدها كاملةً في unknown واترك الباقي فارغًا.`;

/* ───────────────────────── المعاينة ───────────────────────── */

/* ٥١٢ بكسل على الضلع الأطول، JPEG بجودة ٠٫٧. كافٍ ليرى Claude الإضاءة
   والألوان والموضوع، وبعيدٌ عن إرسال الأصل. */
export async function previewOf(canvas, max = 512) {
  if (!canvas || !canvas.width) return null;
  const s = Math.min(1, max / Math.max(canvas.width, canvas.height));
  const w = Math.max(1, Math.round(canvas.width * s));
  const h = Math.max(1, Math.round(canvas.height * s));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(canvas, 0, 0, w, h);
  const url = c.toDataURL('image/jpeg', 0.7);
  const comma = url.indexOf(',');
  if (comma < 0) return null;
  return url.slice(comma + 1);
}

/* ───────────────────────── الاتصال ───────────────────────── */

let SDK = null;

async function sdk() {
  if (SDK) return SDK;
  const mod = await import('../vendor/anthropic/sdk.min.js');
  SDK = mod.default;
  return SDK;
}

function stateLine(state) {
  if (!state) return '';
  /* معاملات التطبيق وحدها: في S.base مفاتيح تقنية أخرى (grainSeed) لا معنى
     لها هنا، وإرسالها يُشوّش. */
  const on = Object.keys(state.base || {})
    .filter((id) => PARAM_BY_ID[id] && Math.abs(state.base[id] || 0) > 0.02)
    .map((id) => `${id}=${(state.base[id]).toFixed(2)}`);
  const bits = [];
  if (on.length) bits.push('المعاملات الحالية: ' + on.join('، '));
  else bits.push('كل المعاملات على الصفر.');
  if (state.presetId) bits.push('الفلتر الحالي: ' + state.presetId + ` بشدّة ${Math.round((state.presetAmt || 0) * 100)}٪`);
  else bits.push('لا فلتر مطبَّق.');
  if (state.faces) bits.push(`في الصورة ${state.faces} وجه/وجوه.`);
  return bits.join(' ');
}

/* يُحوّل جواب Claude إلى عمليات بالصيغة نفسها التي يُخرجها المُفسِّر المدمج،
   فيمرّ على sayApply بلا تغيير. */
function toOps(out) {
  const ops = [];
  for (const p of out.params || []) {
    const def = PARAM_BY_ID[p.id];
    if (!def) continue;
    if (p.off) { ops.push({ kind: 'param', id: p.id, set: 0 }); continue; }
    let d = Number(p.delta);
    if (!isFinite(d) || Math.abs(d) < 0.005) continue;
    if (def.min === 0 && d < 0) { ops.push({ kind: 'param', id: p.id, set: 0 }); continue; }
    d = Math.max(def.min, Math.min(def.max, d));
    ops.push({ kind: 'param', id: p.id, delta: d });
  }
  if (out.preset) {
    const amt = Number(out.preset_amount);
    ops.push({ kind: 'preset', id: out.preset, amt: isFinite(amt) ? Math.max(0, Math.min(1, amt)) : 0.75 });
  }
  if (out.crop) {
    const pl = PLATFORMS.find((x) => x.id === out.crop);
    if (pl) ops.push({ kind: 'crop', preset: pl.id, label: pl.name });
  }
  if (out.straighten) ops.push({ kind: 'straighten' });
  return ops;
}

/* السؤال. يعيد { ops, note, unknown } أو يرمي خطأً بنصٍّ عربي صالح للعرض. */
export async function ask(sentence, state, imageB64) {
  const key = getKey();
  if (!key) throw new Error(locked() ? 'المفتاح معمّى — أدخل عبارة السرّ' : 'لا مفتاح');

  const Anthropic = await sdk();
  /* dangerouslyAllowBrowser: الطلب يخرج من المتصفح مباشرةً — وهو المقصود هنا،
     إذ لا خادم لنا، والمفتاح مفتاح صاحب الجهاز وحده. وهي تجعل الحزمة ترسل
     ترويسة anthropic-dangerous-direct-browser-access بنفسها. */
  const client = new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 1 });

  const content = [];
  if (imageB64) {
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: imageB64 } });
  }
  const line = stateLine(state);
  content.push({
    type: 'text',
    text: (line ? `حالة الصورة الآن: ${line}\n\n` : '') +
      (imageB64 ? 'ومعك معاينة مصغّرة منها.\n\n' : '') +
      `قال المستخدم: «${sentence}»`,
  });

  let res;
  try {
    /* fallbacks: إن ردّ النموذج الطلب لسببٍ سلامي أعاد الخادم تشغيله على
       نموذجٍ بديل داخل النداء نفسه بدل أن يقف. */
    res = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 8000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{ role: 'user', content }],
    });
  } catch (e) {
    const st = e && e.status;
    if (st === 401 || st === 403) throw new Error('المفتاح مرفوض — تأكّد منه في الإعدادات.');
    if (st === 429) throw new Error('تجاوزتَ الحدّ المسموح — انتظر قليلًا.');
    if (st === 400 && /credit|balance/i.test(String(e && e.message))) {
      throw new Error('لا رصيد في حساب Claude.');
    }
    if (st >= 500) throw new Error('خدمة Claude متعثّرة الآن — جرّب بعد قليل.');
    throw new Error('تعذّر الوصول إلى Claude — تحقّق من الإنترنت.');
  }

  if (res.stop_reason === 'refusal') throw new Error('رفض Claude هذا الطلب.');

  const text = (res.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  let out;
  try { out = JSON.parse(text); } catch { throw new Error('جاء جواب Claude غير مفهوم.'); }

  return {
    ops: toOps(out),
    note: String(out.note || '').trim(),
    unknown: (out.unknown || []).map((s) => String(s).trim()).filter(Boolean),
  };
}
