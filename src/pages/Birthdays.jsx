import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Search, Cake, Pencil, Plus, X } from 'lucide-react';
import { getEvents, deleteEvent } from '@/lib/store';
import {
  isBirthday, birthdaysByDay, occurrenceInYear, addBirthday, updateBirthday, skipBirthdayYear, isLeap,
} from '@/lib/birthdays';
import BirthdayModal from '@/components/BirthdayModal';
import { useTheme } from '@/lib/theme';
import { cn } from '@/lib/utils';

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const pad = (n) => String(n).padStart(2, '0');

function hexToRgba(hex, alpha) {
  const h = (hex || '#1a1a1a').replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const r = parseInt(full.slice(0, 2), 16) || 0;
  const g = parseInt(full.slice(2, 4), 16) || 0;
  const b = parseInt(full.slice(4, 6), 16) || 0;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// full-page, scrollable calendar of every birthday: days with birthdays are shaded in the accent colour and show
// how many there are. the search box finds a saved birthday and lands on its day.
export default function Birthdays() {
  const navigate = useNavigate();
  const { accent } = useTheme();
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [events, setEvents] = useState(getEvents());
  const [query, setQuery] = useState('');
  const [selectedDay, setSelectedDay] = useState(null); // 'yyyy-MM-dd' of the day sheet
  const [focusDay, setFocusDay] = useState(null); // briefly pulses after a search lands on it
  const [modal, setModal] = useState(null); // { birthday?, year, month?, day? }
  const monthRefs = useRef({});

  const refresh = () => setEvents(getEvents());
  useEffect(() => {
    const h = () => refresh();
    window.addEventListener('retrolist:synced', h);
    window.addEventListener('retrolist:data-changed', h);
    return () => { window.removeEventListener('retrolist:synced', h); window.removeEventListener('retrolist:data-changed', h); };
  }, []);

  const birthdays = useMemo(() => events.filter(isBirthday), [events]);
  const byDay = useMemo(() => birthdaysByDay(events, year), [events, year]);

  // open on this month
  useEffect(() => {
    if (year === now.getFullYear()) monthRefs.current[now.getMonth()]?.scrollIntoView({ block: 'start' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return birthdays
      .filter((b) => `${b.name} ${b.subheading || ''}`.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [query, birthdays]);

  // search result -> land on that day in the calendar
  const landOn = (b) => {
    const [, m, d] = String(b.date).split('-').map(Number);
    const ds = occurrenceInYear(b, year) || `${year}-${pad(m)}-${pad(m === 2 && d === 29 && !isLeap(year) ? 28 : d)}`;
    setQuery('');
    setFocusDay(ds);
    setTimeout(() => setFocusDay(null), 2600);
    setTimeout(() => monthRefs.current[m - 1]?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 50);
  };

  const sheetList = selectedDay ? (byDay.get(selectedDay) || []) : [];
  const sheetDate = selectedDay ? new Date(selectedDay + 'T00:00:00') : null;

  return (
    <div className="safe-top px-6 sm:px-8 pb-4 min-h-screen">
      <header className="mb-4">
        <div className="flex items-center gap-3 mb-3">
          <button onClick={() => navigate('/journal')} className="touch-44 w-10 h-10 rounded-full bg-muted flex items-center justify-center" aria-label="back to journal">
            <ChevronLeft className="w-5 h-5" />
          </button>
          <div className="flex-1 min-w-0">
            <h1 className="text-3xl font-extrabold lowercase tracking-tight">birthdays</h1>
            <p className="text-sm text-muted-foreground lowercase mt-0.5">{birthdays.length} saved</p>
          </div>
          <button onClick={() => setModal({ year, month: now.getMonth() + 1, day: now.getDate() })} className="touch-44 w-10 h-10 rounded-full bg-foreground text-background flex items-center justify-center shadow-sm" aria-label="new birthday">
            <Plus className="w-5 h-5" />
          </button>
        </div>

        {/* search */}
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="search birthdays"
            className="w-full pl-9 pr-9 py-2.5 rounded-xl bg-muted text-sm outline-none focus:ring-1 focus:ring-foreground"
          />
          {query && (
            <button onClick={() => setQuery('')} className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1" aria-label="clear search"><X className="w-4 h-4 text-muted-foreground" /></button>
          )}
        </div>
        {query.trim() && (
          <div className="mt-2 rounded-2xl border border-border overflow-hidden">
            {matches.length === 0 ? (
              <p className="text-sm text-muted-foreground lowercase text-center py-4">no birthdays found</p>
            ) : matches.map((b) => {
              const [, m, d] = String(b.date).split('-').map(Number);
              return (
                <button key={b.id} onClick={() => landOn(b)} className="touch-44 w-full text-left flex items-center gap-3 px-3 py-2.5 border-b border-border last:border-b-0 active:bg-muted">
                  <span className="w-8 h-8 rounded-full flex items-center justify-center shrink-0" style={{ backgroundColor: hexToRgba(b.color, 0.2), color: b.color }}><Cake className="w-4 h-4" /></span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-semibold lowercase truncate">{b.name}</span>
                    <span className="block text-xs text-muted-foreground lowercase truncate">{d} {MONTHS[m - 1]}{b.subheading ? ` · ${b.subheading}` : ''}</span>
                  </span>
                  <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
                </button>
              );
            })}
          </div>
        )}
      </header>

      {/* year */}
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-1.5">
          <button onClick={() => setYear(year - 1)} className="touch-44 w-8 h-8 rounded-full bg-muted flex items-center justify-center" aria-label="previous year"><ChevronLeft className="w-3.5 h-3.5" /></button>
          <span className="text-sm font-semibold w-14 text-center">{year}</span>
          <button onClick={() => setYear(year + 1)} className="touch-44 w-8 h-8 rounded-full bg-muted flex items-center justify-center" aria-label="next year"><ChevronRight className="w-3.5 h-3.5" /></button>
        </div>
        <button
          onClick={() => { setYear(now.getFullYear()); setTimeout(() => monthRefs.current[now.getMonth()]?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 50); }}
          className="touch-44 px-3 h-8 rounded-full bg-muted flex items-center justify-center text-[10px] font-medium lowercase"
        >today</button>
      </div>

      {/* every month of the year, one under the other */}
      <div className="space-y-7">
        {MONTHS.map((name, mi) => {
          const lead = new Date(year, mi, 1).getDay();
          const count = new Date(year, mi + 1, 0).getDate();
          const cells = [...Array(lead).fill(null), ...Array.from({ length: count }, (_, i) => i + 1)];
          return (
            <section key={name} ref={(el) => { monthRefs.current[mi] = el; }} className="scroll-mt-4">
              <h2 className="text-base font-bold lowercase mb-2">{name} <span className="text-muted-foreground font-medium">{year}</span></h2>
              <div className="grid grid-cols-7 gap-1 mb-1">
                {['s', 'm', 't', 'w', 't', 'f', 's'].map((d, i) => (
                  <div key={i} className="text-center text-[10px] font-medium text-muted-foreground/50 uppercase">{d}</div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {cells.map((d, i) => {
                  if (!d) return <div key={`b${i}`} />;
                  const ds = `${year}-${pad(mi + 1)}-${pad(d)}`;
                  const list = byDay.get(ds) || [];
                  const isToday = ds === `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
                  return (
                    <button
                      key={ds}
                      onClick={() => setSelectedDay(ds)}
                      className={cn(
                        'touch-44 aspect-square rounded-2xl flex flex-col items-center justify-center gap-0.5 relative overflow-hidden transition-colors',
                        list.length ? '' : 'bg-muted/50',
                        isToday && 'ring-1 ring-foreground',
                        focusDay === ds && 'ring-2 ring-foreground animate-pulse'
                      )}
                      style={list.length ? { backgroundColor: hexToRgba(accent, 0.38) } : undefined}
                      aria-label={list.length ? `${d} ${name}, ${list.length} birthday${list.length > 1 ? 's' : ''}` : `${d} ${name}`}
                    >
                      <span className="text-xs font-semibold">{d}</span>
                      {list.length > 0 && (
                        <span className="flex items-center gap-0.5 text-[9px] font-bold leading-none"><Cake className="w-2.5 h-2.5" />{list.length}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>

      {/* day sheet */}
      {selectedDay && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center" onClick={() => setSelectedDay(null)}>
          <div className="absolute inset-0 bg-background/60 backdrop-blur-sm animate-fade-in" />
          <div className="relative w-full max-w-lg max-h-[80vh] overflow-y-auto no-scrollbar bg-card rounded-t-3xl sm:rounded-3xl border border-border p-5 pb-8 animate-slide-up" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-base font-semibold lowercase">{sheetDate.getDate()} {MONTHS[sheetDate.getMonth()]} {sheetDate.getFullYear()}</h3>
              <button onClick={() => setSelectedDay(null)} className="touch-44 p-1 rounded-full" aria-label="close"><X className="w-5 h-5 text-muted-foreground" /></button>
            </div>
            {sheetList.length > 0 ? (
              <div className="space-y-1.5">
                {sheetList.map((b) => (
                  <button
                    key={b.id}
                    onClick={() => { setSelectedDay(null); setModal({ birthday: b, year: b.occurrenceYear }); }}
                    className="w-full text-left flex items-center gap-2 p-3 rounded-2xl border border-border active:scale-[0.98] transition-transform"
                    style={{ borderLeftWidth: '3px', borderLeftColor: b.color }}
                  >
                    <Cake className="w-4 h-4 text-muted-foreground shrink-0" />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold lowercase truncate">{b.displayName}</p>
                      {b.subheading && <p className="text-xs text-muted-foreground lowercase">{b.subheading}</p>}
                    </div>
                    <Pencil className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-center text-xs text-muted-foreground/60 lowercase py-3">no birthdays on this day</p>
            )}
            <button
              onClick={() => { const d = sheetDate; setSelectedDay(null); setModal({ year, month: d.getMonth() + 1, day: d.getDate() }); }}
              className="touch-44 w-full mt-3 flex items-center justify-center gap-2 py-3 rounded-2xl border-2 border-dashed border-border text-sm font-medium lowercase text-muted-foreground"
            >
              <Plus className="w-4 h-4" /> new birthday on this day
            </button>
          </div>
        </div>
      )}

      <BirthdayModal
        open={!!modal}
        birthday={modal?.birthday}
        occurrenceYear={modal?.year}
        presetMonth={modal?.month}
        presetDay={modal?.day}
        onClose={() => setModal(null)}
        onSave={(data) => {
          if (modal?.birthday) updateBirthday(modal.birthday.id, data); else addBirthday(data);
          setModal(null); refresh();
        }}
        onDelete={(scope) => {
          if (scope === 'all') deleteEvent(modal.birthday.id); else skipBirthdayYear(modal.birthday.id, modal.year);
          setModal(null); refresh();
        }}
      />
    </div>
  );
}
