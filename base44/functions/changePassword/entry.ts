import { createClientFromRequest } from 'npm:@base44/sdk@0.8.41';
import { verifyAccount } from '../../shared/syncAuth.ts';

// change a password: the client derives a new salt + PBKDF2 hash and sends it with the CURRENT hash as proof.
// (the server never sees a password.) passwords don't have to be unique.
export default async function (req) {
  try {
    const body = await req.json();
    const username = (body && body.username ? body.username : '').toString().trim().toLowerCase();
    const authHash = (body && body.authHash ? body.authHash : '').toString();
    const newSalt = (body && body.newSalt ? body.newSalt : '').toString();
    const newHash = (body && body.newHash ? body.newHash : '').toString();
    if (!username || !authHash || !/^[0-9a-f]{32}$/.test(newSalt) || !/^[0-9a-f]{64}$/.test(newHash)) {
      return Response.json({ error: 'username, authHash, newSalt and newHash required' }, { status: 400 });
    }
    const base44 = createClientFromRequest(req);
    const v = await verifyAccount(base44, username, authHash);
    if (!v.ok) return Response.json({ error: v.reason === 'no_account' ? 'account not found' : 'unauthorized' }, { status: v.reason === 'no_account' ? 404 : 401 });

    const now = Date.now();
    await base44.asServiceRole.entities.Note.update(v.account.id, {
      payload: Object.assign({}, v.account.payload, { salt: newSalt, hash: newHash, password_changed_at: now }),
      local_updated_at: now,
    });
    return Response.json({ status: 'ok', changedAt: now });
  } catch (e) {
    return Response.json({ error: (e && e.message) || 'password change failed' }, { status: 500 });
  }
}
