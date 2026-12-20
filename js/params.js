/* تعريف كل معامل تعديل: مداه، خطوته، واللوحة التي ينتمي إليها — بترتيب Lightroom */

export const BANDS = [
  { id: 'red', name: 'أحمر', hue: 0 },
  { id: 'orange', name: 'برتقالي', hue: 30 },
  { id: 'yellow', name: 'أصفر', hue: 60 },
  { id: 'green', name: 'أخضر', hue: 110 },
  { id: 'aqua', name: 'سماوي', hue: 180 },
  { id: 'blue', name: 'أزرق', hue: 220 },
  { id: 'purple', name: 'بنفسجي', hue: 260 },
  { id: 'magenta', name: 'وردي', hue: 310 },
];

export const PANELS = [
  {
    id: 'light', name: 'الضوء', icon: 'sun',
    params: [
      { id: 'exposure', name: 'التعريض', min: -2, max: 2, step: 0.01, unit: 'ستوب' },
      { id: 'contrast', name: 'التباين', min: -1, max: 1, step: 0.01 },
      { id: 'highlights', name: 'الإبرازات', min: -1, max: 1, step: 0.01 },
      { id: 'shadows', name: 'الظلال', min: -1, max: 1, step: 0.01 },
      { id: 'whites', name: 'الأبيض', min: -1, max: 1, step: 0.01 },
      { id: 'blacks', name: 'الأسود', min: -1, max: 1, step: 0.01 },
      { id: 'faceBalance', name: 'موازنة الوجوه', min: 0, max: 1, step: 0.01, needsFace: true },
    ],
  },
  {
    id: 'color', name: 'اللون', icon: 'drop',
    params: [
      { id: 'temp', name: 'الحرارة', min: -1, max: 1, step: 0.01, grad: 'temp' },
      { id: 'tint', name: 'الصبغة', min: -1, max: 1, step: 0.01, grad: 'tint' },
      { id: 'vibrance', name: 'الحيوية', min: -1, max: 1, step: 0.01 },
      { id: 'saturation', name: 'التشبّع', min: -1, max: 1, step: 0.01 },
    ],
    mixer: true,
  },
  {
    id: 'effects', name: 'التأثيرات', icon: 'sparkle',
    params: [
      { id: 'clarity', name: 'الوضوح', min: -1, max: 1, step: 0.01 },
      { id: 'texture', name: 'الملمس', min: -1, max: 1, step: 0.01 },
      { id: 'dehaze', name: 'إزالة الضباب', min: -1, max: 1, step: 0.01 },
      { id: 'vignette', name: 'تظليل الحواف', min: -1, max: 1, step: 0.01 },
      { id: 'grain', name: 'الحُبيبات', min: 0, max: 1, step: 0.01 },
      { id: 'fade', name: 'البهتان', min: 0, max: 1, step: 0.01 },
    ],
  },
  {
    id: 'detail', name: 'التفاصيل', icon: 'focus',
    params: [
      { id: 'deconv', name: 'استرجاع التفاصيل', min: 0, max: 1, step: 0.01 },
      { id: 'sharpen', name: 'الحدة', min: 0, max: 1, step: 0.01 },
      { id: 'denoise', name: 'تقليل التشويش', min: 0, max: 1, step: 0.01 },
      { id: 'skin', name: 'تنعيم البشرة', min: 0, max: 1, step: 0.01 },
    ],
  },
];

export const ALL_PARAMS = PANELS.flatMap((p) => p.params);
export const PARAM_BY_ID = Object.fromEntries(ALL_PARAMS.map((p) => [p.id, p]));

export function defaults() {
  const p = {};
  for (const a of ALL_PARAMS) p[a.id] = 0;
  p.hsl = Object.fromEntries(BANDS.map((b) => [b.id, { h: 0, s: 0, l: 0 }]));
  p.curve = { rgb: null, r: null, g: null, b: null };
  p.shadowTint = { hue: 210, amount: 0 };
  p.highlightTint = { hue: 40, amount: 0 };
  p.grainSeed = 7.3;
  return p;
}

export function isDefault(p, id) {
  return Math.abs(p[id] || 0) < 0.001;
}

/* دمج فلتر فوق معاملات حالية */
export function applyPreset(base, preset) {
  const out = defaults();
  for (const a of ALL_PARAMS) out[a.id] = preset[a.id] !== undefined ? preset[a.id] : 0;
  if (preset.hsl) {
    for (const b of BANDS) {
      if (preset.hsl[b.id]) out.hsl[b.id] = Object.assign({ h: 0, s: 0, l: 0 }, preset.hsl[b.id]);
    }
  }
  out.curve = preset.curve ? Object.assign({ rgb: null, r: null, g: null, b: null }, preset.curve)
                           : { rgb: null, r: null, g: null, b: null };
  out.shadowTint = Object.assign({ hue: 210, amount: 0 }, preset.shadowTint || {});
  out.highlightTint = Object.assign({ hue: 40, amount: 0 }, preset.highlightTint || {});
  out.grainSeed = base.grainSeed;
  // الموازنة تصحيحٌ لهذه الصورة بعينها، لا مظهرٌ يحمله الفلتر، فتنجو منه
  out.faceBalance = base.faceBalance || 0;
  return out;
}

/* كم ابتعدت المعاملات عن الصفر — لعرض علامة «معدّلة» */
export function editCount(p) {
  let n = 0;
  for (const a of ALL_PARAMS) if (Math.abs(p[a.id] || 0) > 0.004) n++;
  for (const b of BANDS) {
    const v = p.hsl[b.id];
    if (v && (Math.abs(v.h) > 0.004 || Math.abs(v.s) > 0.004 || Math.abs(v.l) > 0.004)) n++;
  }
  if (p.curve && p.curve.rgb) n++;
  if (p.shadowTint.amount || p.highlightTint.amount) n++;
  return n;
}
