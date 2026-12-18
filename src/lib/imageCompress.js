// photos are kept as data URLs in the browser's localStorage, which holds only ~5 MB for the WHOLE app. a phone
// photo at full resolution is several MB on its own, so storing it made the save fail (silently) and the item
// never appeared. everything that stores a photo goes through compressImage first: longest side capped at
// MAX_EDGE, re-encoded as JPEG. ~1600 px is still sharp on a phone screen and lands around 200-400 KB.
import { getFolders, saveFolders, getJournal, saveJournal, getEvents, saveEvents, getMapFolders, saveMapFolders } from './store';
import { getAccount } from './localAuth';

export const MAX_EDGE = 1600;
export const QUALITY = 0.82;
const SMALL_ENOUGH = 350000; // characters; a photo already under this and within MAX_EDGE is left alone
const HUGE = 500000;         // stored photos bigger than this get shrunk by the one-time cleanup

export function compressImage(src, maxEdge = MAX_EDGE, quality = QUALITY) {
  return new Promise((resolve) => {
    if (typeof src !== 'string' || !/^data:image\/(jpeg|jpg|png|webp)/i.test(src)) return resolve(src);
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth, h = img.naturalHeight;
        if (!w || !h) return resolve(src);
        const k = Math.min(1, maxEdge / Math.max(w, h));
        if (k === 1 && src.length < SMALL_ENOUGH) return resolve(src);
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(w * k));
        c.height = Math.max(1, Math.round(h * k));
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff'; // transparent PNGs become white instead of black when saved as JPEG
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        const out = c.toDataURL('image/jpeg', quality);
        resolve(out && out.length < src.length ? out : src);
      } catch (e) { resolve(src); }
    };
    img.onerror = () => resolve(src);
    img.src = src;
  });
}

// every oversized image data-URL string anywhere inside a value
function collectHuge(v, found) {
  if (typeof v === 'string') { if (v.length > HUGE && /^data:image\//i.test(v)) found.add(v); return; }
  if (Array.isArray(v)) { v.forEach((x) => collectHuge(x, found)); return; }
  if (v && typeof v === 'object') Object.keys(v).forEach((k) => collectHuge(v[k], found));
}
// a copy of the value with those strings swapped for their shrunk versions (same object back if nothing changed)
function swap(v, map) {
  if (typeof v === 'string') return map.has(v) ? map.get(v) : v;
  if (Array.isArray(v)) { let ch = false; const o = v.map((x) => { const n = swap(x, map); if (n !== x) ch = true; return n; }); return ch ? o : v; }
  if (v && typeof v === 'object') { let ch = false; const o = {}; Object.keys(v).forEach((k) => { const n = swap(v[k], map); if (n !== v[k]) ch = true; o[k] = n; }); return ch ? o : v; }
  return v;
}

let shrinking = false;
// photos saved before the resize existed are what filled the storage up. shrink them so there is room again.
// the (slow) shrinking runs first on copies; the stored data is then re-read and updated in one quick step, so
// nothing the person edits in the meantime gets overwritten.
export async function shrinkStoredPhotos() {
  if (shrinking) return 0;
  shrinking = true;
  try {
    const found = new Set();
    [getFolders(), getJournal(), getEvents(), getMapFolders()].forEach((c) => collectHuge(c, found));
    if (!found.size) return 0;
    const map = new Map();
    for (const url of found) {
      const small = await compressImage(url);
      if (small && small.length < url.length) map.set(url, small);
    }
    if (!map.size) return 0;
    [[getFolders, saveFolders], [getJournal, saveJournal], [getEvents, saveEvents], [getMapFolders, saveMapFolders]].forEach(([get, save]) => {
      const cur = get();
      const next = swap(cur, map);
      if (next !== cur) save(next);
    });
    return map.size;
  } finally {
    shrinking = false;
  }
}

// once per account on the first start after this update (and again whenever a save runs out of room)
export function shrinkStoredPhotosOnce() {
  try {
    const acc = getAccount();
    if (!acc) return Promise.resolve(0);
    const flag = 'retrolist_' + acc.username + '__photos_shrunk_v1';
    if (localStorage.getItem(flag)) return Promise.resolve(0);
    return shrinkStoredPhotos().then((n) => { try { localStorage.setItem(flag, '1'); } catch (e) { /* ignore */ } return n; });
  } catch (e) { return Promise.resolve(0); }
}
