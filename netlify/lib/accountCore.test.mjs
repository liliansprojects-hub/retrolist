import { handle } from './accountCore.js';
import assert from 'node:assert/strict';

const mem = new Map();
const store = { get: async (k) => (mem.has(k) ? JSON.parse(mem.get(k)) : null), set: async (k, v) => { mem.set(k, JSON.stringify(v)); }, delete: async (k) => { mem.delete(k); } };
let clock = 1_000_000;
const mails = [];
let code = 0;
const deps = { store, now: () => clock, random: () => code, sendMail: async (to, s, t) => { mails.push({ to, t }); return { sent: true }; } };
const call = (body) => handle(body, deps);

const H = (c) => c.repeat(64).slice(0, 64);       // fake 64-hex hash
const S = (c) => c.repeat(32).slice(0, 32);
const acct = (u, hash, salt, extra = {}) => ({ local_id: '__account__:' + u, kind: 'account', payload: { username: u, salt, hash, email: 'a@b.co', email_confirmed: true, ...extra } });
const rec = (kind, id, ts, p = {}) => ({ local_id: id, kind, payload: { id, ...p }, local_updated_at: ts });

// 1. unknown account: lookup says no, sync without account record says 404
assert.deepEqual((await call({ action: 'lookup', username: 'Anna' })).json, { exists: false });
assert.equal((await call({ action: 'sync', username: 'anna', authHash: H('a'), records: [] })).status, 404);

// 2. device A: first push creates the account (account record alone, push_only), then data
let r = await call({ action: 'sync', username: 'Anna', authHash: H('a'), records: [acct('anna', H('a'), S('1'))], push_only: true });
assert.equal(r.status, 200); assert.equal(r.json.status, 'ok');
r = await call({ action: 'sync', username: 'anna', authHash: H('a'), records: [rec('folder', 'f1', 10, { name: 'notes' }), rec('journal', 'j1', 11, { title: 'hi' }), acct('anna', H('a'), S('1'))] });
assert.equal(r.json.pushed, 2);
assert.equal(r.json.records.filter((x) => x.kind !== 'account').length, 2);

// 3. device B (never saw the account): lookup -> salt, then sign in = sync with [] and gets everything
const lk = (await call({ action: 'lookup', username: 'ANNA' })).json;
assert.deepEqual(lk, { exists: true, salt: S('1') });
r = await call({ action: 'sync', username: 'anna', authHash: H('a'), records: [] });
assert.equal(r.json.records.filter((x) => x.kind === 'folder')[0].payload.name, 'notes');
// wrong password
assert.equal((await call({ action: 'sync', username: 'anna', authHash: H('b'), records: [] })).status, 401);

// 4. incremental pull: nothing new after the cursor; then a change from A shows up for B
const cursor = r.json.next;
r = await call({ action: 'sync', username: 'anna', authHash: H('a'), records: [], cursor });
assert.equal(r.json.records.filter((x) => x.kind !== 'account').length, 0);
await call({ action: 'sync', username: 'anna', authHash: H('a'), records: [rec('folder', 'f1', 20, { name: 'notes v2' })], push_only: true });
r = await call({ action: 'sync', username: 'anna', authHash: H('a'), records: [], cursor });
assert.equal(r.json.records.filter((x) => x.kind === 'folder')[0].payload.name, 'notes v2');
// older edit does not overwrite newer data
await call({ action: 'sync', username: 'anna', authHash: H('a'), records: [rec('folder', 'f1', 5, { name: 'stale' })], push_only: true });
r = await call({ action: 'sync', username: 'anna', authHash: H('a'), records: [] });
assert.equal(r.json.records.filter((x) => x.kind === 'folder')[0].payload.name, 'notes v2');

// 5. paging: many big records come back in pages that together hold everything
const big = [];
for (let i = 0; i < 12; i++) big.push(rec('folder', 'big' + i, 100 + i, { blob: 'x'.repeat(900000) }));
await call({ action: 'sync', username: 'anna', authHash: H('a'), records: big.slice(0, 4), push_only: true });
await call({ action: 'sync', username: 'anna', authHash: H('a'), records: big.slice(4, 8), push_only: true });
await call({ action: 'sync', username: 'anna', authHash: H('a'), records: big.slice(8), push_only: true });
let got = 0, cur = '', pages = 0;
for (;;) {
  r = await call({ action: 'sync', username: 'anna', authHash: H('a'), records: [], cursor: cur });
  assert.ok(JSON.stringify(r.json).length < 4_200_000, 'page under the response cap');
  got += r.json.records.filter((x) => String(x.local_id).startsWith('big')).length; pages++;
  cur = r.json.next;
  if (!r.json.more) break;
}
assert.equal(got, 12); assert.ok(pages >= 3);

// 6. rename: cooldown, taken names, adoption of the freed name, stale device
await call({ action: 'sync', username: 'bob', authHash: H('c'), records: [acct('bob', H('c'), S('2'))], push_only: true });
assert.equal((await call({ action: 'rename', username: 'anna', authHash: H('a'), newUsername: 'BOB' })).status, 409);
assert.equal((await call({ action: 'rename', username: 'anna', authHash: H('a'), newUsername: 'has space' })).status, 400);
clock += 1000;
r = await call({ action: 'rename', username: 'anna', authHash: H('a'), newUsername: 'An!na_99' });
assert.equal(r.status, 200); assert.equal(r.json.username, 'an!na_99');
assert.deepEqual((await call({ action: 'lookup', username: 'anna' })).json, { exists: false });   // old name is free
assert.equal((await call({ action: 'lookup', username: 'an!na_99' })).json.exists, true);
// data moved
r = await call({ action: 'sync', username: 'an!na_99', authHash: H('a'), records: [] });
assert.ok(r.json.records.some((x) => x.local_id === 'j1'));
// cooldown: second change within 7 days refused, allowed after
assert.equal((await call({ action: 'rename', username: 'an!na_99', authHash: H('a'), newUsername: 'again' })).status, 429);
clock += 7 * 24 * 3600 * 1000 + 1;
assert.equal((await call({ action: 'rename', username: 'an!na_99', authHash: H('a'), newUsername: 'again' })).status, 200);
// a stale device still pushing as "anna" with its old hash is told where its account went
r = await call({ action: 'sync', username: 'anna', authHash: H('a'), records: [acct('anna', H('a'), S('1'))] });
assert.equal(r.status, 409); assert.equal(r.json.error, 'renamed');
// someone else adopts the freed name "anna" (different hash) — allowed, and gets none of the old data
r = await call({ action: 'sync', username: 'anna', authHash: H('d'), records: [acct('anna', H('d'), S('3'))] });
assert.equal(r.status, 200); assert.equal(r.json.records.filter((x) => x.kind !== 'account').length, 0);

// 7. change password: old hash stops working, new works
assert.equal((await call({ action: 'changePassword', username: 'again', authHash: H('a'), newSalt: S('4'), newHash: H('e') })).status, 200);
assert.equal((await call({ action: 'sync', username: 'again', authHash: H('a'), records: [] })).status, 401);
assert.equal((await call({ action: 'sync', username: 'again', authHash: H('e'), records: [] })).status, 200);
assert.equal((await call({ action: 'lookup', username: 'again' })).json.salt, S('4'));

// 8. forgot / reset from "another device"
assert.equal((await call({ action: 'forgot', username: 'again', email: 'wrong@x.co' })).status, 400);
code = 123456 - 100000;
assert.equal((await call({ action: 'forgot', username: 'again', email: 'A@B.co' })).json.sent, true);
assert.equal(mails.at(-1).t.includes('223456') || mails.at(-1).t.includes('123456'), true);
const sentCode = /(\d{6})/.exec(mails.at(-1).t)[1];
assert.equal((await call({ action: 'forgot', username: 'again', email: 'a@b.co' })).status, 429);       // throttled
assert.equal((await call({ action: 'reset', username: 'again', code: '000000', newSalt: S('5'), newHash: H('f') })).json.error, 'incorrect code');
assert.equal((await call({ action: 'reset', username: 'again', code: sentCode, newSalt: S('5'), newHash: H('f') })).json.ok, true);
assert.equal((await call({ action: 'sync', username: 'again', authHash: H('f'), records: [] })).status, 200);
assert.equal((await call({ action: 'reset', username: 'again', code: sentCode, newSalt: S('6'), newHash: H('g') })).status, 400);  // used
// brute force on the code is capped
clock += 120000; code = 5;
await call({ action: 'forgot', username: 'again', email: 'a@b.co' });
for (let i = 0; i < 5; i++) await call({ action: 'reset', username: 'again', code: '999999', newSalt: S('5'), newHash: H('f') });
assert.equal((await call({ action: 'reset', username: 'again', code: /(\d{6})/.exec(mails.at(-1).t)[1], newSalt: S('5'), newHash: H('f') })).status, 429);

// 9. repeated wrong passwords lock the account for a while
for (let i = 0; i < 8; i++) await call({ action: 'sync', username: 'bob', authHash: H('z'), records: [] });
assert.equal((await call({ action: 'sync', username: 'bob', authHash: H('c'), records: [] })).status, 429);
clock += 16 * 60 * 1000;
assert.equal((await call({ action: 'sync', username: 'bob', authHash: H('c'), records: [] })).status, 200);

// 10. delete
assert.equal((await call({ action: 'deleteAccount', username: 'bob', authHash: H('c') })).status, 200);
assert.deepEqual((await call({ action: 'lookup', username: 'bob' })).json, { exists: false });
assert.equal((await call({ action: 'nonsense' })).status, 400);
console.log('all account backend checks passed');
