// photos / videos / files live in IndexedDB (hundreds of MB, even GB) instead of localStorage (~5 MB for the whole app).
//
// how it fits together — the rest of the app doesn't change:
//  • the app keeps working with plain URL strings on items (item.media[].url, entry.photo, place.photo ...).
//  • what gets STORED in localStorage is a tiny reference ("idb:<id>") instead of the file itself   → write() / dehydrate
//  • what the app READS back is a blob: URL pointing at the file in IndexedDB                        → read() / hydrate
//  • anything big that still arrives as a data: URL (a freshly picked photo, an old item, a cloud download) is
//    turned into a file in IndexedDB the moment it is written, so nothing can ever fill localStorage up again.
//  • originals stay on this device at full quality; the cloud backup gets a resized copy (cloudCopy) because the
//    server accepts ~6 MB per request.
//
// initMedia() must finish before the app renders: it loads the files, moves anything already stored inline, and
// asks the browser to keep the storage permanently.

import { compressImage } from './imageCompress';

const DB_NAME = 'retrolist-media';
const BIG = 30000; // characters: a data: URL longer than this is moved out of localStorage
const PREFIX = 'idb:';

let db = null;
let available = false;
const byRef = new Map();   // 'idb:<id>'  -> blob: URL
const byUrl = new Map();   // blob: URL   -> 'idb:<id>'
const blobs = new Map();   // 'idb:<id>'  -> Blob (a cheap handle; the bytes stay on disk)
const pending = new Set(); // saves in flight
const memo = new Map();    // data: URL -> ref, for the duration of one write

const emit = (name, detail) => { try { window.dispatchEvent(new CustomEvent(name, { detail })); } catch (e) { /* non-browser */ } };

// ── tiny IndexedDB helpers ──
function openDb() {
  return new Promise((resolve, reject) => {
    const rq = indexedDB.open(DB_NAME, 1);
    rq.onupgradeneeded = () => {
      const d = rq.result;
      if (!d.objectStoreNames.contains('blobs')) d.createObjectStore('blobs');
      if (!d.objectStoreNames.contains('cloud')) d.createObjectStore('cloud');
    };
    rq.onsuccess = () => resolve(rq.result);
    rq.onerror = () => reject(rq.error);
    rq.onblocked = () => reject(new Error('storage blocked'));
  });
}
function run(store, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const r = fn(t.objectStore(store));
    t.oncomplete = () => resolve(r ? r.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('aborted'));
  });
}

export const mediaAvailable = () => available;
export const isMediaUrl = (u) => typeof u === 'string' && byUrl.has(u);

// ── saving a file: remember it right away (so the app can show it), persist it in the background ──
function persist(id, blob) {
  const p = (async () => {
    for (const wait of [0, 500, 2000, 5000]) {
      if (wait) await new Promise((r) => setTimeout(r, wait));
      try { await run('blobs', 'readwrite', (s) => s.put({ blob, at: Date.now() }, id)); return true; } catch (e) { /* retry */ }
    }
    emit('retrolist:media-failed');
    return false;
  })();
  pending.add(p);
  p.finally(() => pending.delete(p));
  return p;
}

function register(blob) {
  const id = 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
  const ref = PREFIX + id;
  const url = URL.createObjectURL(blob);
  byRef.set(ref, url);
  byUrl.set(url, ref);
  blobs.set(ref, blob);
  persist(id, blob);
  return { ref, url };
}

// a picked File / Blob -> blob: URL the app can use straight away (no base64 round trip, so even huge videos are fine)
export function saveBlob(blob) {
  if (!available) return null;
  return register(blob).url;
}

function dataUrlToBlob(dataUrl) {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return null;
  const head = dataUrl.slice(5, comma);
  const mime = head.split(';')[0] || 'application/octet-stream';
  let bytes;
  if (/;base64$/i.test(head)) {
    const bin = atob(dataUrl.slice(comma + 1));
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } else {
    bytes = new TextEncoder().encode(decodeURIComponent(dataUrl.slice(comma + 1)));
  }
  return new Blob([bytes], { type: mime });
}

function externalize(dataUrl) {
  if (memo.has(dataUrl)) return memo.get(dataUrl);
  let ref = dataUrl;
  try {
    const blob = dataUrlToBlob(dataUrl);
    if (blob) ref = register(blob).ref;
  } catch (e) { /* undecodable: leave it inline */ }
  if (!memo.size) queueMicrotask(() => memo.clear());
  memo.set(dataUrl, ref);
  return ref;
}

// JSON.stringify replacer used by store.write(): blob: URLs -> refs, big data: URLs -> files in IndexedDB
export function mediaReplacer(key, value) {
  if (typeof value !== 'string' || !available) return value;
  if (value.length > BIG) {
    return value.charCodeAt(0) === 100 && value.startsWith('data:') ? externalize(value) : value; // 'd'
  }
  if (value.charCodeAt(0) === 98 && value.startsWith('blob:')) return byUrl.get(value) || value; // 'b'
  return value;
}

// refs -> blob: URLs, in place (used by store.read() on freshly parsed JSON)
export function hydrate(v) {
  if (typeof v === 'string') return v.startsWith(PREFIX) && byRef.has(v) ? byRef.get(v) : v;
  if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) v[i] = hydrate(v[i]); return v; }
  if (v && typeof v === 'object') { for (const k of Object.keys(v)) v[k] = hydrate(v[k]); return v; }
  return v;
}
export const mayHaveRefs = (raw) => typeof raw === 'string' && raw.indexOf(PREFIX) >= 0;

// wait until every file handed over so far is safely stored -> true if all of them were
export async function flushMedia() {
  let ok = true;
  while (pending.size) {
    const r = await Promise.all([...pending]);
    if (r.some((x) => !x)) ok = false;
  }
  return ok;
}

// ── cloud copy: what gets uploaded in place of the original ──
const toDataUrl = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});
const CLOUD_EDGE = 1280;          // the uploaded copy of a photo: longest side, px
const CLOUD_QUALITY = 0.72;
const CLOUD_MAX_CHARS = 3000000;  // one record has to fit a ~6 MB request together with the rest of its sync batch
const CLOUD_FILE_MAX = 1500000;   // non-image files up to this size (bytes) travel as they are

// null = too big for the cloud; it stays on this device only
export async function cloudCopy(url) {
  const ref = byUrl.get(url);
  if (!ref) return url;
  const id = ref.slice(PREFIX.length);
  try { const hit = await run('cloud', 'readonly', (s) => s.get(id)); if (typeof hit === 'string') return hit; } catch (e) { /* recompute */ }
  const blob = blobs.get(ref);
  if (!blob) return null;
  let out = null;
  try {
    if (/^image\/(jpeg|jpg|png|webp)/i.test(blob.type)) out = await compressImage(await toDataUrl(blob), CLOUD_EDGE, CLOUD_QUALITY);
    else if (blob.size <= CLOUD_FILE_MAX) out = await toDataUrl(blob);
  } catch (e) { out = null; }
  if (out && out.length > CLOUD_MAX_CHARS) out = null;
  if (out) { try { await run('cloud', 'readwrite', (s) => s.put(out, id)); } catch (e) { /* cache only */ } }
  return out;
}

// ── start-up ──
async function loadAll() {
  await new Promise((resolve, reject) => {
    const t = db.transaction('blobs', 'readonly');
    const rq = t.objectStore('blobs').openCursor();
    rq.onsuccess = () => {
      const c = rq.result;
      if (!c) return;
      const blob = c.value && c.value.blob;
      if (blob) {
        const ref = PREFIX + c.key;
        const url = URL.createObjectURL(blob);
        byRef.set(ref, url); byUrl.set(url, ref); blobs.set(ref, blob);
      }
      c.continue();
    };
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
  });
}

// everything already stored inline (photos saved by earlier versions) moves into IndexedDB. a stored value is only
// replaced once its files are confirmed saved, so a failure can never lose a photo.
async function migrateInline() {
  const keys = [];
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.indexOf('retrolist_') === 0) keys.push(k); }
  let moved = 0;
  for (const key of keys) {
    let raw;
    try { raw = localStorage.getItem(key); } catch (e) { continue; }
    if (!raw || raw.length < BIG || raw.indexOf('"data:') < 0) continue;
    let out;
    try { out = JSON.stringify(JSON.parse(raw), mediaReplacer); } catch (e) { continue; }
    if (out.length >= raw.length) continue;
    if (!(await flushMedia())) continue; // couldn't store the files: keep the inline copy
    try { localStorage.setItem(key, out); moved++; } catch (e) { /* keep as is */ }
  }
  return moved;
}

// files no stored item points to any more (deleted photos, cancelled edits) are removed — but never anything younger than a day
export async function collectGarbage() {
  if (!available) return 0;
  const used = new Set();
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k || k.indexOf('retrolist_') !== 0) continue;
    const raw = localStorage.getItem(k) || '';
    if (raw.indexOf(PREFIX) < 0) continue;
    const re = /idb:(m[a-z0-9]+)/g;
    let m;
    while ((m = re.exec(raw))) used.add(m[1]);
  }
  const dead = [];
  await new Promise((resolve, reject) => {
    const t = db.transaction('blobs', 'readonly');
    const rq = t.objectStore('blobs').openCursor();
    rq.onsuccess = () => {
      const c = rq.result;
      if (!c) return;
      const at = (c.value && c.value.at) || 0;
      if (!used.has(String(c.key)) && Date.now() - at > 24 * 3600 * 1000) dead.push(String(c.key));
      c.continue();
    };
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
  });
  for (const id of dead) {
    try { await run('blobs', 'readwrite', (s) => s.delete(id)); await run('cloud', 'readwrite', (s) => s.delete(id)); } catch (e) { /* next time */ }
    const ref = PREFIX + id;
    const url = byRef.get(ref);
    if (url) { try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ } byUrl.delete(url); }
    byRef.delete(ref); blobs.delete(ref);
  }
  return dead.length;
}

let starting = null;
export function initMedia() {
  if (starting) return starting;
  starting = (async () => {
    try {
      if (typeof indexedDB === 'undefined') return;
      db = await openDb();
      await loadAll();
      available = true;
      try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* best effort */ }
    } catch (e) {
      console.error('media storage unavailable — photos stay in the small browser storage', e);
      available = false;
      return;
    }
    try { await migrateInline(); } catch (e) { console.error('moving stored photos failed (they stay where they are)', e); }
    setTimeout(() => { collectGarbage().catch(() => {}); }, 20000);
  })();
  return starting;
}
