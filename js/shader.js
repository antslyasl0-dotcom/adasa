/* شيدرات المعالجة — كل الحساب في الضوء الخطّي بدقة عائمة */

export const VERT = `#version 300 es
in vec2 aPos;
out vec2 vUV;
void main(){
  vUV = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

/* تمويه غاوسي بمرّتين — أساس الوضوح والملمس وإزالة الضباب */
export const BLUR = `#version 300 es
precision highp float;
in vec2 vUV;
out vec4 outColor;
uniform sampler2D uTex;
uniform vec2 uDir;        // اتجاه المرور بالبكسل
void main(){
  float w[5] = float[](0.2270270, 0.1945946, 0.1216216, 0.0540541, 0.0162162);
  vec3 sum = texture(uTex, vUV).rgb * w[0];
  for (int i = 1; i < 5; i++) {
    vec2 off = uDir * float(i) * 1.3;
    sum += texture(uTex, vUV + off).rgb * w[i];
    sum += texture(uTex, vUV - off).rgb * w[i];
  }
  outColor = vec4(sum, 1.0);
}`;


/* فكّ الالتفاف بطريقة ريتشاردسون–لوسي.
   التمويه البصري عملية رياضية معروفة، وهذه تعكسها بالتكرار:
   نفترض صورة حادّة، نموّهها، نقارنها بالملتقَط، ونصحّح الفرق. مرّتين أو ثلاثًا.
   هذا يسترجع تفصيلًا مسجَّلًا فعلًا في الملف، بخلاف الشحذ الذي يضخّم الحواف فحسب. */
export const RL = `#version 300 es
precision highp float;
in vec2 vUV;
out vec4 outColor;
uniform sampler2D uA;
uniform sampler2D uB;
uniform vec2  uDir;        // اتجاه التمويه (0 للأوضاع الأخرى)
uniform vec4  uTile;       // لجلب المنطقة الصحيحة من الصورة الأصلية
uniform float uDamp;       // حدّ التصحيح — يمنع تضخيم التشويش
uniform int   uMode;       // 3 جلب · 0 تمويه · 1 نسبة · 2 ضرب

void main(){
  if (uMode == 3) {
    vec2 g = vec2(uTile.x + vUV.x * uTile.z, uTile.y + (1.0 - vUV.y) * uTile.w);
    outColor = vec4(texture(uA, g).rgb, 1.0);
  } else if (uMode == 0) {
    float w[3] = float[](0.38774, 0.24477, 0.06136);
    vec3 sum = texture(uA, vUV).rgb * w[0];
    sum += (texture(uA, vUV + uDir).rgb + texture(uA, vUV - uDir).rgb) * w[1];
    sum += (texture(uA, vUV + uDir * 2.0).rgb + texture(uA, vUV - uDir * 2.0).rgb) * w[2];
    outColor = vec4(sum, 1.0);
  } else if (uMode == 1) {
    vec3 o = texture(uA, vUV).rgb;
    vec3 c = texture(uB, vUV).rgb;
    vec3 r = o / max(c, vec3(0.004));
    outColor = vec4(clamp(r, 1.0 - uDamp, 1.0 + uDamp), 1.0);
  } else {
    outColor = vec4(clamp(texture(uA, vUV).rgb * texture(uB, vUV).rgb, 0.0, 1.0), 1.0);
  }
}`;

export const MAIN = `#version 300 es
precision highp float;
in vec2 vUV;
out vec4 outColor;

uniform sampler2D uTex;      // الصورة الأصلية (للمقارنة قبل/بعد)
uniform sampler2D uSrc;      // المصدر بعد فكّ الالتفاف، بمقاس ما يُرسم
uniform vec2  uSrcTexel;     // بكسل واحد من uSrc
uniform sampler2D uBlur;     // نسخة ممّوهة للوضوح وإزالة الضباب
uniform sampler2D uCurve;    // المنحنى النغمي كجدول بحث
uniform vec2  uTexel;        // حجم البكسل الواحد
uniform vec4  uTile;         // (إزاحة س، إزاحة ص، مقياس س، مقياس ص) لتحويل إحداثيات الجزء إلى إحداثيات الصورة كاملة
uniform float uSplit;        // موضع المقارنة قبل/بعد (1.0 = كل الصورة معدّلة)

uniform float uExposure, uContrast, uHighlights, uShadows, uWhites, uBlacks;
uniform float uTemp, uTint, uVibrance, uSaturation;
uniform float uClarity, uTexture, uDehaze, uSharpen, uDenoise;
uniform float uVignette, uGrain, uFade, uGrainSeed;
uniform vec3  uShadowTint, uHighlightTint;   // تدرّج لوني (hue مرمّز كـ rgb)، z = القوة
uniform float uHueShift[8], uSatShift[8], uLumShift[8];   // مازج HSL لثماني قنوات
uniform vec2  uBlurTexel;   // بكسل نسيج التمويه
uniform float uSkin;         // تنعيم البشرة
uniform sampler2D uFaceMask; // موازنة الوجوه: r=تعريض g=دفء b=تشبّع a=تغطية
uniform float uFaceAmt;      // قوّة الموازنة

const float EPS = 1e-6;

/* ===== تحويلات فضاء اللون ===== */
vec3 toLinear(vec3 c){
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
vec3 toSRGB(vec3 c){
  c = max(c, 0.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
float luma(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

vec3 rgb2hsv(vec3 c){
  vec4 K = vec4(0.0, -1.0/3.0, 2.0/3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + EPS)), d / (q.x + EPS), q.x);
}
vec3 hsv2rgb(vec3 c){
  vec4 K = vec4(1.0, 2.0/3.0, 1.0/3.0, 3.0);
  vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
  return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
}

float rand(vec2 co){ return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453); }

/* وزن «هذا بكسل بشرة» — نفس الصيغة الموجودة في faces.js حرفًا بحرف،
   فما يُقاس على المعالج هو ما يُرفع على كرت الرسوميات. */
float skinWeight(vec3 c){
  float mx = max(max(c.r, c.g), c.b), mn = min(min(c.r, c.g), c.b);
  float d = mx - mn;
  if (mx < 0.012 || d < 1e-6) return 0.0;
  float h;
  if (mx == c.r)      h = ((c.g - c.b) / d) / 6.0;
  else if (mx == c.g) h = (2.0 + (c.b - c.r) / d) / 6.0;
  else                h = (4.0 + (c.r - c.g) / d) / 6.0;
  if (h < 0.0) h += 1.0;
  float sat = d / mx;
  float hh = h > 0.6 ? h - 1.0 : h;
  float wh = smoothstep(-0.075, -0.025, hh) * (1.0 - smoothstep(0.125, 0.175, hh));
  float ws = smoothstep(0.045, 0.11, sat) * (1.0 - smoothstep(0.72, 0.92, sat));
  float wv = smoothstep(0.012, 0.05, mx);
  return wh * ws * wv;
}

/* وزن ناعم لقناة لونية حول زاوية مركزية */
float bandWeight(float hue, float center){
  float d = abs(hue - center);
  d = min(d, 1.0 - d);            // المسافة الدائرية
  return smoothstep(0.0833, 0.0, d);   // نصف قطر ٣٠ درجة
}

void main(){
  // الموضع داخل الصورة كاملة، ومحور ص من الأعلى كما ترتّبه الصورة
  vec2 gUV = vec2(uTile.x + vUV.x * uTile.z, uTile.y + (1.0 - vUV.y) * uTile.w);
  vec3 src = texture(uSrc, vUV).rgb;
  vec3 c = toLinear(src);

  /* ===== التعريض بوحدة الستوب ===== */
  c *= exp2(uExposure);

  /* ===== توازن الأبيض: حرارة وصبغة بأوزان خطّية ===== */
  c.r *= 1.0 + uTemp * 0.38;
  c.b *= 1.0 - uTemp * 0.38;
  c.g *= 1.0 + uTint * 0.22;
  c.r *= 1.0 - uTint * 0.07;
  c.b *= 1.0 - uTint * 0.07;

  /* ===== موازنة الوجوه =====
     قبل أيّ عملية عامّة: الوجه يُصحَّح وحده، ثمّ تمرّ التدرّجات النغمية على
     صورةٍ وجوهها صحيحة أصلًا، فلا تُضطرّ إلى رفع الغرفة كلّها لأجلها. */
  if (uFaceAmt > 0.001) {
    vec4 fm = texture(uFaceMask, gUV);
    if (fm.a > 0.004) {
      float skin = skinWeight(toSRGB(c));
      // الشعر والنظّارة داخل البيضاوي يأخذان نصيبًا أقلّ، لا صفرًا،
      // وإلّا ظهر الوجه مضاءً فوق رأسٍ معتم — وهذا أسوأ من قبلُ.
      float kf = fm.a * mix(0.34, 1.0, skin) * uFaceAmt;
      float ev = (fm.r * 4.0 - 2.0) * kf;
      float dw = (fm.g - 0.5) * kf;
      float ds = (fm.b - 0.5) * kf;
      c *= exp2(ev);
      c.r *= 1.0 + dw * 0.85;
      c.b *= 1.0 - dw * 0.85;
      float lf = luma(c);
      c = max(mix(vec3(lf), c, 1.0 + ds * 2.2), 0.0);
    }
  }

  /* ===== إزالة الضباب: طرح الضوء المتناثر مع رفع التباين ===== */
  if (abs(uDehaze) > 0.001) {
    vec3 haze = toLinear(texture(uBlur, gUV).rgb);
    float airlight = max(max(haze.r, haze.g), haze.b);
    float t = clamp(1.0 - uDehaze * 0.62 * airlight, 0.25, 1.0);
    c = (c - uDehaze * 0.3 * haze) / t;
  }

  vec3 g = toSRGB(c);           // الأقنعة النغمية تُحسب في الفضاء الإدراكي
  float L = luma(g);

  /* ===== الإبرازات والظلال بأقنعة إضاءة ناعمة ===== */
  float hiMask = smoothstep(0.42, 1.0, L);
  float loMask = 1.0 - smoothstep(0.0, 0.58, L);
  g += uHighlights * 0.42 * hiMask * (uHighlights > 0.0 ? (1.0 - g) : g);
  g += uShadows    * 0.46 * loMask * (uShadows    > 0.0 ? (1.0 - g) : g);

  /* ===== الأبيض والأسود: تحريك الطرفين ===== */
  float wMask = smoothstep(0.52, 1.0, L);
  float bMask = 1.0 - smoothstep(0.0, 0.46, L);
  g += uWhites * 0.3 * wMask;
  g -= uBlacks * 0.3 * bMask;
  g = max(g, 0.0);

  /* ===== التباين حول نقطة ارتكاز إدراكية ===== */
  float k = uContrast * 0.85;
  g = clamp(g, 0.0, 1.0);
  if (k > 0.0) g = mix(g, g * g * (3.0 - 2.0 * g), k);               // منحنى S للزيادة
  else         g = 0.5 + (g - 0.5) * (1.0 + k * 0.7);                // تسطيح للنقصان

  /* ===== المنحنى النغمي ===== */
  g = clamp(g, 0.0, 1.0);
  g = vec3(texture(uCurve, vec2(g.r, 0.5)).r,
           texture(uCurve, vec2(g.g, 0.5)).g,
           texture(uCurve, vec2(g.b, 0.5)).b);

  /* ===== الوضوح والملمس: تباين محلي بنصفَي قطر ===== */
  if (abs(uClarity) > 0.001 || abs(uTexture) > 0.001) {
    vec3 blurred = texture(uBlur, gUV).rgb;
    vec3 fine = g - blurred;
    float protectEdges = 1.0 - smoothstep(0.82, 1.0, luma(g));
    g += fine * (uClarity * 0.85 + uTexture * 0.55) * protectEdges;
  }

  /* ===== مرحلة التفاصيل: حدّة عند الحواف، تنعيم في المسطّحات =====
     قناع الحواف يُستخرج من النسخة المموّهة لأن التشويش لا ينجو من التمويه،
     بينما الحافة الحقيقية تنجو. بهذا لا نشحذ التشويش ولا نُذيب الحواف. */
  if (uSharpen > 0.001 || uDenoise > 0.001) {
    vec2 b2 = uBlurTexel * 1.5;
    vec3 bx = texture(uBlur, gUV + vec2(b2.x, 0.0)).rgb - texture(uBlur, gUV - vec2(b2.x, 0.0)).rgb;
    vec3 by = texture(uBlur, gUV + vec2(0.0, b2.y)).rgb - texture(uBlur, gUV - vec2(0.0, b2.y)).rgb;
    float edge = smoothstep(0.012, 0.14, length(bx) + length(by));

    vec3 avg = (texture(uSrc, vUV + vec2(uSrcTexel.x, 0.0)).rgb
              + texture(uSrc, vUV - vec2(uSrcTexel.x, 0.0)).rgb
              + texture(uSrc, vUV + vec2(0.0, uSrcTexel.y)).rgb
              + texture(uSrc, vUV - vec2(0.0, uSrcTexel.y)).rgb) * 0.25;
    vec3 hf = src - avg;                       // التردّد العالي: تشويش + تفاصيل دقيقة
    float amp = 1.0 + max(uExposure, 0.0) * 0.85;   // رفع التعريض يضخّم التشويش أيضًا
    float gain = uSharpen * 1.25 * mix(0.18, 1.0, edge)
               - uDenoise * 1.05 * amp * (1.0 - edge * 0.88);
    g += hf * gain;
  }

  /* ===== مازج HSL لثماني قنوات ===== */
  vec3 hsv = rgb2hsv(clamp(g, 0.0, 1.0));
  float centers[8] = float[](0.0, 0.0833, 0.1667, 0.3056, 0.5, 0.6111, 0.7222, 0.8611);
  float dH = 0.0, dS = 0.0, dL = 0.0;
  for (int i = 0; i < 8; i++) {
    float w = bandWeight(hsv.x, centers[i]) * hsv.y;
    dH += uHueShift[i] * w;
    dS += uSatShift[i] * w;
    dL += uLumShift[i] * w;
  }
  hsv.x = fract(hsv.x + dH * 0.08);
  hsv.y = clamp(hsv.y * (1.0 + dS), 0.0, 1.0);
  hsv.z = clamp(hsv.z * (1.0 + dL * 0.5), 0.0, 1.0);
  g = hsv2rgb(hsv);

  /* ===== الحيوية والتشبّع ===== */
  float lum = luma(g);
  float sat = length(g - vec3(lum));
  g = mix(vec3(lum), g, 1.0 + uVibrance * (1.0 - smoothstep(0.0, 0.5, sat)) * 1.4);
  g = mix(vec3(luma(g)), g, 1.0 + uSaturation);

  /* ===== تدرّج لوني منفصل للظلال والإبرازات ===== */
  float l2 = luma(clamp(g, 0.0, 1.0));
  g += uShadowTint.xyz * (1.0 - smoothstep(0.0, 0.62, l2)) * 0.5;
  g += uHighlightTint.xyz * smoothstep(0.38, 1.0, l2) * 0.5;

  /* ===== بهتان الأفلام: رفع نقطة السواد ===== */
  g = mix(g, g * (1.0 - uFade * 0.35) + uFade * 0.11, step(0.001, uFade));

  /* ===== تنعيم البشرة: مزج مقنّع بلون البشرة ===== */
  if (uSkin > 0.001) {
    vec3 sm = texture(uBlur, gUV).rgb;
    vec3 h2 = rgb2hsv(clamp(g, 0.0, 1.0));
    float isSkin = smoothstep(0.02, 0.055, h2.x) * (1.0 - smoothstep(0.10, 0.14, h2.x))
                 * smoothstep(0.10, 0.18, h2.y) * (1.0 - smoothstep(0.62, 0.85, h2.y))
                 * smoothstep(0.20, 0.32, h2.z);
    float keepDetail = clamp(length(g - sm) * 5.5, 0.0, 1.0);
    g = mix(g, mix(sm, g, keepDetail * 0.55), isSkin * uSkin * 0.9);
  }

  /* ===== تظليل الحواف ===== */
  if (abs(uVignette) > 0.001) {
    vec2 p = (gUV - 0.5) * vec2(1.0, 1.0);
    float r = length(p) * 1.414;
    float v = 1.0 - uVignette * smoothstep(0.32, 1.0, r) * 0.85;
    g *= v;
  }

  /* ===== حُبيبات الفيلم ===== */
  if (uGrain > 0.001) {
    float n = rand(gUV * 1024.0 + uGrainSeed) - 0.5;
    g += n * uGrain * 0.14 * (1.0 - smoothstep(0.75, 1.0, luma(g)));
  }

  vec3 result = clamp(g, 0.0, 1.0);

  /* موضع المقارنة: يسار الخط الأصل ويمينه المعدّل (الواجهة عربية) */
  outColor = vec4(gUV.x > uSplit ? texture(uTex, gUV).rgb : result, 1.0);
}`;
