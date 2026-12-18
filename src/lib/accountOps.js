// username + password changes for the signed-in account (used by settings > my account).
//
// USERNAME   unique across every account (case-insensitive, checked on this device AND in the cloud), any
//            letters / numbers / symbols but no spaces, 2–30 characters, changeable once every 7 days (the
//            cloud enforces that too). the old name is released straight away so someone else can take it.
// PASSWORD   no uniqueness rule. a new salt + hash is made on this device; the cloud only ever sees the hash.
//
// both need a connection: the cloud has to confirm the name is free / update the stored hash, otherwise this
// device and the others would drift apart.

import {
  getAccount, getAccountByUsername, renameAccountLocal, saveAccount, pbkdf2, randomHex, USERNAME_COOLDOWN_MS,
} from './localAuth';
import { accountLookupRemote, renameAccountRemote, changePasswordRemote, syncNow } from './cloudSync';

export const MIN_PASSWORD = 4;

export function validateUsername(raw) {
  const u = (raw || '').trim().toLowerCase();
  if (!u) return { error: 'enter a username' };
  if (/\s/.test(u)) return { error: 'usernames can’t contain spaces' };
  if (u.length < 2) return { error: 'username must be at least 2 characters' };
  if (u.length > 30) return { error: 'username can be at most 30 characters' };
  return { username: u };
}

export function cooldownLeft(account) {
  const last = (account && account.username_changed_at) || 0;
  return Math.max(0, last + USERNAME_COOLDOWN_MS - Date.now());
}

export function formatWait(ms) {
  const hours = Math.ceil(ms / 3600000);
  if (hours < 24) return hours <= 1 ? 'an hour' : hours + ' hours';
  const days = Math.ceil(hours / 24);
  return days === 1 ? '1 day' : days + ' days';
}

// is this name free? (this device + the cloud). resolves { free: true } | { free: false } | { error }
export async function checkUsernameFree(name) {
  const cur = getAccount();
  if (cur && cur.username === name) return { free: false };
  if (getAccountByUsername(name)) return { free: false };
  if (!navigator.onLine) return { error: 'connect to the internet to check that the username is free' };
  const lookup = await accountLookupRemote(name);
  if (!lookup || lookup.error || typeof lookup.exists !== 'boolean') return { error: 'couldn’t check the username online right now — ' + ((lookup && lookup.error) || 'the account server didn’t answer') };
  return { free: !(lookup && lookup.exists) };
}

export async function changeUsername(raw) {
  const acc = getAccount();
  if (!acc) return { error: 'you’re not signed in' };
  const v = validateUsername(raw);
  if (v.error) return v;
  const next = v.username;
  if (next === acc.username) return { error: 'that’s already your username' };
  const left = cooldownLeft(acc);
  if (left > 0) return { error: 'you can change your username again in ' + formatWait(left) };

  const free = await checkUsernameFree(next);
  if (free.error) return free;
  if (!free.free) return { error: 'that username is taken' };

  const call = () => renameAccountRemote(acc.username, acc.hash, next);
  let res = await call();
  // an account that was never pushed to the cloud yet: push it, then try again
  if (res && res.error === 'account not found') { await syncNow(); res = await call(); }
  if (!res || res.error || res.status !== 'ok') {
    const e = res && res.error;
    if (e === 'username taken') return { error: 'that username is taken' };
    if (e === 'cooldown') return { error: 'you can change your username again in ' + formatWait(Math.max(0, (res.retryAt || 0) - Date.now())) };
    if (e === 'unauthorized') return { error: 'couldn’t verify this device with the cloud — sign out and back in, then try again' };
    return { error: 'couldn’t change the username right now — check your connection and try again' };
  }
  // already moved by a sync that raced us? then there is nothing left to do locally
  if (getAccountByUsername(acc.username)) renameAccountLocal(acc.username, next, res.changedAt);
  syncNow();
  return { ok: true, username: next };
}

export async function changePassword(newPw, confirmPw) {
  const acc = getAccount();
  if (!acc) return { error: 'you’re not signed in' };
  if (!newPw) return { error: 'enter a new password' };
  if (newPw.length < MIN_PASSWORD) return { error: 'password must be at least ' + MIN_PASSWORD + ' characters' };
  if (newPw !== confirmPw) return { error: 'the two passwords don’t match' };
  if (!navigator.onLine) return { error: 'connect to the internet to change your password' };

  const salt = randomHex(16);
  const hash = await pbkdf2(newPw, salt);
  const call = () => changePasswordRemote(acc.username, acc.hash, salt, hash);
  let res = await call();
  if (res && res.error === 'account not found') { await syncNow(); res = await call(); }
  if (!res || res.error || res.status !== 'ok') {
    if (res && res.error === 'unauthorized') return { error: 'couldn’t verify this device with the cloud — sign out and back in, then try again' };
    return { error: 'couldn’t change the password right now — check your connection and try again' };
  }
  const latest = getAccount() || acc;
  saveAccount({ ...latest, salt, hash, pw: newPw, updated_date: Date.now() });
  syncNow();
  return { ok: true };
}
