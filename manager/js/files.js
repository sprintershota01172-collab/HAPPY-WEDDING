// 添付ファイルと自動バックアップを IndexedDB に保存する
const DB = 'hwm_files_v1';
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('blobs'); r.result.createObjectStore('backups'); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode); const s = t.objectStore(store);
    const out = fn(s);
    t.oncomplete = () => res(out?.result ?? out); t.onerror = () => rej(t.error);
  });
}
export const putBlob = (id, blob) => tx('blobs', 'readwrite', (s) => s.put(blob, id));
export const getBlob = (id) => tx('blobs', 'readonly', (s) => s.get(id));
export const delBlob = (id) => tx('blobs', 'readwrite', (s) => s.delete(id));

// 写真は長辺1600pxのJPEGに縮小（領収書が読める大きさ）
export async function prepareFile(file) {
  if (!file.type.startsWith('image/')) {
    if (file.size > 8 * 1024 * 1024) throw new Error('8MBを超えるファイルは添付できません');
    return { blob: file, name: file.name, type: file.type || 'application/octet-stream' };
  }
  const bmp = await loadImage(file);
  const max = 1600; const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  let q = 0.8; let blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', q));
  while (blob && blob.size > 600 * 1024 && q > 0.45) { q -= 0.1; blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', q)); }
  return { blob, name: (file.name || 'photo').replace(/\.\w+$/, '') + '.jpg', type: 'image/jpeg' };
}
function loadImage(file) {
  return new Promise((res, rej) => { const img = new Image(); img.onload = () => res(img); img.onerror = () => rej(new Error('画像を読み込めませんでした')); img.src = URL.createObjectURL(file); });
}
export function blobToDataURL(blob) { return new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(blob); }); }
export async function dataURLToBlob(url) { return (await fetch(url)).blob(); }

// ---- 自動バックアップ（1日1回、10世代） ----
export async function autoBackup(json, { force = false, reason = 'auto' } = {}) {
  try {
    const key = new Date().toISOString().slice(0, 10) + (reason === 'auto' ? '' : '_' + reason + '_' + Date.now());
    const keys = await listBackups();
    if (!force && keys.includes(key)) return false;
    await tx('backups', 'readwrite', (s) => s.put(json, key));
    const all = (await listBackups()).sort();
    for (const k of all.slice(0, Math.max(0, all.length - 10))) await tx('backups', 'readwrite', (s) => s.delete(k));
    return true;
  } catch { return false; }
}
export async function listBackups() { const d = await db(); return new Promise((res) => { const r = d.transaction('backups').objectStore('backups').getAllKeys(); r.onsuccess = () => res(r.result.map(String)); r.onerror = () => res([]); }); }
export const getBackup = (key) => tx('backups', 'readonly', (s) => s.get(key));
