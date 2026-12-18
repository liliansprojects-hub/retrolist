import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Pencil, ChevronRight, Check, X, Loader2, User, Lock, Cloud } from 'lucide-react';
import { getAccount, findLocalData } from '@/lib/localAuth';
import { useLocalAuth } from '@/lib/LocalAuthContext';
import { changeUsername, cooldownLeft, formatWait, validateUsername } from '@/lib/accountOps';
import { diagnoseCloud } from '@/lib/cloudSync';
import { useSync } from '@/lib/SyncContext';

// settings > my account: the username (editable, once every 7 days) and the password (hidden; tap in to see or
// change it on its own page)
export default function MyAccountSection() {
  const navigate = useNavigate();
  const { refresh } = useLocalAuth();
  const [acc, setAcc] = useState(getAccount());
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);
  const [checking, setChecking] = useState(false);
  const [report, setReport] = useState(null);
  const [backedUp, setBackedUp] = useState(false); // the last manual check found everything saved in the cloud
  const { syncState } = useSync() || {};
  // the background sync already knows: 'synced' = everything on this device is in the cloud. a failed manual check wins.
  const saved = !report && (syncState === 'synced' || backedUp);

  useEffect(() => {
    const h = () => setAcc(getAccount());
    window.addEventListener('retrolist:account-changed', h);
    window.addEventListener('retrolist:synced', h);
    return () => { window.removeEventListener('retrolist:account-changed', h); window.removeEventListener('retrolist:synced', h); };
  }, []);

  if (!acc) return null;
  const left = cooldownLeft(acc);
  const preview = name.trim() ? validateUsername(name) : null;

  const runCheck = async () => {
    setChecking(true);
    setReport(null);
    setBackedUp(false);
    try {
      const r = await diagnoseCloud();
      const uploaded = !!(r.sync && r.sync.status === 'ok');
      const inCloud = !!(r.lookup && r.lookup.exists === true);
      if (r.online && uploaded && inCloud) { setBackedUp(true); return; } // all good: the button itself says so
      // something is wrong: say exactly what, plus where the data on this device lives
      const lines = [];
      if (!r.online) lines.push({ ok: false, text: 'you’re offline' });
      else {
        const sync = r.sync;
        if (sync) lines.push(sync.status === 'ok' ? { ok: true, text: 'upload ok' } : { ok: false, text: 'upload failed: ' + (sync.error || sync.status) });
        const l = r.lookup;
        if (l && typeof l.exists === 'boolean') lines.push(l.exists ? { ok: true, text: 'your account is in the cloud' } : { ok: false, text: 'the server answered, but your account is NOT in the cloud' });
        else lines.push({ ok: false, text: (l && l.error) || 'the account server didn’t answer' });
      }
      findLocalData().forEach((d) => lines.push({
        ok: true,
        text: (d.legacy ? 'old data without an account' : 'on this device: “' + d.username + '”' + (d.current ? ' (signed in now)' : d.hasAccount ? ' — sign in as this username to see it' : '')) + ' — ' + d.lists + ' lists, ' + d.entries + ' journal entries',
      }));
      if (r.url) lines.push({ ok: true, text: 'server: ' + r.url });
      setReport(lines);
    } catch (e) {
      setReport([{ ok: false, text: (e && e.message) || 'check failed' }]);
    } finally {
      setChecking(false);
    }
  };

  const startEdit = () => { setErr(''); setDone(false); setName(acc.username); setEditing(true); };
  const cancel = () => { setEditing(false); setErr(''); };
  const save = async () => {
    setErr('');
    setBusy(true);
    try {
      const res = await changeUsername(name);
      if (res.error) { setErr(res.error); return; }
      setAcc(getAccount());
      refresh();
      setEditing(false);
      setDone(true);
    } catch (e) {
      setErr('something went wrong — try again');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-2xl border border-border overflow-hidden">
      {/* username */}
      <div className="px-4 py-3.5">
        <div className="flex items-center gap-3">
          <User className="w-4 h-4 text-muted-foreground shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-[11px] text-muted-foreground lowercase">username</p>
            {!editing && <p className="text-sm font-medium truncate">{acc.username}</p>}
          </div>
          {!editing && (
            <button onClick={startEdit} disabled={left > 0} className="touch-44 w-8 h-8 rounded-full bg-muted flex items-center justify-center disabled:opacity-40" aria-label="edit username">
              <Pencil className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        {!editing && left > 0 && (
          <p className="mt-1.5 ml-7 text-[11px] text-muted-foreground lowercase">you can change it again in {formatWait(left)}</p>
        )}
        {!editing && done && left > 0 && (
          <p className="mt-1 ml-7 text-[11px] text-muted-foreground lowercase flex items-center gap-1"><Check className="w-3 h-3" /> username updated</p>
        )}
        {editing && (
          <div className="mt-2 ml-7 space-y-2">
            <input
              autoFocus
              value={name}
              onChange={(e) => { setName(e.target.value); setErr(''); }}
              onKeyDown={(e) => { if (e.key === 'Enter' && !busy) save(); if (e.key === 'Escape') cancel(); }}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              maxLength={30}
              className="w-full px-3 py-2.5 rounded-xl bg-background border border-border text-sm outline-none focus:border-foreground"
              placeholder="new username"
            />
            <p className="text-[11px] text-muted-foreground lowercase leading-snug">
              letters, numbers and symbols are all fine (no spaces). it has to be one nobody else is using, and you can only change it once every 7 days. your old username becomes free for someone else to take.
            </p>
            {(err || (preview && preview.error)) && <p className="text-[11px] text-destructive lowercase">{err || preview.error}</p>}
            <div className="flex gap-2">
              <button onClick={save} disabled={busy || !name.trim()} className="touch-44 flex-1 py-2.5 rounded-xl bg-foreground text-background text-xs font-medium lowercase disabled:opacity-50 flex items-center justify-center gap-1.5">
                {busy ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> checking…</> : 'save'}
              </button>
              <button onClick={cancel} disabled={busy} className="touch-44 w-10 py-2.5 rounded-xl bg-muted flex items-center justify-center" aria-label="cancel">
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>
      <div className="border-t border-border" />
      {/* password: hidden here; the sub-page shows it and edits it */}
      <button onClick={() => navigate('/settings/password')} className="touch-44 w-full flex items-center gap-3 px-4 py-3.5 text-left hover:bg-muted">
        <Lock className="w-4 h-4 text-muted-foreground shrink-0" />
        <div className="flex-1 min-w-0">
          <p className="text-[11px] text-muted-foreground lowercase">password</p>
          <p className="text-sm font-medium tracking-widest">••••••••</p>
        </div>
        <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
      </button>
      <div className="border-t border-border" />
      {/* is this account actually in the cloud? (needed to sign in on other devices) */}
      <div className="px-4 py-3.5">
        <button onClick={runCheck} disabled={checking} className="touch-44 w-full flex items-center gap-3 text-left disabled:opacity-60">
          <Cloud className="w-4 h-4 text-muted-foreground shrink-0" />
          <span className="flex-1 text-sm font-medium lowercase">{checking ? 'checking…' : saved ? 'already backed up' : 'check cloud connection'}</span>
          {checking && <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />}
          {!checking && saved && <Check className="w-4 h-4 text-muted-foreground" />}
        </button>
        {report && (
          <ul className="mt-2 ml-7 space-y-1">
            {report.map((l, i) => (
              <li key={i} className={'text-[11px] leading-snug break-words ' + (l.ok ? 'text-muted-foreground' : 'text-destructive')}>{l.ok ? '✓ ' : '✗ '}{l.text}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
