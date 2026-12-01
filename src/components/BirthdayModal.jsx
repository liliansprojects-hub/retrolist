import React, { useState, useEffect } from 'react';
import { X, Trash2, Cake } from 'lucide-react';
import ColorPicker from '@/components/ColorPicker';
import { BIRTHDAY_COLOR, daysInMonth, birthdayTitle } from '@/lib/birthdays';

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const inputCls = 'w-full px-3 py-2.5 rounded-xl bg-background border border-border text-sm outline-none focus:border-foreground';

// add a birthday, or edit one. when editing, the bin deletes only the year being looked at; a separate
// button (with a second tap to confirm) deletes the birthday for every year.
export default function BirthdayModal({ open, onClose, onSave, onDelete, birthday, occurrenceYear, presetMonth, presetDay }) {
  const editing = !!birthday;
  const thisYear = new Date().getFullYear();
  const showYear = occurrenceYear || thisYear;
  const [name, setName] = useState('');
  const [subheading, setSubheading] = useState('');
  const [day, setDay] = useState(1);
  const [month, setMonth] = useState(1);
  const [year, setYear] = useState('');
  const [color, setColor] = useState(BIRTHDAY_COLOR);
  const [confirmAll, setConfirmAll] = useState(false);

  useEffect(() => {
    setConfirmAll(false);
    if (!open) return;
    if (birthday) {
      const [, m, d] = String(birthday.date).split('-').map(Number);
      setName(birthday.name || ''); setSubheading(birthday.subheading || '');
      setMonth(m); setDay(d); setYear(birthday.birthYear ? String(birthday.birthYear) : '');
      setColor(birthday.color || BIRTHDAY_COLOR);
    } else {
      setName(''); setSubheading(''); setYear(''); setColor(BIRTHDAY_COLOR);
      setMonth(presetMonth || new Date().getMonth() + 1); setDay(presetDay || new Date().getDate());
    }
  }, [open, birthday, presetMonth, presetDay]);

  if (!open) return null;

  const yearNum = /^\d{4}$/.test(year) ? Number(year) : null;
  const yearBad = year !== '' && (!yearNum || yearNum < 1900 || yearNum > thisYear);
  const maxDay = daysInMonth(month, yearNum);
  const dayBad = day > maxDay;
  const canSave = name.trim() && !yearBad && !dayBad;

  // how it will read on the calendar
  const preview = name.trim()
    ? birthdayTitle({ name, birthYear: yearNum }, Math.max(showYear, (yearNum || 0) + 1))
    : '';

  const save = () => {
    if (!canSave) return;
    onSave({ name, subheading, month, day, year: yearNum, color });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center" onClick={onClose}>
      <div className="absolute inset-0 bg-background/60 backdrop-blur-sm animate-fade-in" />
      <div className="relative w-full max-w-lg max-h-[88vh] overflow-y-auto no-scrollbar bg-card rounded-t-3xl sm:rounded-3xl border border-border p-5 pb-8 animate-slide-up" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base font-semibold lowercase flex items-center gap-2"><Cake className="w-4 h-4" /> {editing ? 'edit birthday' : 'new birthday'}</h3>
          <button onClick={onClose} className="touch-44 p-1 rounded-full" aria-label="close"><X className="w-5 h-5 text-muted-foreground" /></button>
        </div>

        <div className="space-y-3">
          <input autoFocus={!editing} value={name} onChange={(e) => setName(e.target.value)} placeholder="name" className={inputCls} />
          <input value={subheading} onChange={(e) => setSubheading(e.target.value)} placeholder="subheading (e.g. cousin, uni friend)" className={inputCls} />

          <div>
            <label className="text-xs font-medium text-muted-foreground lowercase block mb-1.5">birthday</label>
            <div className="grid grid-cols-[1fr_1.6fr_1.2fr] gap-2">
              <select value={day} onChange={(e) => setDay(Number(e.target.value))} aria-label="day" className={inputCls}>
                {Array.from({ length: 31 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
              </select>
              <select value={month} onChange={(e) => setMonth(Number(e.target.value))} aria-label="month" className={inputCls + ' lowercase'}>
                {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
              </select>
              <input value={year} onChange={(e) => setYear(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" placeholder="year" aria-label="birth year" className={inputCls} />
            </div>
            {dayBad && <p className="text-xs text-destructive lowercase mt-1.5">that month only has {maxDay} days</p>}
            {yearBad && <p className="text-xs text-destructive lowercase mt-1.5">enter a year between 1900 and {thisYear}, or leave it empty</p>}
            {!dayBad && !yearBad && preview && (
              <p className="text-xs text-muted-foreground lowercase mt-1.5">shows as “{preview}”{yearNum ? '' : ' — add the birth year to show their age'}</p>
            )}
          </div>

          <ColorPicker value={color} onChange={setColor} label="colour" />
        </div>

        <div className="flex gap-2 mt-5">
          {editing && onDelete && (
            <button onClick={() => onDelete('one')} className="touch-44 w-12 shrink-0 rounded-2xl bg-muted text-destructive flex items-center justify-center" aria-label="delete this year's birthday only">
              <Trash2 className="w-4 h-4" />
            </button>
          )}
          <button onClick={onClose} className="touch-44 flex-1 py-3 rounded-2xl bg-muted text-muted-foreground text-sm font-medium lowercase">cancel</button>
          <button onClick={save} disabled={!canSave} className="touch-44 flex-1 py-3 rounded-2xl bg-foreground text-background text-sm font-medium lowercase disabled:opacity-40">
            {editing ? 'save' : 'add birthday'}
          </button>
        </div>

        {editing && onDelete && (
          <>
            <p className="text-[11px] text-muted-foreground lowercase text-center mt-3">the bin removes only {showYear}'s birthday — it still shows in other years</p>
            <button
              onClick={() => { if (confirmAll) onDelete('all'); else setConfirmAll(true); }}
              className={confirmAll
                ? 'touch-44 w-full mt-2 py-3 rounded-2xl bg-destructive text-destructive-foreground text-sm font-medium lowercase'
                : 'touch-44 w-full mt-2 py-3 rounded-2xl border border-destructive/40 text-destructive text-sm font-medium lowercase'}
            >
              {confirmAll ? 'tap again to delete this birthday for good' : 'delete this birthday for all years'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
