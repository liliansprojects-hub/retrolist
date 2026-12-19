// offline-first localStorage data layer for retrolist
import { getAccount, migrateLegacyData } from './localAuth';
import { hydrate, mayHaveRefs, mediaReplacer } from './mediaStore';

const PREFIX = 'retrolist_';

// per-account data isolation: every data key is scoped by the logged-in username.
// credentials + session stay global (managed in localAuth); only app data is scoped.
// while set, every read/write is scoped to this username instead of the signed-in one (see runAsUser)
let scopeOverride = null;
function scopedKey(key) {
  if (scopeOverride) return `${PREFIX}${scopeOverride}__${key}`;
  const acc = getAccount && getAccount();
  return acc ? `${PREFIX}${acc.username}__${key}` : `${PREFIX}${key}`;
}

// run fn with all store reads/writes aimed at `username`'s data, even when that account isn't the signed-in one yet.
// sign-in on a new device downloads the account's data BEFORE the session exists; without this the download was
// written to the un-scoped keys and the account looked empty once signed in.
export function runAsUser(username, fn) {
  const prev = scopeOverride;
  scopeOverride = username ? String(username).trim().toLowerCase() : null;
  try { return fn(); } finally { scopeOverride = prev; }
}

// one-time migration: assign pre-isolation (un-scoped) data to the first user who logs in
try {
  const _acc = getAccount && getAccount();
  if (_acc) migrateLegacyData(_acc.username);
} catch {}

const read = (key, fallback) => {
  try {
    const raw = localStorage.getItem(scopedKey(key));
    if (!raw) return fallback;
    const v = JSON.parse(raw);
    // photos / videos / files are stored as small references; hand the app real blob: URLs (see mediaStore.js)
    return mayHaveRefs(raw) ? hydrate(v) : v;
  } catch {
    return fallback;
  }
};

const write = (key, val) => {
  try {
    localStorage.setItem(scopedKey(key), JSON.stringify(val, mediaReplacer));
  } catch (e) {
    // most often the browser's ~5 MB storage is full (big photos). don't fail silently: tell the app so it can say so
    console.error('storage write failed', e);
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('retrolist:storage-full', { detail: { key } }));
    return false;
  }
  // notify sync layer that local data changed
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('retrolist:data-changed'));
  }
  return true;
};

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// ── sync: deleted records log (tracks local deletes to propagate to cloud) ──
export const getDeletedLog = () => read('deleted_log', []);
export const clearDeletedLog = () => {
  try { localStorage.setItem(scopedKey('deleted_log'), JSON.stringify([])); } catch {}
};
export const saveDeletedLog = (log) => {
  try { localStorage.setItem(scopedKey('deleted_log'), JSON.stringify(log)); } catch {}
};
export const logDelete = (kind, localId) => {
  const log = getDeletedLog();
  log.push({ kind, local_id: localId, at: Date.now() });
  try { localStorage.setItem(scopedKey('deleted_log'), JSON.stringify(log)); } catch {}
};

// ── profile ──
export const getProfile = () =>
  read('profile', {
    name: 'you',
    bio: '',
    avatar: null,
    theme: 'system',
    accent: '#1a1a1a',
    font: 'nunito',
  });
export const saveProfile = (p) => write('profile', { ...getProfile(), ...p, updated_date: Date.now() });
// used by sync to write a cloud record back without bumping the timestamp
export const saveProfileRaw = (p) => write('profile', p);

// ── app settings ──
const SETTINGS_DEFAULTS = { periodTracking: false, defaultSound: 'classic', defaultVibration: 'default', defaultSnooze: 5, clockFormat: '24h', homeLayout: 'blocks' };
export const getSettings = () => ({ ...SETTINGS_DEFAULTS, ...read('settings', {}) });
export const saveSettings = (s) => write('settings', { ...getSettings(), ...s, updated_date: Date.now() });
export const saveSettingsRaw = (s) => write('settings', s);

// ── folders ──
export const getFolders = () => read('folders', []);
export const saveFolders = (f) => write('folders', f);
export const addFolder = (folder) => {
  const folders = getFolders();
  const f = { id: uid(), items: [], created_date: Date.now(), updated_date: Date.now(), ...folder };
  saveFolders([...folders, f]);
  return f;
};
export const updateFolder = (id, updates) => {
  const folders = getFolders().map((f) => (f.id === id ? { ...f, ...updates, updated_date: Date.now() } : f));
  saveFolders(folders);
};
// batch-update every folder's `order` in a single read+write — used for
// drag-to-reorder commits, where calling updateFolder() once per folder
// would mean one full localStorage read+write (and one parent refresh) per
// folder, every time. reorderFolders does the whole thing in one pass.
export const reorderFolders = (orderMap) => {
  const folders = getFolders().map((f) => (orderMap[f.id] != null ? { ...f, order: orderMap[f.id], updated_date: Date.now() } : f));
  saveFolders(folders);
};
export const deleteFolder = (id) => {
  logDelete('folder', id);
  saveFolders(getFolders().filter((f) => f.id !== id));
};
export const getFolder = (id) => getFolders().find((f) => f.id === id);

// a note (or a loose item block) is itself ONE item, so it never reports a count of what's "inside"
export const isLeafFolder = (f) => !!f && (f.isItemBlock || f.type === 'note');

// every item in a folder, however deep: its own items, plus everything in the folders nested inside it
// (any depth). a note nested inside counts as one item; a nested list/folder adds what it holds.
export const countItemsDeep = (folderId, all = getFolders()) => {
  const seen = new Set();
  const walk = (id) => {
    if (seen.has(id)) return 0; // safety: never loop on bad data
    seen.add(id);
    const f = all.find((x) => x.id === id);
    if (!f) return 0;
    let n = (f.items || []).length;
    all.forEach((c) => {
      if (c.parent_id !== id) return;
      n += isLeafFolder(c) ? 1 : walk(c.id);
    });
    return n;
  };
  return walk(folderId);
};

// ── items within folders ──
export const addItem = (folderId, item) => {
  const folders = getFolders();
  const folder = folders.find((f) => f.id === folderId);
  if (!folder) return null;
  const newItem = { id: uid(), done: false, created_date: Date.now(), ...item };
  folder.items = [...(folder.items || []), newItem];
  folder.updated_date = Date.now();
  saveFolders(folders);
  return newItem;
};
export const updateItem = (folderId, itemId, updates) => {
  const folders = getFolders();
  const folder = folders.find((f) => f.id === folderId);
  if (!folder) return;
  folder.items = (folder.items || []).map((i) => (i.id === itemId ? { ...i, ...updates, updated_date: Date.now() } : i));
  folder.updated_date = Date.now();
  saveFolders(folders);
};
export const deleteItem = (folderId, itemId) => {
  const folders = getFolders();
  const folder = folders.find((f) => f.id === folderId);
  if (!folder) return;
  folder.items = (folder.items || []).filter((i) => i.id !== itemId);
  folder.updated_date = Date.now();
  saveFolders(folders);
};

// move an item from one folder to another (used by the "move to folder" action)
// can this folder hold things? (notes and albums are leaf containers; an
// "item block" on the main page is an item, not a folder)
export const canHold = (f) => !!f && !f.isItemBlock && f.type !== 'note' && f.type !== 'album';

// an item moved out of its main-page block leaves that block empty — remove it
const dropIfEmptyBlock = (folders, from) => {
  if (from && from.isItemBlock && (from.items || []).length === 0) {
    logDelete('folder', from.id);
    return folders.filter((f) => f.id !== from.id);
  }
  return folders;
};

// returns true only if the item really ended up in the target folder
export const moveItem = (fromFolderId, itemId, toFolderId) => {
  let folders = getFolders();
  const from = folders.find((f) => f.id === fromFolderId);
  const to = folders.find((f) => f.id === toFolderId);
  if (!from || !to || from.id === to.id || !canHold(to)) return false;
  const item = (from.items || []).find((i) => i.id === itemId);
  if (!item) return false;
  from.items = (from.items || []).filter((i) => i.id !== itemId);
  to.items = [...(to.items || []), item];
  from.updated_date = Date.now();
  to.updated_date = Date.now();
  folders = dropIfEmptyBlock(folders, from);
  saveFolders(folders);
  return true;
};

// items may also stand alone on the main page, as their own block
const blockFor = (item) => ({
  id: uid(), name: item.text || 'item', type: (item.parentType || null) || 'list', size: 'portrait', isItemBlock: true,
  items: [item], created_date: Date.now(), updated_date: Date.now(),
});
export const moveItemToRoot = (fromFolderId, itemId, parentType) => {
  let folders = getFolders();
  const from = folders.find((f) => f.id === fromFolderId);
  if (!from || from.isItemBlock) return false; // already standing alone
  const item = (from.items || []).find((i) => i.id === itemId);
  if (!item) return false;
  from.items = (from.items || []).filter((i) => i.id !== itemId);
  from.updated_date = Date.now();
  const b = blockFor({ ...item, parentType });
  b.type = parentType || 'list';
  saveFolders([...folders, b]);
  return true;
};
export const copyItemToRoot = (fromFolderId, itemId, parentType) => {
  const folders = getFolders();
  const from = folders.find((f) => f.id === fromFolderId);
  const item = from && (from.items || []).find((i) => i.id === itemId);
  if (!item) return false;
  const b = blockFor({ ...item, id: uid() });
  b.type = parentType || 'list';
  saveFolders([...folders, b]);
  return true;
};

// copy an item into another folder (original stays)
export const copyItem = (fromFolderId, itemId, toFolderId) => {
  const folders = getFolders();
  const from = folders.find((f) => f.id === fromFolderId);
  const to = folders.find((f) => f.id === toFolderId);
  if (!from || !to || from.id === to.id || !canHold(to)) return false;
  const item = (from.items || []).find((i) => i.id === itemId);
  if (!item) return false;
  to.items = [...(to.items || []), { ...item, id: uid() }];
  to.updated_date = Date.now();
  saveFolders(folders);
  return true;
};

// ── nested folders: parent_id tree + move/copy folders ──
export const getRootFolders = () => getFolders().filter((f) => !f.parent_id);
export const getChildFolders = (parentId) => getFolders().filter((f) => f.parent_id === parentId);

// targetParentId = null moves the folder to the root (main page). cycle-safe.
// returns true only if the folder really moved. Folders go into folders (or the
// main page) — never into themselves, their own sub-folders, notes or albums.
export const moveFolder = (folderId, targetParentId) => {
  if (folderId === targetParentId) return false;
  const all = getFolders();
  const me = all.find((x) => x.id === folderId);
  if (!me) return false;
  if (targetParentId) {
    const target = all.find((x) => x.id === targetParentId);
    if (!canHold(target)) return false;
    let cur = targetParentId;
    while (cur) {
      const f = all.find((x) => x.id === cur);
      if (!f) break;
      if (f.id === folderId) return false; // would create a cycle
      cur = f.parent_id;
    }
  }
  if ((me.parent_id || null) === (targetParentId || null)) return false;
  updateFolder(folderId, { parent_id: targetParentId || null });
  return true;
};

// shallow copy: duplicates the folder + its items (not nested sub-folders)
export const copyFolder = (folderId, targetParentId) => {
  const folders = getFolders();
  const src = folders.find((f) => f.id === folderId);
  if (!src) return null;
  const copy = {
    ...src,
    id: uid(),
    name: (src.name || 'folder') + ' copy',
    parent_id: targetParentId || null,
    items: (src.items || []).map((i) => ({ ...i, id: uid() })),
    created_date: Date.now(),
    updated_date: Date.now(),
  };
  saveFolders([...folders, copy]);
  return copy;
};

// ── journal entries ──
export const getJournalDraft = () => read('journal_draft', null);
export const setJournalDraft = (draft) => write('journal_draft', draft);
export const clearJournalDraft = () => write('journal_draft', null);

export const getJournal = () => read('journal', []);
export const saveJournal = (j) => write('journal', j);
export const addJournalEntry = (entry) => {
  const j = getJournal();
  const e = { id: uid(), created_date: Date.now(), ...entry };
  saveJournal([e, ...j]);
  return e;
};
export const updateJournalEntry = (id, updates) =>
  saveJournal(getJournal().map((e) => (e.id === id ? { ...e, ...updates, updated_date: Date.now() } : e)));
export const deleteJournalEntry = (id) => {
  logDelete('journal', id);
  saveJournal(getJournal().filter((e) => e.id !== id));
};
export const getEntryByDate = (date) => getJournal().find((e) => e.date === date);

// ── events (calendar) ──
export const getEvents = () => read('events', []);
export const saveEvents = (e) => write('events', e);
export const addEvent = (event) => {
  const e = getEvents();
  const newEvent = { id: uid(), created_date: Date.now(), ...event };
  saveEvents([...e, newEvent]);
  return newEvent;
};
export const updateEvent = (id, updates) => {
  saveEvents(getEvents().map((e) => (e.id === id ? { ...e, ...updates, updated_date: Date.now() } : e)));
};
// the other days of the same repeating series: same seriesId, or (older events made before series ids
// existed) the same name + subheading + colour + times
export const getEventSeries = (ev) => {
  if (!ev) return [];
  const all = getEvents();
  if (ev.seriesId) return all.filter((e) => e.seriesId === ev.seriesId);
  const key = (e) => [e.name, e.subheading || '', e.color || '', e.time || '', e.endTime || ''].join('|');
  return all.filter((e) => !e.seriesId && key(e) === key(ev) && (!e.recurrence || e.recurrence === 'none'));
};
// save a hand-picked order for one day's events in a single read+write. `ids` is the day's events top to
// bottom; each gets a `dayOrder` index. (a non-birthday event belongs to exactly one date, so a plain
// per-event index is a per-day order.)
export const setEventOrder = (ids) => {
  const pos = new Map(ids.map((id, i) => [id, i]));
  saveEvents(getEvents().map((e) => (pos.has(e.id) ? { ...e, dayOrder: pos.get(e.id), updated_date: Date.now() } : e)));
};
// save a hand-picked order for one day's entries AND events together (they share one list on the journal page).
// `items` is the day's list top to bottom as [{ kind: 'entry' | 'event', id }]; each gets a `dayOrder` index.
// (entries and non-birthday events each belong to exactly one date, so a plain per-item index is a per-day order.)
export const setDayOrder = (items) => {
  const entryPos = new Map(), eventPos = new Map();
  items.forEach((it, i) => (it.kind === 'entry' ? entryPos : eventPos).set(it.id, i));
  const now = Date.now();
  if (entryPos.size) saveJournal(getJournal().map((e) => (entryPos.has(e.id) ? { ...e, dayOrder: entryPos.get(e.id), updated_date: now } : e)));
  if (eventPos.size) saveEvents(getEvents().map((e) => (eventPos.has(e.id) ? { ...e, dayOrder: eventPos.get(e.id), updated_date: now } : e)));
};
export const deleteEvent = (id) => {
  logDelete('event', id);
  saveEvents(getEvents().filter((e) => e.id !== id));
};

// ── period tracking ──
export const getPeriodData = () => read('period', []);
export const savePeriod = (p) => write('period', p);
export const addPeriodEntry = (entry) => {
  const p = getPeriodData();
  const e = { id: uid(), created_date: Date.now(), ...entry };
  savePeriod([...p, e]);
  return e;
};
export const deletePeriodEntry = (id) => {
  logDelete('period', id);
  savePeriod(getPeriodData().filter((p) => p.id !== id));
};

// ── alarms ──
export const getAlarms = () => read('alarms', []);
export const saveAlarms = (a) => {
  write('alarms', a);
  // tell the alarm watcher (reschedule immediately — it used to only notice
  // changes on its next once-a-minute poll, so an alarm created for "in 1
  // minute" could be missed) and the server sync (mirror to the push server)
  try { window.dispatchEvent(new Event('retrolist:alarms')); } catch { /* non-browser */ }
};
export const addAlarm = (alarm) => {
  const a = getAlarms();
  const al = { id: uid(), enabled: true, created_date: Date.now(), ...alarm };
  saveAlarms([al, ...a]);
  return al;
};
export const updateAlarm = (id, updates) => {
  saveAlarms(getAlarms().map((a) => (a.id === id ? { ...a, ...updates, updated_date: Date.now() } : a)));
};
export const deleteAlarm = (id) => {
  logDelete('alarm', id);
  saveAlarms(getAlarms().filter((a) => a.id !== id));
};

// ── map folders & places ──
export const getMapFolders = () => {
  const existing = read('map_folders', null);
  if (existing) return existing;
  // persist the default so the ID stays stable across calls (avoids sync duplicates)
  const defaultFolders = [{ id: uid(), name: 'saved places', places: [], created_date: Date.now() }];
  try { localStorage.setItem(scopedKey('map_folders'), JSON.stringify(defaultFolders)); } catch {}
  return defaultFolders;
};
export const saveMapFolders = (mf) => write('map_folders', mf);
export const addMapFolder = (folder) => {
  const mf = getMapFolders();
  const f = { id: uid(), places: [], created_date: Date.now(), ...folder };
  saveMapFolders([...mf, f]);
  return f;
};
export const updateMapFolder = (id, updates) => {
  saveMapFolders(getMapFolders().map((f) => (f.id === id ? { ...f, ...updates, updated_date: Date.now() } : f)));
};
export const deleteMapFolder = (id) => {
  logDelete('map_folder', id);
  saveMapFolders(getMapFolders().filter((f) => f.id !== id));
};
export const addPlace = (folderId, place) => {
  const mf = getMapFolders();
  const folder = mf.find((f) => f.id === folderId);
  if (!folder) return null;
  const p = { id: uid(), created_date: Date.now(), ...place };
  folder.places = [...(folder.places || []), p];
  folder.updated_date = Date.now();
  saveMapFolders(mf);
  return p;
};
export const deletePlace = (folderId, placeId) => {
  const mf = getMapFolders();
  const folder = mf.find((f) => f.id === folderId);
  if (folder) {
    folder.places = (folder.places || []).filter((p) => p.id !== placeId);
    folder.updated_date = Date.now();
    saveMapFolders(mf);
  }
};
export const updatePlace = (folderId, placeId, updates) => {
  const mf = getMapFolders();
  const folder = mf.find((f) => f.id === folderId);
  if (!folder) return;
  folder.places = (folder.places || []).map((p) => (p.id === placeId ? { ...p, ...updates, updated_date: Date.now() } : p));
  folder.updated_date = Date.now();
  saveMapFolders(mf);
};

// ── shared folders (simple link-based) ──
export const getSharedData = (shareId) => read('share_' + shareId, null);
export const createShare = (data) => {
  const shareId = uid();
  write('share_' + shareId, data);
  return shareId;
};

// ── account deletion ──
export const deleteAccount = () => {
  const acc = getAccount && getAccount();
  if (!acc) return;
  const pre = `${PREFIX}${acc.username}__`;
  const keys = Object.keys(localStorage).filter((k) => k.startsWith(pre));
  keys.forEach((k) => localStorage.removeItem(k));
};

// wipe all app data for the current account (folders, lists, journal, files…)
// but keep the account, profile and settings intact.
export const resetAllData = () => {
  const keys = ['folders', 'journal', 'events', 'period', 'alarms', 'map_folders', 'files', 'trash', 'files_trash', 'alarm_tracks', 'deleted_log'];
  keys.forEach((k) => { try { localStorage.removeItem(scopedKey(k)); } catch {} });
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('retrolist:data-changed'));
};

// move checked checklist items to the bottom (below unchecked ones), preserving
// the relative order of everything else.
export const reorderChecklist = (folderId) => {
  const folders = getFolders();
  const folder = folders.find((f) => f.id === folderId);
  if (!folder) return;
  folder.items = (folder.items || [])
    .map((it, i) => ({ it, i, d: it.kind === 'checklist' && it.done ? 1 : 0 }))
    .sort((a, b) => a.d - b.d || a.i - b.i)
    .map((x) => x.it);
  folder.updated_date = Date.now();
  saveFolders(folders);
};

// reorder items within a folder by index (used by drag-to-reorder in lists)
export const reorderItemsByIndex = (folderId, from, to) => {
  if (from === to || from < 0 || to < 0) return;
  const folders = getFolders();
  const folder = folders.find((f) => f.id === folderId);
  if (!folder) return;
  const items = folder.items || [];
  if (from >= items.length || to >= items.length) return;
  const [moved] = items.splice(from, 1);
  items.splice(to, 0, moved);
  folder.items = items;
  folder.updated_date = Date.now();
  saveFolders(folders);
};

// put a folder's items in the given id order (ids not listed keep their relative order at the end)
export const reorderItemsByIds = (folderId, ids) => {
  const folders = getFolders();
  const folder = folders.find((f) => f.id === folderId);
  if (!folder) return;
  const pos = new Map(ids.map((x, i) => [x, i]));
  const items = folder.items || [];
  folder.items = items.slice().sort((a, b) => (pos.has(a.id) ? pos.get(a.id) : 1e9) - (pos.has(b.id) ? pos.get(b.id) : 1e9));
  folder.updated_date = Date.now();
  saveFolders(folders);
};

// reorder child folders within a parent by moving the folder in the full array
// (getChildFolders filters by parent_id in array order, so this reorders them)
// put a parent's child folders in the given id order (they keep occupying the same slots in the full array)
export const reorderChildFoldersByIds = (parentId, ids) => {
  const all = getFolders();
  const slots = all.map((f, i) => (f.parent_id === parentId ? i : -1)).filter((i) => i >= 0);
  const byId = new Map(all.map((f) => [f.id, f]));
  const ordered = ids.map((x) => byId.get(x)).filter((f) => f && f.parent_id === parentId);
  if (ordered.length !== slots.length) return;
  slots.forEach((slot, k) => { all[slot] = ordered[k]; });
  saveFolders(all);
};

export const reorderChildFoldersByIndex = (parentId, from, to) => {
  if (from === to || from < 0 || to < 0) return;
  const all = getFolders();
  const childIds = all.filter((f) => f.parent_id === parentId).map((f) => f.id);
  if (from >= childIds.length || to >= childIds.length) return;
  const fromId = childIds[from];
  const toId = childIds[to];
  const fromIdx = all.findIndex((f) => f.id === fromId);
  const toIdx = all.findIndex((f) => f.id === toId);
  if (fromIdx < 0 || toIdx < 0) return;
  const [moved] = all.splice(fromIdx, 1);
  all.splice(toIdx, 0, moved);
  saveFolders(all);
};

// ── color palette ──
// ── palette thinning ──
// the full preset list has many near-identical shades. thinPalette keeps at most `perHue` clearly different
// shades (spread from dark to light, never closer than a visible step) of each colour family, plus up to 3 greys.
function hexToHslLite(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (d === 0) return { h: 0, s: 0, l, grey: true };
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  return { h, s: d / (1 - Math.abs(2 * l - 1)), l, grey: d < 16 / 255 };
}
const HUE_EDGES = [15, 45, 70, 100, 165, 190, 215, 255, 290, 345]; // red | orange | yellow | lime | green | teal | sky | blue | violet | pink | red
const hueFamily = (h) => { const i = HUE_EDGES.findIndex((e) => h < e); return i === -1 ? 0 : i === 0 ? 0 : i; };
function pickSpread(list, targets, minGap) {
  const picked = [];
  targets.forEach((t) => {
    const c = list
      .filter((x) => !picked.includes(x) && picked.every((p) => Math.abs(p.l - x.l) >= minGap))
      .sort((x, y) => Math.abs(x.l - t) - Math.abs(y.l - t))[0];
    if (c) picked.push(c);
  });
  return picked;
}
const SPREAD = { 1: [0.5], 2: [0.4, 0.72], 3: [0.32, 0.55, 0.8] };
export function thinPalette(list, perHue = 3) {
  const uniq = [...new Set(list.map((c) => c.toLowerCase()))].map((hex) => ({ hex, ...hexToHslLite(hex) }));
  const out = [];
  out.push(...pickSpread(uniq.filter((x) => x.grey), [0, 0.45, 1], 0.15).sort((a, b) => a.l - b.l));
  const fam = new Map();
  uniq.filter((x) => !x.grey).forEach((x) => { const k = hueFamily(x.h); fam.set(k, [...(fam.get(k) || []), x]); });
  [...fam.keys()].sort((a, b) => a - b).forEach((k) => {
    out.push(...pickSpread(fam.get(k), SPREAD[perHue] || SPREAD[3], 0.1).sort((a, b) => a.l - b.l));
  });
  return out.map((x) => x.hex);
}
// curated presets: one clearly different family per row of three (dark / mid / light), no overlapping families
// (the old generated list put amber and yellow in separate buckets, so two near-identical yellows showed up)
export const COLORS = [
  '#000000', '#737373', '#ffffff',
  '#7f1d1d', '#dc2626', '#fca5a5', // red
  '#9a3412', '#f97316', '#fed7aa', // orange
  '#a16207', '#eab308', '#fef08a', // yellow
  '#5c3a21', '#8b5a2b', '#d2b48c', // brown
  '#365314', '#65a30d', '#d9f99d', // lime
  '#166534', '#22c55e', '#bbf7d0', // green
  '#115e59', '#14b8a6', '#99f6e4', // teal
  '#0e7490', '#0ea5e9', '#bae6fd', // sky
  '#1e3a8a', '#2563eb', '#93c5fd', // blue
  '#581c87', '#9333ea', '#d8b4fe', // purple
  '#9d174d', '#ec4899', '#fbcfe8', // pink
];

// font colours: lots of different hues, only two purples. dark + light shades of each so something readable
// exists in every mode (Settings drops whatever isn't readable on the current background)
export const FONT_COLORS = [
  '#000000', '#404040', '#a3a3a3', '#ffffff',
  '#7f1d1d', '#b91c1c', '#f87171', '#fecaca', // red
  '#9a3412', '#ea580c', '#fb923c', '#fed7aa', // orange
  '#854d0e', '#a16207', '#eab308', '#fde047', // yellow
  '#3b2314', '#6b4423', '#a0714f', '#d2b48c', // brown
  '#9d174d', '#db2777', '#f472b6', '#fbcfe8', // pink
  '#14532d', '#15803d', '#4ade80', '#bbf7d0', // green
  '#115e59', '#0d9488', '#5eead4', // teal
  '#1e3a8a', '#1d4ed8', '#60a5fa', '#bfdbfe', // blue
  '#6b21a8', '#c084fc', // purple (just two)
];

// ── list type definitions ──
export const LIST_TYPES = {
  todo: { label: 'todo list', icon: 'check-square', hasCheckbox: true, crossOut: true, hasUrl: true },
  list: { label: 'list', icon: 'list', hasCheckbox: false, hasUrl: true },
  aspiration: { label: 'aspiration list', icon: 'star', hasCheckbox: false },
  place: { label: 'place list', icon: 'map-pin', hasCheckbox: false },
  reminder: { label: 'reminder', icon: 'bell', hasCheckbox: true, crossOut: false, hasNotification: true, hasUrl: true },
  note: { label: 'note', icon: 'file-text', hasCheckbox: false, hasBody: true, hasUrl: true },
  hobby: { label: 'hobby', icon: 'palette', hasCheckbox: false },
  habit: { label: 'habit', icon: 'repeat', hasCheckbox: true, crossOut: false },
  event: { label: 'event', icon: 'calendar', isEvent: true },
  book: { label: 'book list', icon: 'book', hasCheckbox: true, crossOut: true },
  movie: { label: 'movie list', icon: 'film', hasCheckbox: true, crossOut: true },
  album: { label: 'album', icon: 'images', isAlbum: true },
  education: { label: 'education list', icon: 'graduation-cap', hasCheckbox: false },
  cooking: { label: 'cooking list', icon: 'chef-hat', hasCheckbox: false },
  project: { label: 'project list', icon: 'folder-kanban', hasCheckbox: false },
  folder: { label: 'folder', icon: 'folder', isFolder: true },
};

// ── home block sizes (pinterest-style varying aspect ratios) ──
export const BLOCK_SIZES = [
  { id: 'square', label: 'square', ratio: '1 / 1' },
  { id: 'portrait', label: 'portrait', ratio: '3 / 4' },
  { id: 'tall', label: 'tall', ratio: '9 / 16' },
  { id: 'long', label: 'long', ratio: '3 / 8' },
  { id: 'wide', label: 'wide', ratio: '3 / 2' },
  { id: 'banner', label: 'banner', ratio: '20 / 9' },
];

// ── custom alarm tracks (offline, stored as data URLs) ──
export const getCustomTracks = () => read('alarm_tracks', []);
export const saveCustomTracks = (t) => write('alarm_tracks', t);
export const addCustomTrack = (track) => {
  const t = getCustomTracks();
  const nt = { id: uid(), created_date: Date.now(), ...track };
  saveCustomTracks([...t, nt]);
  return nt;
};
export const deleteCustomTrack = (id) => {
  saveCustomTracks(getCustomTracks().filter((t) => t.id !== id));
};

// ── My Files: scan all media / urls stored in-app (offline) ──
export const getAllPhotos = () => {
  const photos = [];
  getFolders().forEach((f) => {
    if (f.cover) photos.push({ url: f.cover, source: f.name || 'folder cover' });
    (f.items || []).forEach((it) => {
      if (it.photo) photos.push({ url: it.photo, source: f.name || 'item' });
      (it.media || []).forEach((m) => { if (m.type === 'photo' && m.url) photos.push({ url: m.url, source: f.name || 'item' }); });
    });
  });
  const p = getProfile();
  if (p.avatar) photos.push({ url: p.avatar, source: 'avatar' });
  // restored photos live flatly in `files` (type: 'photo') rather than being
  // re-attached to any folder — they show up here as real photos instead of
  // in the generic files list (see getAllFiles/MyFiles filtering below).
  getAllFiles().forEach((f) => { if (f.type === 'photo' && f.url) photos.push({ url: f.url, source: f.source || 'restored', fileId: f.id }); });
  return photos;
};

export const getAllUrls = () => {
  const urls = [];
  getFolders().forEach((f) => {
    (f.items || []).forEach((it) => {
      if (it.url) urls.push({ url: it.url, source: f.name || 'item' });
      (it.media || []).forEach((m) => { if (m.type === 'url' && m.url) urls.push({ url: m.url, source: f.name || 'item' }); });
    });
    if (f.url) urls.push({ url: f.url, source: f.name || 'note' });
  });
  return urls;
};

export const getAllFiles = () => read('files', []);
export const saveFiles = (fl) => write('files', fl);
export const addFile = (file) => {
  const fl = getAllFiles();
  const nf = { id: uid(), created_date: Date.now(), ...file };
  saveFiles([...fl, nf]);
  return nf;
};
export const deleteFile = (id) => {
  saveFiles(getAllFiles().filter((f) => f.id !== id));
};

// remove a photo (by data url) from wherever it lives — folder covers, item
// photos / media, and the profile avatar. used by the My Files viewer delete.
export const deletePhotoByUrl = (url) => {
  if (!url) return;
  const folders = getFolders();
  folders.forEach((f) => {
    if (f.cover === url) f.cover = null;
    (f.items || []).forEach((it) => {
      if (it.photo === url) it.photo = null;
      if (Array.isArray(it.media)) it.media = it.media.filter((m) => m.url !== url);
    });
  });
  saveFolders(folders);
  const p = getProfile();
  if (p.avatar === url) saveProfile({ avatar: null });
  // also strip any flat restored-photo entry with this url (see getAllPhotos)
  const files = getAllFiles();
  const stripped = files.filter((f) => !(f.type === 'photo' && f.url === url));
  if (stripped.length !== files.length) saveFiles(stripped);
};

// ── album trash (recently deleted media, auto-purged after 15 days) ──
const TRASH_TTL = 15 * 24 * 60 * 60 * 1000;
export const getTrash = () => read('trash', []);
export const saveTrash = (t) => write('trash', t);
export const addToTrash = (folderId, items) => {
  const t = getTrash();
  const tagged = items.map((it) => ({ ...it, folderId, deletedAt: Date.now() }));
  saveTrash([...t, ...tagged]);
};
// returns the cleaned media item so the caller can append it back to the album
export const restoreFromTrash = (trashId) => {
  const t = getTrash();
  const item = t.find((x) => x.id === trashId);
  if (!item) return null;
  saveTrash(t.filter((x) => x.id !== trashId));
  const { folderId, deletedAt, ...clean } = item;
  return clean;
};
export const purgeTrashItem = (trashId) => saveTrash(getTrash().filter((x) => x.id !== trashId));
export const emptyTrashForFolder = (folderId) => saveTrash(getTrash().filter((t) => t.folderId !== folderId));
export const autoPurgeTrash = () => {
  const cutoff = Date.now() - TRASH_TTL;
  const all = getTrash();
  const remaining = all.filter((x) => (x.deletedAt || 0) > cutoff);
  if (remaining.length !== all.length) saveTrash(remaining);
};
try { autoPurgeTrash(); } catch {}

// ── folder trash (recently deleted main-page folders / items; auto-purged after 15 days) ──
// Deleting a folder (or a loose item block) no longer destroys it: a full copy of it — plus
// everything inside it (sub-folders, their items, media, colours, sizes, reminders) — is kept here,
// and restoring puts it all back exactly as it was.
export const getFolderTrash = () => read('folder_trash', []);
export const saveFolderTrash = (t) => write('folder_trash', t);
const subtreeIds = (all, rootIds) => {
  const set = new Set(rootIds);
  let grew = true;
  while (grew) {
    grew = false;
    all.forEach((f) => { if (f.parent_id && set.has(f.parent_id) && !set.has(f.id)) { set.add(f.id); grew = true; } });
  }
  return set;
};
// moves the given folders (and everything inside them) to recently deleted.
// returns the bin entries created, so a caller can undo straight away.
export const trashFolders = (ids) => {
  const all = getFolders();
  const wanted = new Set(ids);
  // a selected folder that sits inside another selected folder travels with that one
  const tops = all.filter((f) => wanted.has(f.id) && !(f.parent_id && subtreeIds(all, ids.filter((i) => i !== f.id)).has(f.id)));
  const gone = new Set();
  const entries = tops.map((top) => {
    const group = subtreeIds(all, [top.id]);
    group.forEach((id) => gone.add(id));
    return {
      id: uid(), deletedAt: Date.now(), name: top.name || '', color: top.color || '',
      isItemBlock: !!top.isItemBlock, parent_id: top.parent_id || null, topId: top.id,
      folders: all.filter((f) => group.has(f.id)),
    };
  });
  if (!entries.length) return [];
  gone.forEach((id) => logDelete('folder', id)); // so cloud sync removes them too
  saveFolders(all.filter((f) => !gone.has(f.id)));
  saveFolderTrash([...getFolderTrash(), ...entries]);
  return entries;
};
// puts a bin entry back, in full. returns true if it was restored.
export const restoreFolderTrash = (trashId) => {
  const bin = getFolderTrash();
  const entry = bin.find((x) => x.id === trashId);
  if (!entry) return false;
  const existing = getFolders();
  const have = new Set(existing.map((f) => f.id));
  const parentOk = !entry.parent_id || have.has(entry.parent_id);
  const now = Date.now();
  const restored = (entry.folders || [])
    .filter((f) => !have.has(f.id))
    .map((f) => {
      const copy = { ...f, updated_date: now }; // newer than the delete, so sync brings it back too
      if (f.id === entry.topId && !parentOk) delete copy.parent_id; // its old parent is gone: back to the main page
      return copy;
    });
  const ids = new Set((entry.folders || []).map((f) => f.id));
  saveDeletedLog(getDeletedLog().filter((d) => !ids.has(d.local_id))); // cancel not-yet-synced deletes
  saveFolders([...existing, ...restored]);
  saveFolderTrash(bin.filter((x) => x.id !== trashId));
  return true;
};
export const purgeFolderTrash = (trashId) => saveFolderTrash(getFolderTrash().filter((x) => x.id !== trashId));
export const emptyFolderTrash = () => saveFolderTrash([]);
export const autoPurgeFolderTrash = () => {
  const cutoff = Date.now() - TRASH_TTL;
  const all = getFolderTrash();
  const remaining = all.filter((x) => (x.deletedAt || 0) > cutoff);
  if (remaining.length !== all.length) saveFolderTrash(remaining);
};
try { autoPurgeFolderTrash(); } catch {}

// ── my-files trash (photos/files; auto-purged after 15 days) ──
export const getFileTrash = () => read('files_trash', []);
export const saveFileTrash = (t) => write('files_trash', t);
export const trashPhotoByUrl = (url, source) => {
  if (!url) return;
  const t = getFileTrash();
  t.push({ id: uid(), url, type: 'photo', source: source || '', deletedAt: Date.now() });
  saveFileTrash(t);
  deletePhotoByUrl(url);
};
export const trashFileById = (id) => {
  const f = getAllFiles().find((x) => x.id === id);
  if (!f) return;
  const t = getFileTrash();
  t.push({ id: uid(), url: f.url, name: f.name, type: 'file', deletedAt: Date.now() });
  saveFileTrash(t);
  deleteFile(id);
};
export const restoreFileTrash = (trashId) => {
  const t = getFileTrash();
  const item = t.find((x) => x.id === trashId);
  if (!item) return null;
  saveFileTrash(t.filter((x) => x.id !== trashId));
  return item;
};
export const purgeFileTrash = (trashId) => saveFileTrash(getFileTrash().filter((x) => x.id !== trashId));
export const emptyFileTrash = () => saveFileTrash([]);
export const autoPurgeFileTrash = () => {
  const cutoff = Date.now() - TRASH_TTL;
  const all = getFileTrash();
  const remaining = all.filter((x) => (x.deletedAt || 0) > cutoff);
  if (remaining.length !== all.length) saveFileTrash(remaining);
};
try { autoPurgeFileTrash(); } catch {}