import { createClientFromRequest } from 'npm:@base44/sdk@0.8.41';
import { findAccount } from '../../shared/syncAuth.ts';

// single round-trip push + pull, keyed by username + password hash.
// no Base44 user session or OAuth — runs as service role, partitioned by username.
export default async function (req) {
  try {
    const body = await req.json();
    const username = (body && body.username ? body.username : '').toString().trim().toLowerCase();
    const authHash = (body && body.authHash ? body.authHash : '').toString();
    const records = Array.isArray(body && body.records) ? body.records : [];
    const pushOnly = !!(body && body.push_only); // intermediate chunk: store the records, skip the pull
    if (!username || !authHash) {
      return Response.json({ error: 'username and authHash required' }, { status: 400 });
    }

    const base44 = createClientFromRequest(req);

    // resolve / create the account record
    let account = await findAccount(base44, username);
    if (!account) {
      // this username may have been given up by a rename. a stale device that still pushes under the old name
      // with the OLD password hash is told where its account went instead of re-creating the old username.
      // (a different person registering the freed name has a different salt, hence a different hash, and is
      // allowed through — adopting the name clears the marker.)
      // (best effort: this lookup must never be able to stop a new account from being created)
      let markers = [];
      try { markers = await base44.asServiceRole.entities.Note.filter({ username: username, kind: 'renamed' }); } catch (e) { markers = []; }
      if (markers && markers[0]) {
        if (markers[0].payload && markers[0].payload.hash === authHash) {
          return Response.json({ error: 'renamed', renamedTo: markers[0].payload.to, changedAt: markers[0].payload.at }, { status: 409 });
        }
        try { await base44.asServiceRole.entities.Note.deleteMany({ id: { $in: markers.map(function (r) { return r.id; }) } }); } catch (e) { /* ignore */ }
      }
      // first push from a freshly-registered device: create the account from
      // the account record included in the pushed records.
      const acctRec = records.find(function (r) { return r && r.kind === 'account'; });
      if (!acctRec || !acctRec.payload || acctRec.payload.hash !== authHash) {
        return Response.json({ error: 'account not found' }, { status: 404 });
      }
      account = await base44.asServiceRole.entities.Note.create({
        local_id: '__account__:' + username,
        kind: 'account',
        username: username,
        payload: {
          username: username,
          salt: acctRec.payload.salt,
          hash: acctRec.payload.hash,
          email: acctRec.payload.email || '',
          email_confirmed: !!acctRec.payload.email_confirmed,
          username_changed_at: acctRec.payload.username_changed_at || 0,
        },
        local_updated_at: acctRec.local_updated_at || Date.now(),
        is_deleted: false,
      });
    } else {
      if (account.payload && account.payload.hash !== authHash) {
        return Response.json({ error: 'unauthorized' }, { status: 401 });
      }
    }

    // index existing cloud records for this username
    const cloudAll = await base44.asServiceRole.entities.Note.filter({ username: username });
    const cloudMap = new Map();
    cloudAll.forEach(function (r) { cloudMap.set(r.local_id, r); });

    let pushed = 0;
    for (const rec of records) {
      if (!rec || rec.kind === 'account' || !rec.local_id) continue;
      const existing = cloudMap.get(rec.local_id);
      const ts = rec.local_updated_at || 0;
      if (!existing) {
        await base44.asServiceRole.entities.Note.create({
          local_id: rec.local_id,
          kind: rec.kind,
          username: username,
          payload: rec.payload,
          local_updated_at: ts,
          is_deleted: !!rec.is_deleted,
        });
        pushed++;
      } else if (ts > (existing.local_updated_at || 0)) {
        await base44.asServiceRole.entities.Note.update(existing.id, {
          payload: rec.payload,
          local_updated_at: ts,
          is_deleted: !!rec.is_deleted,
        });
        pushed++;
      }
    }

    if (pushOnly) return Response.json({ status: 'ok', pushed: pushed });

    // pull the full merged set back
    const remote = await base44.asServiceRole.entities.Note.filter({ username: username });
    const out = remote.map(function (r) {
      return {
        local_id: r.local_id,
        kind: r.kind,
        payload: r.payload,
        local_updated_at: r.local_updated_at,
        is_deleted: r.is_deleted,
      };
    });
    return Response.json({ status: 'ok', pushed: pushed, records: out });
  } catch (e) {
    return Response.json({ error: (e && e.message) || 'sync failed' }, { status: 500 });
  }
}