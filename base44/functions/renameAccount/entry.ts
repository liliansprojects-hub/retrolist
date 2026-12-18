import { createClientFromRequest } from 'npm:@base44/sdk@0.8.41';
import { findAccount, verifyAccount } from '../../shared/syncAuth.ts';

// change a username. verifies the password hash, enforces the 7-day cooldown and global uniqueness
// (case-insensitive), then MOVES every cloud record of the account to the new username. the old username
// is released (anyone can register it afterwards); a small 'renamed' marker is left behind only so a stale
// device that still pushes under the old name is told where its account went (see syncExchange).
const COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

export default async function (req) {
  try {
    const body = await req.json();
    const oldName = (body && body.username ? body.username : '').toString().trim().toLowerCase();
    const newName = (body && body.newUsername ? body.newUsername : '').toString().trim().toLowerCase();
    const authHash = (body && body.authHash ? body.authHash : '').toString();
    if (!oldName || !newName || !authHash) {
      return Response.json({ error: 'username, newUsername and authHash required' }, { status: 400 });
    }
    if (newName.length < 2 || newName.length > 30) {
      return Response.json({ error: 'username must be 2–30 characters' }, { status: 400 });
    }
    if (newName === oldName) return Response.json({ error: 'that is already your username' }, { status: 400 });

    const base44 = createClientFromRequest(req);
    const v = await verifyAccount(base44, oldName, authHash);
    if (!v.ok) return Response.json({ error: v.reason === 'no_account' ? 'account not found' : 'unauthorized' }, { status: v.reason === 'no_account' ? 404 : 401 });

    const now = Date.now();
    const last = (v.account.payload && v.account.payload.username_changed_at) || 0;
    if (last && now - last < COOLDOWN_MS) {
      return Response.json({ error: 'cooldown', retryAt: last + COOLDOWN_MS }, { status: 429 });
    }

    const taken = await findAccount(base44, newName);
    if (taken) return Response.json({ error: 'username taken' }, { status: 409 });

    // the new name is being adopted: drop any 'renamed' marker that was left under it
    const oldMarkers = await base44.asServiceRole.entities.Note.filter({ username: newName, kind: 'renamed' });
    if (oldMarkers && oldMarkers.length) {
      await base44.asServiceRole.entities.Note.deleteMany({ id: { $in: oldMarkers.map(function (r) { return r.id; }) } });
    }

    // move the account record first (this is what claims the new name), then everything else
    const all = await base44.asServiceRole.entities.Note.filter({ username: oldName });
    const acct = all.filter(function (r) { return r.kind === 'account'; });
    const rest = all.filter(function (r) { return r.kind !== 'account'; });
    for (const r of acct) {
      await base44.asServiceRole.entities.Note.update(r.id, {
        username: newName,
        local_id: '__account__:' + newName,
        payload: Object.assign({}, r.payload, { username: newName, username_changed_at: now }),
        local_updated_at: now,
      });
    }
    for (const r of rest) {
      await base44.asServiceRole.entities.Note.update(r.id, { username: newName });
    }

    await base44.asServiceRole.entities.Note.create({
      local_id: '__renamed__:' + oldName,
      kind: 'renamed',
      username: oldName,
      payload: { to: newName, hash: authHash, at: now },
      local_updated_at: now,
      is_deleted: false,
    });

    return Response.json({ status: 'ok', username: newName, changedAt: now });
  } catch (e) {
    return Response.json({ error: (e && e.message) || 'rename failed' }, { status: 500 });
  }
}
