/* تعلّم ذوقك من تعديلاتك.

   الفكرة بسيطة ومقيسة: التطبيق يقترح معاملات، وأنت تحرّك ما لا يعجبك.
   الفرق بين ما اقترحه وما استقرّيتَ عليه هو ذوقك مكتوبًا بالأرقام.

   ثلاثة قيود تمنع هذا من إفساد التصحيح:

   ١) لا يُسجَّل إلا عند الحفظ أو المشاركة. تحريك منزلق ثم التراجع عنه ليس
      رأيًا، أمّا صورة حفظتَها فهي صورة رضيتَ عنها.
   ٢) المرجع هو ما اقترحه التطبيق **بعد** إضافة ما تعلّمه، لا قبله. فلو صار
      الاقتراح مطابقًا لذوقك صار الفرق صفرًا وثبت الميل؛ ولو كان التصحيح
      التلقائي وحده كافيًا تلاشى الميل من نفسه.
   ٣) سقف ١٥٪ من مدى كل معامل، وثقة تنمو مع العدد (n/(n+4)) — فتعديل واحد
      شاذّ لا يقلب شيئًا، وعشرة تعديلات متّفقة تُسمع.

   والذوق يُحفظ لكل نوع مشهد على حدة: ما تحبّه في صور الأشخاص غير ما تحبّه
   في الطعام. */

import { PARAM_BY_ID } from './params.js';

const KEY = 'adasa-taste';
const VER = 1;
const K = 4;        // عدد العيّنات التي تبلغ عندها الثقة النصف
const CAP = 0.15;   // أقصى ميل لكل معامل: ١٥٪ من مداه
const WIN = 8;      // بعد ٨ عيّنات يصير المتوسط متحرّكًا بوزن ثابت

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { v: VER, scenes: {} };
    const t = JSON.parse(raw);
    if (!t || t.v !== VER || typeof t.scenes !== 'object') return { v: VER, scenes: {} };
    return t;
  } catch { return { v: VER, scenes: {} }; }
}

function save(t) {
  try { localStorage.setItem(KEY, JSON.stringify(t)); return true; }
  catch { return false; }
}

/** الميل المتعلَّم لهذا المشهد، مضروبًا في الثقة. null إن لم يُتعلَّم شيء بعد */
export function biasFor(scene) {
  const s = load().scenes[scene];
  if (!s || !s.n) return null;
  const conf = s.n / (s.n + K);
  const out = {};
  let any = false;
  for (const id of Object.keys(s.d || {})) {
    const v = s.d[id] * conf;
    if (Math.abs(v) > 1e-4 && PARAM_BY_ID[id]) { out[id] = v; any = true; }
  }
  return any ? out : null;
}

/**
 * يسجّل عيّنة: ما اقترحه التطبيق مقابل ما استقرّ عليه المستخدم.
 * @returns {{n:number, moved:string[]}} عدد العيّنات، وأسماء ما تحرّك فعلًا
 */
export function learn(scene, proposed, final) {
  if (!scene || !proposed || !final) return null;
  const t = load();
  const s = t.scenes[scene] || (t.scenes[scene] = { n: 0, d: {} });
  const n = s.n + 1;
  const w = 1 / Math.min(n, WIN);
  const moved = [];

  for (const id of Object.keys(PARAM_BY_ID)) {
    const def = PARAM_BY_ID[id];
    const cap = (def.max - def.min) * CAP;
    const diff = clamp((final[id] || 0) - (proposed[id] || 0), -cap, cap);
    if (Math.abs(diff) > (def.max - def.min) * 0.02) moved.push(def.name || id);
    const prev = s.d[id] || 0;
    const next = prev + (diff - prev) * w;
    if (Math.abs(next) > 1e-4) s.d[id] = next;
    else delete s.d[id];
  }
  s.n = n;
  save(t);
  return { n, moved };
}

/** عدد العيّنات لمشهد، وعددها كلّها */
export function stats(scene) {
  const t = load();
  const total = Object.values(t.scenes).reduce((a, s) => a + (s.n || 0), 0);
  const here = (t.scenes[scene] && t.scenes[scene].n) || 0;
  return { here, total };
}

/** أقوى ما تعلَّمه عن هذا المشهد، لعرضه بالعربية */
export function topTraits(scene, limit = 3) {
  const s = load().scenes[scene];
  if (!s || !s.n) return [];
  const conf = s.n / (s.n + K);
  return Object.keys(s.d || {})
    .filter((id) => PARAM_BY_ID[id])
    .map((id) => ({
      id,
      name: PARAM_BY_ID[id].name || id,
      v: s.d[id] * conf,
      rel: Math.abs(s.d[id] * conf) / (PARAM_BY_ID[id].max - PARAM_BY_ID[id].min),
    }))
    .filter((x) => x.rel > 0.015)
    .sort((a, b) => b.rel - a.rel)
    .slice(0, limit);
}

export function reset() {
  try { localStorage.removeItem(KEY); return true; }
  catch { return false; }
}
