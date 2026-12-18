// cloud sync layer that does NOT use Base44's user session / OAuth.
// all cloud access goes through public backend functions (service role) keyed
// by the local username + password hash. works from any hosting domain because
// there is no login redirect handshake — only background data API calls.

import {
  getFolders, saveFolders, getJournal, saveJournal, getEvents, saveEvents,
  getMapFolders, saveMapFolders, getPeriodData, savePeriod, getProfile, saveProfileRaw,
  getAlarms, saveAlarms, getDeletedLog, saveDeletedLog,
} from './store';
import { getAccount, saveAccount, getAccountByUsername, renameAccountLocal } from './localAuth';
import { db } from './base44Client';

let syncing = false;

// ── backend function wrappers (axios throws on non-2xx → normalise to {error}) ──

const short = (x) => { try { return JSON.stringify(x).slice(0, 160); } catch (e) { return String(x).slice(0, 160); } };

// what went wrong calling a backend function, in words. `unreachable` = no proper answer at all (function not
// deployed, wrong app id, network, blocked...). callers must NEVER read that as "account doesn't exist".
function callFailure(name, e) {
  const status = e && e.response && e.response.status;
  const data = e && e.response && e.response.data;
  return {
    error: 'couldn’t reach the account server (' + name + (status ? ', error ' + status : '') + ')' + (data && !data.error ? ': ' + short(data) : (e && e.message ? ': ' + e.message : '')),
    unreachable: true,
    status: status || 0,
  };
}
const unexpectedReply = (name, d) => ({ error: 'the account server sent an unexpected reply (' + name + '): ' + short(d), unreachable: true });

// -> { exists: true|false, salt } or { error, unreachable? }. only a clear true/false from the server counts.
export async function accountLookupRemote(username) {
  try {
    const res = await db.functions.invoke('accountLookup', { username: username.trim().toLowerCase() });
    const d = (res && res.data !== undefined) ? res.data : res;
    if (d && typeof d.exists === 'boolean') return d;
    if (d && d.error) return d;
    return unexpectedReply('accountLookup', d);
  } catch (e) {
    const d = e && e.response && e.response.data;
    if (d && typeof d.exists === 'boolean') return d;
    if (d && typeof d.error === 'string') return d;
    return callFailure('accountLookup', e);
  }
}

// -> { status: 'ok', records, pushed } or { error }. anything else is an error, not a success.
export async function syncExchange(username, authHash, records) {
  try {
    const res = await db.functions.invoke('syncExchange', {
      username: username.trim().toLowerCase(),
      authHash,
      records,
    });
    const d = (res && res.data !== undefined) ? res.data : res;
    if (d && (d.status === 'ok' || d.error)) return d;
    return unexpectedReply('syncExchange', d);
  } catch (e) {
    const d = e && e.response && e.response.data;
    if (d && typeof d.error === 'string') return d;
    return callFailure('syncExchange', e);
  }
}

export async function renameAccountRemote(username, authHash, newUsername) {
  try {
    const res = await db.functions.invoke('renameAccount', { username: username.trim().toLowerCase(), authHash, newUsername });
    return (res && res.data) ? res.data : res;
  } catch (e) {
    const d = (e && e.response && e.response.data) || (e && e.data);
    if (d) return d;
    return { error: (e && e.message) || 'rename failed' };
  }
}

// password recovery from any device (server-side code, see base44/functions/forgotPassword). `unreachable` marks
// "the function isn't deployed / can't be called" so the page can fall back to the same-device flow.
export async function forgotPasswordRemote(username, email) {
  try {
    const res = await db.functions.invoke('forgotPassword', { username: username.trim().toLowerCase(), email: email.trim().toLowerCase() });
    const d = (res && res.data) ? res.data : res;
    if (d && (d.sent || d.error)) return d;
    return { error: 'no response', unreachable: true };
  } catch (e) {
    const d = (e && e.response && e.response.data) || (e && e.data);
    if (d && d.error) return d;
    return { error: (e && e.message) || 'unreachable', unreachable: true };
  }
}

export async function resetPasswordRemote(username, code, newSalt, newHash) {
  try {
    const res = await db.functions.invoke('resetPassword', { username: username.trim().toLowerCase(), code, newSalt, newHash });
    const d = (res && res.data) ? res.data : res;
    if (d && (d.ok || d.error)) return d;
    return { error: 'no response', unreachable: true };
  } catch (e) {
    const d = (e && e.response && e.response.data) || (e && e.data);
    if (d && d.error) return d;
    return { error: (e && e.message) || 'unreachable', unreachable: true };
  }
}

export async function changePasswordRemote(username, authHash, newSalt, newHash) {
  try {
    const res = await db.functions.invoke('changePassword', { username: username.trim().toLowerCase(), authHash, newSalt, newHash });
    return (res && res.data) ? res.data : res;
  } catch (e) {
    const d = (e && e.response && e.response.data) || (e && e.data);
    if (d) return d;
    return { error: (e && e.message) || 'password change failed' };
  }
}

export async function deleteAccountRemote(username, authHash) {
  try {
    const res = await db.functions.invoke('deleteAccountRemote', {
      username: username.trim().toLowerCase(),
      authHash,
    });
    return (res && res.data) ? res.data : res;
  } catch (e) {
    const d = (e && e.response && e.response.data) || (e && e.data);
    if (d) return d;
    return { error: (e && e.message) || 'delete failed' };
  }
}

// NOTE: the email confirm/verify/forgot-password/reset flows used to live
// here as Base44 function-invoke wrappers (forgotPasswordRemote,
// confirmEmailRemote, verifyEmailRemote, resetPasswordRemote). they've been
// replaced by src/lib/emailAuth.js, which runs entirely client-side (no
// backend function deployment required) — see that file for why. Update
// any new callers to use requestCode()/verifyCode() from '@/lib/emailAuth'
// instead of re-adding these.

// ── collect all local records (incl. the account record) for a push ──

function collectLocalRecords() {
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
        if (idx >= 0) folders[idx] = payload;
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
        if (idx >= 0) journal[idx] = payload;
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
        if (idx >= 0) events[idx] = payload;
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
        if (idx >= 0) mf[idx] = payload;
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

export function applySyncedRecords(records) {
  if (!Array.isArray(records)) return;
  let changed = false;
  for (const r of records) {
    if (!r || !r.kind) continue;
    if (r.kind === 'account') {
      applyRecordToLocal('account', r.payload, r.is_deleted);
      continue;
    }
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

export async function syncNow() {
  if (syncing) return { status: 'already_running' };
  if (typeof navigator !== 'undefined' && !navigator.onLine) return { status: 'offline' };

  const account = getAccount();
  if (!account) return { status: 'unauthenticated' };

  syncing = true;
  try {
    const records = collectLocalRecords();
    const deletedLog = getDeletedLog();
    const deletedEntries = deletedLog.map(function (d) {
      return { local_id: d.local_id, kind: d.kind, payload: { id: d.local_id }, local_updated_at: d.at || Date.now(), is_deleted: true };
    });
    const push = records.concat(deletedEntries);

    // one request carrying every record (photos included) can be too big for the server to accept, and then the
    // ACCOUNT itself never reaches the cloud — which is exactly what makes a second device say "account not found".
    // so: first a tiny request with just the account record (this creates / verifies the cloud account), then the
    // data in size-limited chunks, and only the last request pulls the merged set back down.
    const acctRec = push.find(function (r) { return r.kind === 'account'; });
    const others = push.filter(function (r) { return r.kind !== 'account'; });
    const chunks = [];
    if (acctRec) chunks.push([acctRec]);
    chunkRecords(others).forEach(function (c) { chunks.push(c); });
    if (!chunks.length) chunks.push([]);

    let data = null;
    let pushedTotal = 0;
    for (let i = 0; i < chunks.length; i++) {
      const last = i === chunks.length - 1;
      let res;
      try {
        res = await db.functions.invoke('syncExchange', {
          username: account.username,
          authHash: account.hash,
          records: chunks[i],
          push_only: !last,
        });
      } catch (e) {
        const d = (e && e.response && e.response.data) || (e && e.data);
        if (d && d.error === 'renamed' && d.renamedTo) return handleRenamed(account, d);
        if (d && (d.error === 'unauthorized' || d.error === 'account not found')) {
          return { status: 'unauthorized', error: d.error };
        }
        return { status: 'error', error: (d && d.error) || callFailure('syncExchange', e).error };
      }
      data = (res && res.data !== undefined) ? res.data : res;
      if (!data) return { status: 'error', error: 'no response' };
      if (data.error === 'renamed' && data.renamedTo) return handleRenamed(account, data);
      if (data.error) {
        if (data.error === 'unauthorized' || data.error === 'account not found') {
          return { status: 'unauthorized', error: data.error };
        }
        return { status: 'error', error: data.error };
      }
      if (data.status !== 'ok') return { status: 'error', error: 'the account server sent an unexpected reply: ' + short(data) };
      pushedTotal += data.pushed || 0;
    }
    data.pushed = pushedTotal;

    if (Array.isArray(data.records)) applySyncedRecords(data.records);
    saveDeletedLog([]); // deletions have been propagated to the cloud
    return { status: 'ok', pushed: data.pushed || 0, pulled: (data.records || []).length };
  } catch (e) {
    return { status: 'error', error: (e && e.message) || 'sync failed' };
  } finally {
    syncing = false;
  }
}

// "check cloud connection" in settings: uploads now, then asks the server whether this account exists, and says
// exactly what came back so a failure is visible instead of silent.
export async function diagnoseCloud() {
  const acc = getAccount();
  const out = { online: typeof navigator === 'undefined' ? true : navigator.onLine, signedIn: !!acc };
  if (!out.online) return out;
  if (acc) {
    out.sync = await syncNow();
    if (out.sync && out.sync.status === 'already_running') { await new Promise(function (r) { setTimeout(r, 2500); }); }
  }
  out.lookup = await accountLookupRemote(acc ? acc.username : 'retrolist-connection-check');
  return out;
}
