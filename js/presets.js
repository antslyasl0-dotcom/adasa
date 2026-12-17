/* ٢٦ فلترًا مبنيّة على المحرك نفسه — لا صور ولا جداول خارجية، كلها أرقام */

const h = (hue, amount) => ({ hue, amount });

/* S-curve جاهزة للاستعمال في أكثر من فلتر */
const S_SOFT  = [[0, 0.015], [0.25, 0.22], [0.5, 0.5], [0.75, 0.79], [1, 0.99]];
const S_HARD  = [[0, 0], [0.22, 0.16], [0.5, 0.5], [0.78, 0.85], [1, 1]];
const LIFT    = [[0, 0.07], [0.25, 0.27], [0.5, 0.5], [0.78, 0.8], [1, 0.97]];
const LIFT_HI = [[0, 0.09], [0.3, 0.33], [0.6, 0.63], [1, 0.95]];

export const CATEGORIES = [
  { id: 'people', name: 'أشخاص' },
  { id: 'nature', name: 'مناظر' },
  { id: 'food', name: 'طعام' },
  { id: 'night', name: 'ليلي' },
  { id: 'film', name: 'أفلام' },
  { id: 'bw', name: 'أبيض وأسود' },
];

export const PRESETS = [
  /* ========== أشخاص ========== */
  {
    id: 'p-natural', cat: 'people', name: 'طبيعي دافئ',
    desc: 'لون بشرة صحيح وإضاءة متزنة',
    exposure: 0.05, contrast: 0.06, highlights: -0.14, shadows: 0.18, blacks: -0.04,
    temp: 0.12, vibrance: 0.18, saturation: -0.04, clarity: 0.08, sharpen: 0.22,
    hsl: { orange: { s: -0.05, l: 0.07 }, red: { s: -0.03, l: 0.04 } },
    curve: { rgb: S_SOFT },
  },
  {
    id: 'p-clear', cat: 'people', name: 'بشرة نقية',
    desc: 'يخفّف اللمعان ويوحّد لون البشرة',
    exposure: 0.08, contrast: -0.08, highlights: -0.22, shadows: 0.26, whites: -0.06,
    temp: 0.06, vibrance: 0.1, clarity: -0.1, texture: -0.16, sharpen: 0.14,
    hsl: { orange: { s: -0.12, l: 0.13 }, red: { s: -0.08, l: 0.06 }, yellow: { s: -0.06 } },
  },
  {
    id: 'p-soft', cat: 'people', name: 'بورتريه ناعم',
    desc: 'تباين منخفض وضوء لطيف',
    contrast: -0.12, highlights: -0.26, shadows: 0.3, blacks: 0.08,
    fade: 0.12, vibrance: 0.12, saturation: -0.05, texture: -0.1,
    shadowTint: h(215, 0.07), highlightTint: h(35, 0.11),
    curve: { rgb: LIFT },
  },
  {
    id: 'p-cine', cat: 'people', name: 'سينمائي بارد',
    desc: 'ظلال مائلة للأزرق وإبرازات برتقالية',
    contrast: 0.2, highlights: -0.2, shadows: 0.2, blacks: -0.18,
    temp: -0.18, saturation: -0.15, vibrance: 0.1, clarity: 0.1,
    shadowTint: h(195, 0.14), highlightTint: h(30, 0.1),
    hsl: { aqua: { s: 0.12 }, orange: { s: 0.08, l: 0.04 }, green: { h: -0.12, s: -0.1 } },
    curve: { rgb: S_HARD },
  },
  {
    id: 'p-golden', cat: 'people', name: 'ساعة ذهبية',
    desc: 'دفء الغروب على الوجه',
    exposure: 0.08, highlights: -0.2, shadows: 0.15, contrast: 0.08,
    temp: 0.3, tint: 0.05, vibrance: 0.2, vignette: 0.12,
    highlightTint: h(45, 0.15),
    hsl: { yellow: { s: 0.1, l: 0.1 }, orange: { s: 0.1, l: 0.08 } },
  },

  /* ========== مناظر ========== */
  {
    id: 'n-sky', cat: 'nature', name: 'سماء صافية',
    desc: 'أزرق أعمق وضباب أقل',
    contrast: 0.12, highlights: -0.18, shadows: 0.12,
    dehaze: 0.26, clarity: 0.18, vibrance: 0.2, saturation: 0.05, sharpen: 0.3,
    hsl: { blue: { s: 0.26, l: -0.18 }, aqua: { s: 0.2, l: -0.12 }, green: { s: 0.08 } },
    curve: { rgb: S_SOFT },
  },
  {
    id: 'n-sunset', cat: 'nature', name: 'غروب',
    desc: 'يرفع الأحمر والبرتقالي دون حرق',
    highlights: -0.26, shadows: 0.12, contrast: 0.1,
    temp: 0.22, vibrance: 0.3, vignette: 0.15,
    hsl: { red: { s: 0.16, l: 0.03 }, orange: { s: 0.18, l: 0.05 }, magenta: { s: 0.12 }, yellow: { s: 0.1 } },
    highlightTint: h(28, 0.1),
  },
  {
    id: 'n-green', cat: 'nature', name: 'أخضر داكن',
    desc: 'غابات وحدائق بلون غنيّ',
    contrast: 0.15, highlights: -0.15, shadows: 0.15,
    clarity: 0.2, dehaze: 0.15, saturation: -0.05, vibrance: 0.18, sharpen: 0.28,
    hsl: { green: { h: -0.12, s: 0.2, l: -0.2 }, yellow: { h: 0.16, s: 0.08, l: -0.12 }, aqua: { l: -0.1 } },
  },
  {
    id: 'n-desert', cat: 'nature', name: 'صحراء',
    desc: 'رمل دافئ وسماء هادئة',
    contrast: 0.1, highlights: -0.12, shadows: 0.14,
    temp: 0.15, tint: 0.08, clarity: 0.16, texture: 0.12, vibrance: 0.15,
    hsl: { yellow: { s: 0.2, l: 0.08 }, orange: { s: 0.15, l: 0.04 }, blue: { s: -0.15, l: -0.08 } },
  },
  {
    id: 'n-mist', cat: 'nature', name: 'ضباب بارد',
    desc: 'هدوء ورمادية محسوبة',
    contrast: -0.1, highlights: -0.1, shadows: 0.25, blacks: 0.12,
    temp: -0.2, saturation: -0.2, fade: 0.18,
    shadowTint: h(205, 0.13),
    hsl: { aqua: { s: 0.1 }, blue: { s: 0.08 } },
    curve: { rgb: LIFT_HI },
  },
  {
    id: 'n-vivid', cat: 'nature', name: 'حيوي',
    desc: 'أقصى وضوح وتشبّع متزن',
    exposure: 0.05, contrast: 0.22, highlights: -0.16, shadows: 0.1, whites: 0.08, blacks: -0.1,
    clarity: 0.26, dehaze: 0.2, texture: 0.12, vibrance: 0.35, saturation: 0.08, sharpen: 0.4,
    curve: { rgb: S_HARD },
  },

  /* ========== طعام ========== */
  {
    id: 'f-warm', cat: 'food', name: 'شهيّ دافئ',
    desc: 'الأكثر ملاءمة للأطباق الساخنة',
    exposure: 0.1, contrast: 0.1, highlights: -0.16, shadows: 0.2,
    temp: 0.18, vibrance: 0.25, clarity: 0.15, texture: 0.18, vignette: 0.1, sharpen: 0.3,
    hsl: { red: { s: 0.12, l: 0.05 }, orange: { s: 0.16, l: 0.04 }, yellow: { s: 0.1 } },
  },
  {
    id: 'f-fresh', cat: 'food', name: 'طازج مشرق',
    desc: 'سلطات وفواكه وخلفيات بيضاء',
    exposure: 0.18, contrast: -0.05, highlights: -0.12, shadows: 0.3, whites: 0.16, blacks: 0.08,
    vibrance: 0.2, saturation: 0.05, clarity: 0.1, sharpen: 0.26,
    hsl: { green: { s: 0.16, l: 0.06 }, yellow: { s: 0.1, l: 0.05 } },
  },
  {
    id: 'f-dark', cat: 'food', name: 'داكن أنيق',
    desc: 'تصوير على خلفية داكنة',
    exposure: -0.1, contrast: 0.25, highlights: -0.3, shadows: -0.1, blacks: -0.22,
    temp: 0.08, saturation: -0.08, vibrance: 0.18, clarity: 0.12, texture: 0.2, vignette: 0.3,
    curve: { rgb: S_HARD },
  },
  {
    id: 'f-min', cat: 'food', name: 'مينيمال نظيف',
    desc: 'ألوان خافتة وخلفية هادئة',
    contrast: -0.05, highlights: -0.1, shadows: 0.16, whites: 0.2,
    temp: 0.03, saturation: -0.14, vibrance: 0.1, clarity: 0.08, sharpen: 0.2,
  },

  /* ========== ليلي ========== */
  {
    id: 'g-neon', cat: 'night', name: 'نيون',
    desc: 'لافتات ومدن بألوان قوية',
    contrast: 0.2, highlights: -0.22, shadows: 0.25, blacks: -0.26,
    vibrance: 0.3, denoise: 0.35, dehaze: 0.1, clarity: 0.1,
    shadowTint: h(265, 0.11),
    hsl: { magenta: { s: 0.2, l: 0.05 }, blue: { s: 0.2 }, purple: { s: 0.18 }, aqua: { s: 0.15 } },
  },
  {
    id: 'g-street', cat: 'night', name: 'شوارع',
    desc: 'يروّض مصابيح الشارع الصفراء',
    exposure: 0.1, contrast: 0.18, highlights: -0.3, shadows: 0.3, blacks: -0.15,
    temp: -0.08, saturation: -0.1, denoise: 0.4, clarity: 0.15, vignette: 0.2,
    hsl: { yellow: { s: -0.12, l: -0.05 }, orange: { s: -0.06 } },
  },
  {
    id: 'g-dim', cat: 'night', name: 'دافئ خافت',
    desc: 'إضاءة داخلية ضعيفة',
    exposure: 0.22, contrast: 0.08, highlights: -0.2, shadows: 0.35, blacks: 0.06,
    temp: 0.1, vibrance: 0.12, denoise: 0.38, sharpen: 0.18,
    curve: { rgb: LIFT_HI },
  },
  {
    id: 'g-blue', cat: 'night', name: 'ليل أزرق',
    desc: 'سماء ليلية ومشاهد باردة',
    exposure: 0.15, contrast: 0.15, highlights: -0.2, shadows: 0.3, blacks: -0.2,
    temp: -0.25, denoise: 0.35, clarity: 0.12,
    shadowTint: h(215, 0.15),
    hsl: { blue: { s: 0.22, l: 0.05 }, aqua: { s: 0.15 } },
  },

  /* ========== أفلام ========== */
  {
    id: 'm-faded', cat: 'film', name: 'فيلم باهت',
    desc: 'أسود مرفوع وحُبيبات خفيفة',
    contrast: -0.08, highlights: -0.15, shadows: 0.1, blacks: 0.16,
    saturation: -0.18, fade: 0.25, grain: 0.3,
    shadowTint: h(190, 0.09), highlightTint: h(40, 0.1),
    curve: { rgb: LIFT },
  },
  {
    id: 'm-kodak', cat: 'film', name: 'كوداك',
    desc: 'دفء وأحمر غنيّ',
    contrast: 0.15, highlights: -0.14, shadows: 0.12,
    temp: 0.12, vibrance: 0.2, grain: 0.18, sharpen: 0.2,
    hsl: { red: { s: 0.12, l: 0.03 }, yellow: { s: 0.12, l: 0.05 }, green: { h: 0.12, s: -0.06 } },
    curve: { rgb: S_SOFT },
  },
  {
    id: 'm-polaroid', cat: 'film', name: 'بولارويد',
    desc: 'أبيض مائل للكريمي',
    contrast: -0.12, highlights: -0.2, shadows: 0.2, blacks: 0.14,
    temp: 0.08, tint: 0.08, saturation: -0.1, fade: 0.3, grain: 0.25, vignette: 0.12,
    shadowTint: h(200, 0.1), highlightTint: h(50, 0.13),
    curve: { rgb: LIFT },
  },
  {
    id: 'm-vintage', cat: 'film', name: 'فينتاج',
    desc: 'ألوان قديمة وحواف مظللة',
    contrast: 0.1, highlights: -0.18, shadows: 0.12,
    temp: 0.15, saturation: -0.25, vibrance: 0.15, fade: 0.15, grain: 0.35, vignette: 0.26,
    hsl: { yellow: { s: 0.1, l: 0.08 }, blue: { s: -0.2, l: -0.06 }, green: { s: -0.12 } },
    curve: { rgb: LIFT_HI },
  },

  /* ========== أبيض وأسود ========== */
  {
    id: 'b-classic', cat: 'bw', name: 'كلاسيكي',
    desc: 'تدرّج رمادي متزن',
    contrast: 0.25, highlights: -0.15, shadows: 0.15, blacks: -0.1,
    saturation: -1, clarity: 0.15, sharpen: 0.3,
    hsl: { red: { l: 0.12 }, orange: { l: 0.14 }, yellow: { l: 0.08 }, blue: { l: -0.22 }, aqua: { l: -0.14 } },
    curve: { rgb: S_SOFT },
  },
  {
    id: 'b-strong', cat: 'bw', name: 'قويّ',
    desc: 'أسود عميق وأبيض ساطع',
    contrast: 0.45, highlights: -0.2, shadows: 0.1, whites: 0.2, blacks: -0.3,
    saturation: -1, clarity: 0.3, texture: 0.25, grain: 0.2, sharpen: 0.35,
    hsl: { red: { l: 0.1 }, orange: { l: 0.1 }, blue: { l: -0.3 } },
    curve: { rgb: S_HARD },
  },
  {
    id: 'b-soft', cat: 'bw', name: 'ناعم',
    desc: 'رمادي هادئ للبورتريه',
    contrast: -0.08, highlights: -0.2, shadows: 0.26, blacks: 0.12,
    saturation: -1, fade: 0.15, grain: 0.15, texture: -0.08,
    hsl: { orange: { l: 0.16 }, red: { l: 0.1 } },
    curve: { rgb: LIFT },
  },
];

export const PRESET_BY_ID = Object.fromEntries(PRESETS.map((p) => [p.id, p]));

export function presetsOf(cat) {
  return PRESETS.filter((p) => p.cat === cat);
}

/* ===== تقوية الطابع =====
   الفلاتر كلها تجلس فوق التصحيح التلقائي نفسه، فإن كانت قِيَم طابعها خافتة
   طغت القاعدة المشتركة عليها وبدت متشابهة. لذلك تُضخَّم المعاملات التي تصنع
   الهوية — المازج اللوني والتدرّج والبهتان والحُبيبات — دون المساس بمعاملات
   الضوء، كي لا يُفسد الفلترُ تعريضًا صحيحًا. */
const CHAR = {
  hsl: 1.75, tintAmt: 1.9, fade: 1.45, grain: 1.4, vignette: 1.4,
  saturation: 1.35, vibrance: 1.3, temp: 1.5, tint: 1.4, contrast: 1.2, clarity: 1.2,
};
const lim = (v, a, b) => (v < a ? a : v > b ? b : v);

for (const p of PRESETS) {
  for (const key of ['saturation', 'vibrance', 'temp', 'tint', 'contrast', 'clarity', 'fade', 'grain', 'vignette']) {
    if (p[key] !== undefined) {
      const mx = key === 'saturation' && p[key] <= -0.99 ? 1 : 1;   // الأبيض والأسود يبقى -1
      p[key] = p[key] <= -0.99 && key === 'saturation' ? -1 : lim(p[key] * CHAR[key], -mx, mx);
    }
  }
  if (p.hsl) {
    for (const b of Object.keys(p.hsl)) {
      const v = p.hsl[b];
      v.h = lim((v.h || 0) * CHAR.hsl, -1, 1);
      v.s = lim((v.s || 0) * CHAR.hsl, -1, 1);
      v.l = lim((v.l || 0) * CHAR.hsl, -1, 1);
    }
  }
  for (const t of ['shadowTint', 'highlightTint']) {
    if (p[t]) p[t].amount = lim(p[t].amount * CHAR.tintAmt, 0, 1);
  }
  if (p.curve && p.curve.rgb) {
    p.curve = { rgb: p.curve.rgb.map(([x, y]) => [x, lim(x + (y - x) * 1.35, 0, 1)]) };
  }
}
