import { createClientFromRequest } from 'npm:@base44/sdk@0.8.41';
import { findAccount } from '../../shared/syncAuth.ts';

// completes a password reset started by forgotPassword. the client derives a fresh salt + PBKDF2 hash from the
// new password on the device (the password itself never leaves it) and sends them with the emailed code.
// a code allows 5 wrong guesses, then it is dead and a new one has to be requested.
const MAX_ATTEMPTS = 5;

export default async function (req) {
  try {
    const body = await req.json();
    const username = (body && body.username ? body.username : '').toString().trim().toLowerCase();
    const code = (body && body.code ? body.code : '').toString().trim();
    const newSalt = (body && body.newSalt ? body.newSalt : '').toString();
    const newHash = (body && body.newHash ? body.newHash : '').toString();
    if (!username || !code || !/^[0-9a-f]{32}$/.test(newSalt) || !/^[0-9a-f]{64}$/.test(newHash)) {
      return Response.json({ error: 'missing fields' }, { status: 400 });
    }

    const base44 = createClientFromRequest(req);
    const account = await findAccount(base44, username);
    if (!account || !account.payload) return Response.json({ error: 'invalid or expired code' }, { status: 400 });

    const resets = await base44.asServiceRole.entities.Note.filter({ username: username, kind: 'account_reset' });
    const reset = resets.find(function (r) { return r.payload && !r.payload.used && r.payload.expires > Date.now(); });
    if (!reset) return Response.json({ error: 'invalid or expired code' }, { status: 400 });

    const attempts = reset.payload.attempts || 0;
    if (attempts >= MAX_ATTEMPTS) return Response.json({ error: 'too many wrong codes — ask for a new one' }, { status: 429 });
    if (reset.payload.code !== code) {
      await base44.asServiceRole.entities.Note.update(reset.id, { payload: Object.assign({}, reset.payload, { attempts: attempts + 1 }) });
      return Response.json({ error: 'incorrect code' }, { status: 400 });
    }

    const now = Date.now();
    await base44.asServiceRole.entities.Note.update(account.id, {
      payload: Object.assign({}, account.payload, { salt: newSalt, hash: newHash, password_changed_at: now }),
      local_updated_at: now,
    });
    await base44.asServiceRole.entities.Note.update(reset.id, { payload: Object.assign({}, reset.payload, { used: true }) });
    return Response.json({ ok: true });
  } catch (e) {
    return Response.json({ error: (e && e.message) || 'reset failed' }, { status: 500 });
  }
}
