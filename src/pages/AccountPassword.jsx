import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, Eye, EyeOff, Loader2, Check } from 'lucide-react';
import { getAccount } from '@/lib/localAuth';
import { changePassword, MIN_PASSWORD } from '@/lib/accountOps';

// settings > my account > password. no need to enter the current password to look at it — you're already
// signed in. tap the eye to reveal it; set a new one below (typed twice).
export default function AccountPassword() {
  const navigate = useNavigate();
  const [acc, setAcc] = useState(getAccount());
  const [shown, setShown] = useState(false);
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState(false);

  const save = async (e) => {
    e.preventDefault();
    setErr('');
    setSaved(false);
    setBusy(true);
    try {
      const res = await changePassword(pw, confirm);
      if (res.error) { setErr(res.error); return; }
      setAcc(getAccount());
      setPw('');
      setConfirm('');
      setShown(false);
      setSaved(true);
    } catch (e2) {
      setErr('something went wrong — try again');
    } finally {
      setBusy(false);
    }
  };

  const hasCopy = !!(acc && acc.pw);

  return (
    <div className="safe-top px-6 sm:px-8 pb-4 min-h-screen">
      <header className="mb-6">
        <button onClick={() => navigate('/settings')} className="touch-44 flex items-center gap-1 text-xs font-medium lowercase text-muted-foreground mb-2">
          <ChevronLeft className="w-4 h-4" /> settings
        </button>
        <h1 className="text-3xl font-extrabold lowercase tracking-tight">password</h1>
        <p className="text-sm text-muted-foreground lowercase mt-0.5">{acc ? acc.username : ''}</p>
      </header>

      <section className="mb-6">
        <h2 className="text-xs font-semibold text-muted-foreground uppercase mb-3">your password</h2>
        <div className="rounded-2xl border border-border p-4">
          <div className="flex items-center gap-3">
            <p className="flex-1 min-w-0 text-base font-medium break-all select-all">
              {hasCopy ? (shown ? acc.pw : '••••••••') : '••••••••'}
            </p>
            {hasCopy && (
              <button onClick={() => setShown((s) => !s)} className="touch-44 w-9 h-9 rounded-full bg-muted flex items-center justify-center shrink-0" aria-label={shown ? 'hide password' : 'show password'}>
                {shown ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            )}
          </div>
          {!hasCopy && (
            <p className="mt-2 text-[11px] text-muted-foreground lowercase leading-snug">
              this device doesn’t have a copy of your password yet — it was set before this feature. it will appear here the next time you sign in, or as soon as you set a new password below.
            </p>
          )}
        </div>
      </section>

      <section className="mb-6">
        <h2 className="text-xs font-semibold text-muted-foreground uppercase mb-3">change password</h2>
        <form onSubmit={save} className="rounded-2xl border border-border p-4 space-y-3">
          <div className="relative">
            <input
              type={showNew ? 'text' : 'password'}
              value={pw}
              onChange={(e) => { setPw(e.target.value); setErr(''); setSaved(false); }}
              placeholder="new password"
              autoComplete="new-password"
              className="w-full pl-3 pr-10 py-2.5 rounded-xl bg-background border border-border text-sm outline-none focus:border-foreground"
            />
            <button type="button" onClick={() => setShowNew((s) => !s)} className="absolute right-1 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-muted-foreground" aria-label={showNew ? 'hide' : 'show'}>
              {showNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          <input
            type={showNew ? 'text' : 'password'}
            value={confirm}
            onChange={(e) => { setConfirm(e.target.value); setErr(''); setSaved(false); }}
            placeholder="type it again to confirm"
            autoComplete="new-password"
            className="w-full px-3 py-2.5 rounded-xl bg-background border border-border text-sm outline-none focus:border-foreground"
          />
          <p className="text-[11px] text-muted-foreground lowercase leading-snug">at least {MIN_PASSWORD} characters. it can be the same as someone else’s. other devices will need to sign in again with the new password.</p>
          {err && <p className="text-[11px] text-destructive lowercase">{err}</p>}
          {saved && <p className="text-[11px] text-muted-foreground lowercase flex items-center gap-1"><Check className="w-3 h-3" /> password updated</p>}
          <button type="submit" disabled={busy || !pw || !confirm} className="touch-44 w-full py-3 rounded-2xl bg-foreground text-background text-sm font-medium lowercase disabled:opacity-50 flex items-center justify-center gap-2">
            {busy ? <><Loader2 className="w-4 h-4 animate-spin" /> saving…</> : 'save password'}
          </button>
        </form>
      </section>
    </div>
  );
}
