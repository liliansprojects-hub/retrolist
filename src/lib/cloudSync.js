// cloud sync layer: no Base44 user session / OAuth. all cloud access goes through ONE Netlify function
// (netlify/functions/account.js, logic in netlify/lib/accountCore.js) keyed by the local username + password hash,
// so it deploys together with the site. only background data API calls — no login redirect handshake.

import {
  getFolders, saveFolders, getJournal, saveJournal, getEvents, saveEvents,
  getMapFolders, saveMapFolders, getPeriodData, savePeriod, getProfile, saveProfileRaw,
  getAlarms, saveAlarms, getDeletedLog, saveDeletedLog, runAsUser,
} from './store';
import { getAccount, saveAccount, getAccountByUsername, renameAccountLocal } from './localAuth';
import { callApi, API_URL } from './serverApi';
import { cloudCopy, isMediaUrl } from './mediaStore';

let syncing = false;

// ── backend function wrappers (axios throws on non-2xx → normalise to {error}) ──

const short = (x) => { try { return JSON.stringify(x).slice(0, 160); } catch (e) { return String(x).slice(0, 160); } };
const unexpectedReply = (name, d) => ({ error: 'the account server sent an unexpected reply (' + name + '): ' + short(d), unreachable: true });

// -> { exists: true|false, salt } or { error, unreachable? }. only a clear true/false from the server counts.
export async function accountLookupRemote(username) {
  const d = await callApi('lookup', { username: username.trim().toLowerCase() });
  if (typeof d.exists === 'boolean' || d.error) return d;
  return unexpectedReply('lookup', d);
}

// one request -> { status: 'ok', records, pushed, next, more } or { error }. anything else is an error.
export async function syncExchange(username, authHash, records, extra) {
  const d = await callApi('sync', { username: username.trim().toLowerCase(), authHash, records, ...(extra || {}) });
  if (d.status === 'ok' || d.error) return d;
  return unexpectedReply('sync', d);
}

// pull everything after `cursor`, page by page -> { status: 'ok', records, next } or { error }
export async function pullAll(username, authHash, cursor) {
  let cur = cursor || '';
  const records = [];
  for (let i = 0; i < 200; i++) {
    const d = await syncExchange(username, authHash, [], { cursor: cur });
    if (d.error) return d;
    (d.records || []).forEach(function (r) { records.push(r); });
    if (d.next) cur = d.next;
    if (!d.more) return { status: 'ok', records, next: cur };
  }
  return { error: 'too much data to pull in one go — try again' };
}

export async function renameAccountRemote(username, authHash, newUsername) {
  return callApi('rename', { username: username.trim().toLowerCase(), authHash, newUsername });
}

// password recovery from any device (server-side code, see netlify/functions/account.js). `unreachable` marks
// "the server can't be called" so the page can fall back to the same-device flow.
export async function forgotPasswordRemote(username, email) {
  return callApi('forgot', { username: username.trim().toLowerCase(), email: email.trim().toLowerCase() });
}

export async function resetPasswordRemote(username, code, newSalt, newHash) {
  return callApi('reset', { username: username.trim().toLowerCase(), code, newSalt, newHash });
}

export async function changePasswordRemote(username, authHash, newSalt, newHash) {
  return callApi('changePassword', { username: username.trim().toLowerCase(), authHash, newSalt, newHash });
}

export async function deleteAccountRemote(username, authHash) {
  return callApi('deleteAccount', { username: username.trim().toLowerCase(), authHash });
}

// NOTE: the email confirm/verify/forgot-password/reset flows used to live
// here as Base44 function-invoke wrappers (forgotPasswordRemote,
// confirmEmailRemote, verifyEmailRemote, resetPasswordRemote). they've been
// replaced by src/lib/emailAuth.js, which runs entirely client-side (no
// backend function deployment required) — see that file for why. Update
// any new callers to use requestCode()/verifyCode() from '@/lib/emailAuth'
// instead of re-adding these.

// ── collect all local records (incl. the account record) for a push ──

// photos / videos / files are kept on this device at full quality (mediaStore.js). what goes to the cloud is a resized
// copy of each photo (the server takes ~6 MB per request); a file too big for that stays on this device only.
function hasMedia(v) {
  if (typeof v === 'string') return isMediaUrl(v);
  if (Array.isArray(v)) return v.some(hasMedia);
  if (v && typeof v === 'object') return Object.keys(v).some(function (k) { return hasMedia(v[k]); });
  return false;
}
async function cloudify(v) {
  if (typeof v === 'string') {
    if (!isMediaUrl(v)) return v;
    const c = await cloudCopy(v);
    return c == null ? '' : c;
  }
  if (Array.isArray(v)) { const out = []; for (const x of v) out.push(await cloudify(x)); return out; }
  if (v && typeof v === 'object') {
    const o = {};
    let skipped = false;
    for (const k of Object.keys(v)) {
      o[k] = await cloudify(v[k]);
      if (o[k] === '' && typeof v[k] === 'string' && v[k] !== '') skipped = true;
    }
    if (skipped) o.cloudSkipped = true;
    return o;
  }
  return v;
}
export async function collectLocalRecords() {
  const records = collectLocalRecordsRaw();
  for (const r of records) {
    if (r.payload && hasMedia(r.payload)) r.payload = await cloudify(r.payload);
  }
  return records;
}

// the other direction: a record that comes back from the cloud (this device's own upload echoed back, or an edit from
// another device) carries only the resized copy of a photo. where this device already holds the original of that same
// photo, keep the original — the cloud must never replace it with the smaller one.
function keepLocalMedia(incoming, local) {
  if (!incoming || !local || typeof incoming !== 'object' || typeof local !== 'object') return incoming;
  if (Array.isArray(incoming) && Array.isArray(local)) {
    incoming.forEach(function (x, i) {
      const m = x && typeof x === 'object' && x.id != null ? local.find(function (y) { return y && y.id === x.id; }) : local[i];
      if (m) incoming[i] = keepLocalMedia(x, m);
    });
    return incoming;
  }
  Object.keys(incoming).forEach(function (k) {
    const a = incoming[k], b = local[k];
    if (typeof a === 'string') {
      if (typeof b === 'string' && isMediaUrl(b) && !isMediaUrl(a) && (a === '' || a.indexOf('data:') === 0)) { incoming[k] = b; if (k === 'url') delete incoming.cloudSkipped; }
    } else if (a && b && typeof a === 'object' && typeof b === 'object') {
      incoming[k] = keepLocalMedia(a, b);
    }
  });
  return incoming;
}

function collectLocalRecordsRaw() {
  const records = [];

  getFolders().forEach(function (f) {
    records.push({ local_id: f.id, kind: 'folder', payload: f, local_updated_at: f.updated_date || f.created_date || 0 });
  });
  getJournal().forEach(function (e) {
    records.push({ local_id: e.id, kind: 'journal', payload: e, local_updated_at: e.updated_date || e.created_date || 0 });
  });
  getEvents().forEach(function (e) {
    records.push({ local_id: e.id, kind: 'event', payload: e, local_updated_at: e.updated_date || e.created_date || 0 });
  });
  getMapFolders().forEach(function (f) {
    records.push({ local_id: f.id, kind: 'map_folder', payload: f, local_updated_at: f.updated_date || f.created_date || 0 });
  });
  getPeriodData().forEach(function (p) {
    records.push({ local_id: p.id, kind: 'period', payload: p, local_updated_at: p.created_date || 0 });
  });
  getAlarms().forEach(function (a) {
    records.push({ local_id: a.id, kind: 'alarm', payload: a, local_updated_at: a.updated_date || a.created_date || 0 });
  });
  const profile = getProfile();
  records.push({ local_id: '__profile__', kind: 'profile', payload: profile, local_updated_at: profile.updated_date || 0 });

  const account = getAccount();
  if (account) {
    records.push({
      local_id: '__account__:' + account.username,
      kind: 'account',
      payload: { username: account.username, salt: account.salt, hash: account.hash, email: account.email || '', email_confirmed: !!account.email_confirmed, username_changed_at: account.username_changed_at || 0 },
      local_updated_at: account.updated_date || Date.now(),
    });
  }
  return records;
}

// ── write a cloud record back to the matching local collection ──

function applyRecordToLocal(kind, payload, isDeleted) {
  switch (kind) {
    case 'folder': {
      let folders = getFolders();
      if (isDeleted) {
        folders = folders.filter(function (f) { return f.id !== payload.id; });
      } else {
        const idx = folders.findIndex(function (f) { return f.id === payload.id; });
        if (idx >= 0) folders[idx] = keepLocalMedia(payload, folders[idx]);
        else folders = folders.concat([payload]);
      }
      saveFolders(folders);
      break;
    }
    case 'journal': {
      let journal = getJournal();
      if (isDeleted) {
        journal = journal.filter(function (e) { return e.id !== payload.id; });
      } else {
        const idx = journal.findIndex(function (e) { return e.id === payload.id; });
        if (idx >= 0) journal[idx] = keepLocalMedia(payload, journal[idx]);
        else journal = [payload].concat(journal);
      }
      saveJournal(journal);
      break;
    }
    case 'event': {
      let events = getEvents();
      if (isDeleted) {
        events = events.filter(function (e) { return e.id !== payload.id; });
      } else {
        const idx = events.findIndex(function (e) { return e.id === payload.id; });
        if (idx >= 0) events[idx] = keepLocalMedia(payload, events[idx]);
        else events = events.concat([payload]);
      }
      saveEvents(events);
      break;
    }
    case 'map_folder': {
      let mf = getMapFolders();
      if (isDeleted) {
        mf = mf.filter(function (f) { return f.id !== payload.id; });
      } else {
        const idx = mf.findIndex(function (f) { return f.id === payload.id; });
        if (idx >= 0) mf[idx] = keepLocalMedia(payload, mf[idx]);
        else mf = mf.concat([payload]);
      }
      saveMapFolders(mf);
      break;
    }
    case 'period': {
      let period = getPeriodData();
      if (isDeleted) {
        period = period.filter(function (p) { return p.id !== payload.id; });
      } else {
        const idx = period.findIndex(function (p) { return p.id === payload.id; });
        if (idx >= 0) period[idx] = payload;
        else period = period.concat([payload]);
      }
      savePeriod(period);
      break;
    }
    case 'alarm': {
      let alarms = getAlarms();
      if (isDeleted) {
        alarms = alarms.filter(function (a) { return a.id !== payload.id; });
      } else {
        const idx = alarms.findIndex(function (a) { return a.id === payload.id; });
        if (idx >= 0) alarms[idx] = payload;
        else alarms = alarms.concat([payload]);
      }
      saveAlarms(alarms);
      break;
    }
    case 'profile': {
      if (!isDeleted) saveProfileRaw(payload);
      break;
    }
    case 'account': {
      if (!isDeleted && payload && payload.username) {
        // keep this device's own fields (the readable password copy, the pending flag) — the cloud copy never has them
        const existing = getAccountByUsername(payload.username) || {};
        saveAccount({ ...existing, username: payload.username, salt: payload.salt, hash: payload.hash, email: payload.email || '', email_confirmed: !!payload.email_confirmed, username_changed_at: payload.username_changed_at || existing.username_changed_at || 0, updated_date: payload.updated_date || Date.now() });
      }
      break;
    }
  }
}

// when this device last changed a record (null = it doesn't have it)
function localStamp(kind, id) {
  const stamp = (list) => { const x = list.find(function (e) { return e && e.id === id; }); return x ? (x.updated_date || x.created_date || 0) : null; };
  switch (kind) {
    case 'folder': return stamp(getFolders());
    case 'journal': return stamp(getJournal());
    case 'event': return stamp(getEvents());
    case 'map_folder': return stamp(getMapFolders());
    case 'alarm': return stamp(getAlarms());
    case 'period': return stamp(getPeriodData());
    case 'profile': return getProfile().updated_date || 0;
    default: return null;
  }
}

// `username`: the account the records belong to. pass it whenever it may not be the signed-in account yet
// (sign-in on a new device), so the data is written to that account's own storage.
export function applySyncedRecords(records, username) {
  if (!Array.isArray(records)) return;
  if (username) { runAsUser(username, function () { applySyncedRecords(records); }); return; }
  let changed = false;
  for (const r of records) {
    if (!r || !r.kind) continue;
    if (r.kind === 'account') {
      applyRecordToLocal('account', r.payload, r.is_deleted);
      continue;
    }
    // a copy that is older than what this device already has must not overwrite it (a pull can echo back a
    // slightly older version of something edited while the sync was running); the newer local one is pushed next
    const id = r.kind === 'profile' ? null : (r.payload && r.payload.id);
    const ls = r.kind === 'profile' ? localStamp('profile') : (id ? localStamp(r.kind, id) : null);
    if (ls != null && ls > (r.local_updated_at || 0)) continue;
    applyRecordToLocal(r.kind, r.payload, r.is_deleted);
    changed = true;
  }
  if (changed && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('retrolist:synced'));
  }
}

// this device is still signed in under a username that was changed from another device: follow the account to
// its new name (data keys, session) instead of treating it as signed out. the next sync then runs normally.
function handleRenamed(account, data) {
  try { renameAccountLocal(account.username, data.renamedTo, data.changedAt); } catch (e) { /* ignore */ }
  return { status: 'error', error: 'account renamed' };
}

// split records into requests of roughly <= 600 KB (a single bigger record gets a request of its own)
const MAX_CHUNK_BYTES = 600000;
function chunkRecords(list) {
  const chunks = [];
  let cur = [];
  let size = 0;
  list.forEach(function (r) {
    const n = JSON.stringify(r).length;
    if (cur.length && size + n > MAX_CHUNK_BYTES) { chunks.push(cur); cur = []; size = 0; }
    cur.push(r);
    size += n;
  });
  if (cur.length) chunks.push(cur);
  return chunks;
}

// ── main sync entry point ──

// where this device got to in the cloud's change list (per account; moves with it on a rename)
// (also used right after signing in on a new device, which has just pulled everything)
export const rememberCursor = (u, c) => { try { if (c) localStorage.setItem('retrolist_' + u + '__sync_cursor', c); } catch (e) { /* ignore */ } };
const cursorKey = (u) => 'retrolist_' + u + '__sync_cursor';
const getCursor = (u) => { try { return localStorage.getItem(cursorKey(u)) || ''; } catch (e) { return ''; } };
const setCursor = (u, c) => { try { if (c) localStorage.setItem(cursorKey(u), c); } catch (e) { /* ignore */ } };

function localDataIsEmpty() {
  try {
    return !getFolders().length && !getJournal().length && !getEvents().length && !getAlarms().length &&
      !getPeriodData().length && getMapFolders().every(function (f) { return !(f.places || []).length; });
  } catch (e) { return false; }
}

export async function syncNow() {
  if (syncing) return { status: 'already_running' };
  if (typeof navigator !== 'undefined' && !navigator.onLine) return { status: 'offline' };

  const account = getAccount();
  if (!account) return { status: 'unauthenticated' };

  syncing = true;
  try {
    const records = await collectLocalRecords();
    const deletedLog = getDeletedLog();
    const deletedEntries = deletedLog.map(function (d) {
      return { local_id: d.local_id, kind: d.kind, payload: { id: d.local_id }, local_updated_at: d.at || Date.now(), is_deleted: true };
    });
    const push = records.concat(deletedEntries);

    // push in small requests: the account record first (it creates / checks the cloud account and is tiny), then
    // the data in chunks, so one oversized request can never stop the account from reaching the cloud
    const acctRec = push.find(function (r) { return r.kind === 'account'; });
    const others = push.filter(function (r) { return r.kind !== 'account'; });
    const chunks = [];
    if (acctRec) chunks.push([acctRec]);
    chunkRecords(others).forEach(function (c) { chunks.push(c); });

    let pushedTotal = 0;
    for (const chunk of chunks) {
      const d = await syncExchange(account.username, account.hash, chunk, { push_only: true });
      const bad = failureStatus(account, d);
      if (bad) return bad;
      pushedTotal += d.pushed || 0;
    }

    // then pull everything this device hasn't seen yet, page by page. a device with no data at all starts from the
    // beginning: its saved position can't be trusted (an earlier sign-in could have stored it without the data
    // landing), and pulling everything for an empty account is cheap
    let cursor = localDataIsEmpty() ? '' : getCursor(account.username);
    const pulled = [];
    for (let i = 0; i < 200; i++) {
      const d = await syncExchange(account.username, account.hash, [], { cursor });
      const bad = failureStatus(account, d);
      if (bad) return bad;
      (d.records || []).forEach(function (r) { pulled.push(r); });
      if (d.next) cursor = d.next;
      if (!d.more) break;
    }
    applySyncedRecords(pulled);
    setCursor(account.username, cursor);
    saveDeletedLog([]); // deletions have been propagated to the cloud
    return { status: 'ok', pushed: pushedTotal, pulled: pulled.length };
  } catch (e) {
    return { status: 'error', error: (e && e.message) || 'sync failed' };
  } finally {
    syncing = false;
  }
}

// null when the reply is a good one, otherwise the syncNow result to return
function failureStatus(account, d) {
  if (!d) return { status: 'error', error: 'no response' };
  if (d.error === 'renamed' && d.renamedTo) return handleRenamed(account, d);
  if (d.error === 'unauthorized' || d.error === 'account not found') return { status: 'unauthorized', error: d.error };
  if (d.error) return { status: 'error', error: d.error };
  if (d.status !== 'ok') return { status: 'error', error: 'the account server sent an unexpected reply: ' + short(d) };
  return null;
}

// "check cloud connection" in settings: uploads now, then asks the server whether this account exists, and says
// exactly what came back so a failure is visible instead of silent.
export async function diagnoseCloud() {
  const acc = getAccount();
  const out = { online: typeof navigator === 'undefined' ? true : navigator.onLine, signedIn: !!acc, url: API_URL };
  if (!out.online) return out;
  if (acc) {
    out.sync = await syncNow();
    if (out.sync && out.sync.status === 'already_running') { await new Promise(function (r) { setTimeout(r, 2500); }); out.sync = await syncNow(); }
  }
  out.lookup = await accountLookupRemote(acc ? acc.username : 'retrolist-connection-check');
  return out;
}
