/* سجلّ آخر خمس صور.

   مخزنان لا واحد: `files` يحمل بايتات الأصل وتُكتب مرّة عند الفتح، و`items`
   يحمل الوصف وحالة التعديل وتُكتب كلّما سكنت يدك. لو جُمعا لأُعيدت كتابة
   ثلاثة ميغابايت كل مرة تحرّك فيها منزلقًا.

   يُحفظ الأصل كما جاء — ببيانات EXIF كاملة — لا الصورة المعدّلة، فالعودة
   إلى صورة قديمة تبدأ من حيث تركتَها لا من نسخة مطبوخة. */

const DB = 'adasa-history';
const VER = 1;
const ITEMS = 'items';
const FILES = 'files';
export const MAX = 5;

let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB, VER);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains(ITEMS)) d.createObjectStore(ITEMS, { keyPath: 'id' });
      if (!d.objectStoreNames.contains(FILES)) d.createObjectStore(FILES);
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}

function run(store, mode, fn) {
  return open().then((d) => new Promise((res, rej) => {
    const tx = d.transaction(store, mode);
    const out = fn(tx.objectStore(store));
    tx.oncomplete = () => res(out && out.result !== undefined ? out.result : out);
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error);
  }));
}

/** السجلّ كاملًا، الأحدث أولًا */
export async function list() {
  try {
    const all = await run(ITEMS, 'readonly', (s) => s.getAll());
    return (all || []).sort((a, b) => b.ts - a.ts);
  } catch { return []; }
}

/** يحفظ بايتات الأصل مرّة واحدة */
export async function putFile(id, blob) {
  try { await run(FILES, 'readwrite', (s) => s.put(blob, id)); return true; }
  catch { return false; }
}

/** يحدّث الوصف وحالة التعديل، ويقصّ السجلّ عند الحدّ */
export async function putItem(item) {
  try {
    await run(ITEMS, 'readwrite', (s) => s.put(item));
    const all = await list();
    for (const old of all.slice(MAX)) await remove(old.id);
    return true;
  } catch { return false; }
}

export async function getFile(id) {
  try { return await run(FILES, 'readonly', (s) => s.get(id)); }
  catch { return null; }
}

export async function getItem(id) {
  try { return await run(ITEMS, 'readonly', (s) => s.get(id)); }
  catch { return null; }
}

export async function remove(id) {
  try {
    await run(ITEMS, 'readwrite', (s) => s.delete(id));
    await run(FILES, 'readwrite', (s) => s.delete(id));
    return true;
  } catch { return false; }
}

export async function clear() {
  try {
    await run(ITEMS, 'readwrite', (s) => s.clear());
    await run(FILES, 'readwrite', (s) => s.clear());
    return true;
  } catch { return false; }
}

export const newId = () =>
  (self.crypto && crypto.randomUUID ? crypto.randomUUID() : 'h' + Date.now() + Math.random().toString(36).slice(2));

/** «قبل دقيقتين» · «أمس» · «٣ نوفمبر» */
export function when(ts) {
  const d = Date.now() - ts;
  const ar = (n) => Number(n).toLocaleString('ar-EG');
  if (d < 60e3) return 'الآن';
  if (d < 3600e3) {
    const m = Math.floor(d / 60e3);
    return m === 1 ? 'قبل دقيقة' : m === 2 ? 'قبل دقيقتين' : `قبل ${ar(m)} دقيقة`;
  }
  if (d < 86400e3) {
    const h = Math.floor(d / 3600e3);
    return h === 1 ? 'قبل ساعة' : h === 2 ? 'قبل ساعتين' : `قبل ${ar(h)} ساعات`;
  }
  if (d < 172800e3) return 'أمس';
  return new Date(ts).toLocaleDateString('ar-EG', { day: 'numeric', month: 'long' });
}
