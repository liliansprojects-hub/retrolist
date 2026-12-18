import { createClientFromRequest } from 'npm:@base44/sdk@0.8.41';
import { findAccount } from '../../shared/syncAuth.ts';
import { sendCodeEmail } from '../../shared/mailer.ts';

// password recovery from ANY device (including one that has never seen the account): checks that the typed
// email is the one on the account, then emails a 6-digit code. the code lives only here on the server — the
// browser never sees it — so only whoever can read that inbox can complete resetPassword.
// needs the app secrets GMAIL_USER + GMAIL_APP_PASSWORD (see shared/mailer.ts).
const CODE_TTL_MS = 15 * 60 * 1000;
const RESEND_MS = 60 * 1000;

function makeCode() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(100000 + (arr[0] % 900000));
}

export default async function (req) {
  try {
    const body = await req.json();
    const username = (body && body.username ? body.username : '').toString().trim().toLowerCase();
    const email = (body && body.email ? body.email : '').toString().trim().toLowerCase();
    if (!username || !email) return Response.json({ error: 'username and email required' }, { status: 400 });

    const base44 = createClientFromRequest(req);
    const account = await findAccount(base44, username);
    if (!account || !account.payload || !account.payload.email || account.payload.email.toLowerCase() !== email) {
      return Response.json({ error: 'email does not match this username' }, { status: 400 });
    }

    const existing = await base44.asServiceRole.entities.Note.filter({ username: username, kind: 'account_reset' });
    const last = existing.reduce(function (m, r) { return Math.max(m, (r.payload && r.payload.sent_at) || 0); }, 0);
    if (Date.now() - last < RESEND_MS) {
      return Response.json({ error: 'wait a minute before asking for another code' }, { status: 429 });
    }

    const code = makeCode();
    for (const r of existing) { try { await base44.asServiceRole.entities.Note.delete(r.id); } catch (e) {} }
    await base44.asServiceRole.entities.Note.create({
      local_id: '__reset__:' + username,
      kind: 'account_reset',
      username: username,
      payload: { code: code, expires: Date.now() + CODE_TTL_MS, used: false, attempts: 0, sent_at: Date.now() },
      local_updated_at: Date.now(),
      is_deleted: false,
    });

    const mail = await sendCodeEmail(email, 'your retrolist reset code', 'your password reset code is ' + code + '. it expires in 15 minutes. if you didn’t ask for this, you can ignore this email.');
    if (mail && mail.error) return Response.json({ error: mail.error }, { status: 500 });
    return Response.json({ sent: true });
  } catch (e) {
    return Response.json({ error: 'failed to send code' }, { status: 500 });
  }
}
