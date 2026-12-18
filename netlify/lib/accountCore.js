// Accounts + cloud sync for retrolist, as plain logic with injected storage so it can be tested without a network.
// The real wiring (Netlify Blobs + nodemailer) is netlify/functions/account.js; the browser side is
// src/lib/serverApi.js + src/lib/cloudSync.js.
//
// One endpoint, many actions (all POST):
//   lookup          { username }                                    -> { exists, salt }
//   sync            { username, authHash, records, push_only, cursor } -> { status:'ok', pushed, records, next, more }
//   rename          { username, authHash, newUsername }             -> { status:'ok', username, changedAt }
//   changePassword  { username, authHash, newSalt, newHash }        -> { status:'ok' }
//   forgot          { username, email }                             -> { sent:true }
//   reset           { username, code, newSalt, newHash }            -> { ok:true }
//   deleteAccount   { username, authHash }                          -> { status:'ok' }
//
// Passwords never reach the server: the browser sends a PBKDF2 hash (authHash) and the server stores it as is.
// Data is kept per user in one shard per record kind ("folder", "journal", ...), every record stamped with a
// per-user counter (`srv`) so a device can ask for "everything after the last thing I saw" (cursor = "srv|id").

export const COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;   // username changes: once every 7 days
const PAGE_CHARS = 3500000;                            // one pulled page stays well under the 6 MB response cap
const MAX_FAILS = 8;                                   // wrong passwords before a short lock
const LOCK_MS = 15 * 60 * 1000;
const CODE_TTL_MS = 15 * 60 * 1000;
const RESEND_MS = 60 * 1000;
const MAX_CODE_TRIES = 5;

const J = (status, json) => ({ status, json });
const isStr = (v) => typeof v === 'string';
const norm = (v) => (isStr(v) ? v.trim().toLowerCase() : '');
const hexName = (name) => Array.from(new TextEncoder().encode(name)).map((b) => b.toString(16).padStart(2, '0')).join('');
const kAcct = (u) => 'a_' + hexName(u);
const kMeta = (u) => 'm_' + hexName(u);
const kShard = (u, kind) => 'd_' + hexName(u) + '_' + kind;
const kMoved = (u) => 'n_' + hexName(u);
const kReset = (u) => 'r_' + hexName(u);
const kFails = (u) => 'f_' + hexName(u);
const validKind = (k) => isStr(k) && /^[a-z_]{1,24}$/.test(k);

function safeEq(a, b) {
  if (!isStr(a) || !isStr(b) || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

const cmpCursor = (srv, id, cur) => (srv !== cur.srv ? srv - cur.srv : (id < cur.id ? -1 : id > cur.id ? 1 : 0));
function parseCursor(c) {
  if (!isStr(c) || !c) return { srv: 0, id: '' };
  const i = c.indexOf('|');
  if (i < 0) return { srv: 0, id: '' };
  return { srv: Number(c.slice(0, i)) || 0, id: c.slice(i + 1) };
}

// wrong-password counter (per username): too many in a row locks that account for a while
async function failed(store, u, now) {
  const f = (await store.get(kFails(u))) || { n: 0, until: 0 };
  f.n += 1;
  if (f.n >= MAX_FAILS) { f.until = now + LOCK_MS; f.n = 0; }
  await store.set(kFails(u), f);
}
async function locked(store, u, now) {
  const f = await store.get(kFails(u));
  return !!f && f.until > now;
}
async function cleared(store, u) {
  const f = await store.get(kFails(u));
  if (f && (f.n || f.until)) await store.set(kFails(u), { n: 0, until: 0 });
}

// -> { ok:true, acct } | { ok:false, res }
async function authenticate(store, u, authHash, now) {
  const acct = await store.get(kAcct(u));
  if (!acct) return { ok: false, res: J(404, { error: 'account not found' }) };
  if (await locked(store, u, now)) return { ok: false, res: J(429, { error: 'too many wrong passwords — try again in a few minutes' }) };
  if (!safeEq(acct.hash, authHash)) {
    await failed(store, u, now);
    return { ok: false, res: J(401, { error: 'unauthorized' }) };
  }
  await cleared(store, u);
  return { ok: true, acct };
}

async function lookup(b, { store }) {
  const u = norm(b.username);
  if (!u) return J(400, { error: 'username required' });
  const acct = await store.get(kAcct(u));
  return J(200, acct ? { exists: true, salt: acct.salt || null } : { exists: false });
}

async function sync(b, { store, now }) {
  const u = norm(b.username);
  const authHash = isStr(b.authHash) ? b.authHash : '';
  const records = Array.isArray(b.records) ? b.records : [];
  if (!u || !authHash) return J(400, { error: 'username and authHash required' });

  let acct = await store.get(kAcct(u));
  if (!acct) {
    // given up by a rename? a stale device with the old hash is told where its account went (a different person
    // taking the freed name has a different hash and is allowed through, which clears the marker)
    const moved = await store.get(kMoved(u));
    if (moved) {
      if (safeEq(moved.hash, authHash)) return J(409, { error: 'renamed', renamedTo: moved.to, changedAt: moved.at });
      await store.delete(kMoved(u));
    }
    const rec = records.find((r) => r && r.kind === 'account');
    const p = rec && rec.payload;
    if (!p || !safeEq(p.hash, authHash) || !/^[0-9a-f]{32}$/.test(p.salt || '')) return J(404, { error: 'account not found' });
    acct = {
      username: u, salt: p.salt, hash: p.hash,
      email: isStr(p.email) ? p.email.toLowerCase() : '',
      email_confirmed: !!p.email_confirmed,
      username_changed_at: Number(p.username_changed_at) || 0,
      local_updated_at: now(),
    };
    await store.set(kAcct(u), acct);
  } else {
    const a = await authenticate(store, u, authHash, now());
    if (!a.ok) return a.res;
  }

  // ── push ──
  const meta = (await store.get(kMeta(u))) || { srv: 0, kinds: [] };
  const byKind = new Map();
  for (const r of records) {
    if (!r || r.kind === 'account' || !validKind(r.kind) || !isStr(r.local_id) || !r.local_id) continue;
    if (!byKind.has(r.kind)) byKind.set(r.kind, []);
    byKind.get(r.kind).push(r);
  }
  let pushed = 0;
  let bumped = false;
  const kinds = new Set(meta.kinds || []);
  for (const [kind, list] of byKind) {
    const shard = (await store.get(kShard(u, kind))) || {};
    let changed = false;
    for (const r of list) {
      const ts = Number(r.local_updated_at) || 0;
      const have = shard[r.local_id];
      if (!have || ts > (have.local_updated_at || 0)) {
        if (!bumped) { meta.srv += 1; bumped = true; }
        shard[r.local_id] = { kind, payload: r.payload, local_updated_at: ts, is_deleted: !!r.is_deleted, srv: meta.srv };
        changed = true;
        pushed++;
      }
    }
    if (changed) { await store.set(kShard(u, kind), shard); kinds.add(kind); }
  }
  if (bumped) { meta.kinds = [...kinds]; await store.set(kMeta(u), meta); }
  if (b.push_only) return J(200, { status: 'ok', pushed });

  // ── pull (everything after the cursor, one page at a time) ──
  const cur = parseCursor(b.cursor);
  const all = [];
  for (const kind of meta.kinds || []) {
    const shard = (await store.get(kShard(u, kind))) || {};
    for (const id of Object.keys(shard)) {
      const e = shard[id];
      if (cmpCursor(e.srv || 0, id, cur) > 0) all.push({ local_id: id, kind: e.kind || kind, payload: e.payload, local_updated_at: e.local_updated_at, is_deleted: !!e.is_deleted, srv: e.srv || 0 });
    }
  }
  all.sort((x, y) => (x.srv !== y.srv ? x.srv - y.srv : (x.local_id < y.local_id ? -1 : 1)));
  const page = [];
  let size = 0;
  for (const r of all) {
    const n = JSON.stringify(r).length;
    if (page.length && size + n > PAGE_CHARS) break;
    page.push(r);
    size += n;
  }
  const more = page.length < all.length;
  const last = page[page.length - 1];
  const out = page.slice();
  // the account record always rides along (small), so email / confirmation changes reach every device
  out.unshift({
    local_id: '__account__:' + u, kind: 'account',
    payload: { username: u, salt: acct.salt, hash: acct.hash, email: acct.email || '', email_confirmed: !!acct.email_confirmed, username_changed_at: acct.username_changed_at || 0 },
    local_updated_at: acct.local_updated_at || 0, is_deleted: false,
  });
  return J(200, { status: 'ok', pushed, records: out, next: last ? last.srv + '|' + last.local_id : (b.cursor || ''), more });
}

async function rename(b, { store, now }) {
  const oldU = norm(b.username);
  const newU = norm(b.newUsername);
  const authHash = isStr(b.authHash) ? b.authHash : '';
  if (!oldU || !newU || !authHash) return J(400, { error: 'username, newUsername and authHash required' });
  if (newU.length < 2 || newU.length > 30 || /\s/.test(newU)) return J(400, { error: 'username must be 2–30 characters with no spaces' });
  if (newU === oldU) return J(400, { error: 'that is already your username' });

  const a = await authenticate(store, oldU, authHash, now());
  if (!a.ok) return a.res;
  const t = now();
  const last = a.acct.username_changed_at || 0;
  if (last && t - last < COOLDOWN_MS) return J(429, { error: 'cooldown', retryAt: last + COOLDOWN_MS });
  if (await store.get(kAcct(newU))) return J(409, { error: 'username taken' });

  // the new name is being adopted: any "renamed" marker left under it goes away
  await store.delete(kMoved(newU));
  await store.delete(kReset(newU));

  const meta = (await store.get(kMeta(oldU))) || { srv: 0, kinds: [] };
  for (const kind of meta.kinds || []) {
    const shard = await store.get(kShard(oldU, kind));
    if (shard) await store.set(kShard(newU, kind), shard);
  }
  await store.set(kMeta(newU), meta);
  await store.set(kAcct(newU), { ...a.acct, username: newU, username_changed_at: t, local_updated_at: t });
  // the old name is released right away; only a small marker stays so a stale device can find its way
  for (const kind of meta.kinds || []) await store.delete(kShard(oldU, kind));
  await store.delete(kMeta(oldU));
  await store.delete(kAcct(oldU));
  await store.delete(kReset(oldU));
  await store.set(kMoved(oldU), { to: newU, hash: authHash, at: t });
  return J(200, { status: 'ok', username: newU, changedAt: t });
}

async function changePassword(b, { store, now }) {
  const u = norm(b.username);
  const authHash = isStr(b.authHash) ? b.authHash : '';
  if (!u || !authHash || !/^[0-9a-f]{32}$/.test(b.newSalt || '') || !/^[0-9a-f]{64}$/.test(b.newHash || '')) {
    return J(400, { error: 'username, authHash, newSalt and newHash required' });
  }
  const a = await authenticate(store, u, authHash, now());
  if (!a.ok) return a.res;
  const t = now();
  await store.set(kAcct(u), { ...a.acct, salt: b.newSalt, hash: b.newHash, password_changed_at: t, local_updated_at: t });
  return J(200, { status: 'ok', changedAt: t });
}

async function forgot(b, { store, now, random, sendMail }) {
  const u = norm(b.username);
  const email = norm(b.email);
  if (!u || !email) return J(400, { error: 'username and email required' });
  const acct = await store.get(kAcct(u));
  if (!acct || !acct.email || acct.email.toLowerCase() !== email) return J(400, { error: 'email does not match this username' });
  const t = now();
  const prev = await store.get(kReset(u));
  if (prev && t - (prev.sent_at || 0) < RESEND_MS) return J(429, { error: 'wait a minute before asking for another code' });
  const code = String(100000 + (random() % 900000));
  const mail = await sendMail(email, 'your retrolist reset code', 'your password reset code is ' + code + '. it expires in 15 minutes. if you didn’t ask for this, you can ignore this email.');
  if (!mail || mail.error) return J(500, { error: (mail && mail.error) || 'failed to send code' });
  await store.set(kReset(u), { code, expires: t + CODE_TTL_MS, used: false, attempts: 0, sent_at: t });
  return J(200, { sent: true });
}

async function reset(b, { store, now }) {
  const u = norm(b.username);
  const code = isStr(b.code) ? b.code.trim() : '';
  if (!u || !code || !/^[0-9a-f]{32}$/.test(b.newSalt || '') || !/^[0-9a-f]{64}$/.test(b.newHash || '')) return J(400, { error: 'missing fields' });
  const acct = await store.get(kAcct(u));
  const r = await store.get(kReset(u));
  const t = now();
  if (!acct || !r || r.used || r.expires <= t) return J(400, { error: 'invalid or expired code' });
  if ((r.attempts || 0) >= MAX_CODE_TRIES) return J(429, { error: 'too many wrong codes — ask for a new one' });
  if (!safeEq(r.code, code)) {
    await store.set(kReset(u), { ...r, attempts: (r.attempts || 0) + 1 });
    return J(400, { error: 'incorrect code' });
  }
  await store.set(kAcct(u), { ...acct, salt: b.newSalt, hash: b.newHash, password_changed_at: t, local_updated_at: t });
  await store.set(kReset(u), { ...r, used: true });
  await cleared(store, u);
  return J(200, { ok: true });
}

async function deleteAccount(b, { store, now }) {
  const u = norm(b.username);
  const authHash = isStr(b.authHash) ? b.authHash : '';
  if (!u || !authHash) return J(400, { error: 'username and authHash required' });
  const a = await authenticate(store, u, authHash, now());
  if (!a.ok) return a.res;
  const meta = (await store.get(kMeta(u))) || { kinds: [] };
  for (const kind of meta.kinds || []) await store.delete(kShard(u, kind));
  for (const k of [kMeta(u), kAcct(u), kReset(u), kFails(u), kMoved(u)]) await store.delete(k);
  return J(200, { status: 'ok' });
}

const ACTIONS = { lookup, sync, rename, changePassword, forgot, reset, deleteAccount };

export async function handle(body, deps) {
  try {
    const action = body && body.action;
    const fn = ACTIONS[action];
    if (!fn) return J(400, { error: 'unknown action' });
    const d = { now: () => Date.now(), random: () => { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0]; }, sendMail: async () => ({ error: 'email not configured' }), ...deps };
    return await fn(body, d);
  } catch (e) {
    return J(500, { error: (e && e.message) || 'server error' });
  }
}

// Netlify Blobs -> the small store interface used above
export const blobStore = (s) => ({
  get: (k) => s.get(k, { type: 'json' }),
  set: (k, v) => s.setJSON(k, v),
  delete: (k) => s.delete(k),
});
