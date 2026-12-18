import React, { useState } from 'react';
import { ChevronLeft, Plus, X } from 'lucide-react';
import { cn } from '@/lib/utils';

// "plan a route" sheet: pick two (or more) pins, each from your collections, and the map shows only those
// pins with the fastest road route joining them. temporary — nothing here is saved.
const MAX_STOPS = 8;
const LABELS = ['from', 'to'];
const labelFor = (i) => LABELS[i] || `stop ${i + 1}`;

export default function RoutePlanner({ folders, initialStops, hasRoute, onStart, onClear, onClose }) {
  const [stops, setStops] = useState(() => (initialStops && initialStops.length >= 2 ? initialStops : ['', '']));
  const [optimise, setOptimise] = useState(true);

  // only pins that are actually on the map can be routed
  const hasCoords = (p) => p.lat != null && p.lng != null && p.lat !== '' && p.lng !== '' && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng));
  const groups = folders
    .map((f) => ({ id: f.id, name: f.name, places: (f.places || []).filter(hasCoords) }))
    .filter((g) => g.places.length);
  const total = groups.reduce((n, g) => n + g.places.length, 0);

  const set = (i, v) => setStops((s) => s.map((x, j) => (j === i ? v : x)));
  const remove = (i) => setStops((s) => s.filter((_, j) => j !== i));
  const add = () => setStops((s) => (s.length < MAX_STOPS ? [...s, ''] : s));
  const chosen = stops.filter(Boolean);
  const ready = chosen.length >= 2;

  return (
    <div className="fixed inset-0 z-[1000] flex items-end sm:items-center justify-center" onClick={onClose}>
      <div className="absolute inset-0 bg-background/60 backdrop-blur-sm animate-fade-in" />
      <div className="relative w-full max-w-lg max-h-[85vh] overflow-y-auto no-scrollbar bg-card rounded-t-3xl sm:rounded-3xl border border-border p-5 pb-8 animate-slide-up shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <button onClick={onClose} className="touch-44 flex items-center gap-1 text-xs font-medium lowercase text-muted-foreground">
            <ChevronLeft className="w-4 h-4" /> back
          </button>
          <h3 className="text-sm font-semibold lowercase">plan a route</h3>
          <span className="w-12" />
        </div>

        {total < 2 ? (
          <p className="text-sm text-muted-foreground lowercase text-center py-8">you need at least two pins on the map to plan a route</p>
        ) : (
          <>
            <p className="text-[11px] text-muted-foreground lowercase mb-3 leading-snug">
              pick a pin from your collections for each stop. the map will show just these pins, joined by the fastest route. this is temporary — it clears when you refresh.
            </p>
            <div className="space-y-2.5">
              {stops.map((val, i) => (
                <div key={i} className="flex items-center gap-2">
                  <span className="w-5 h-5 shrink-0 rounded-full bg-foreground text-background text-[10px] font-bold flex items-center justify-center">{i + 1}</span>
                  <div className="flex-1 min-w-0">
                    <label className="block text-[10px] font-medium text-muted-foreground lowercase mb-0.5">{labelFor(i)}</label>
                    <select
                      value={val}
                      onChange={(e) => set(i, e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl bg-background border border-border text-sm outline-none focus:border-foreground lowercase"
                    >
                      <option value="">choose a pin…</option>
                      {groups.map((g) => (
                        <optgroup key={g.id} label={g.name}>
                          {g.places.map((p) => (
                            <option key={p.id} value={p.id} disabled={stops.some((s, j) => j !== i && s === p.id)}>{p.name || 'unnamed place'}</option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </div>
                  {stops.length > 2 ? (
                    <button onClick={() => remove(i)} className="touch-44 w-8 h-8 mt-4 shrink-0 rounded-full bg-muted flex items-center justify-center" aria-label={`remove stop ${i + 1}`}>
                      <X className="w-3.5 h-3.5" />
                    </button>
                  ) : <span className="w-8 shrink-0" />}
                </div>
              ))}
            </div>

            {stops.length < MAX_STOPS && (
              <button onClick={add} className="touch-44 mt-3 flex items-center gap-1.5 text-xs font-medium lowercase text-muted-foreground">
                <Plus className="w-3.5 h-3.5" /> add another stop
              </button>
            )}

            {chosen.length >= 3 && (
              <label className="mt-3 flex items-start gap-2 text-[11px] text-muted-foreground lowercase leading-snug cursor-pointer">
                <input type="checkbox" checked={optimise} onChange={(e) => setOptimise(e.target.checked)} className="mt-0.5" />
                <span>fastest order — keeps the first and last as start and end and re-orders the stops between them</span>
              </label>
            )}

            <button
              onClick={() => onStart(chosen, optimise)}
              disabled={!ready}
              className={cn('touch-44 w-full mt-5 py-3 rounded-2xl text-sm font-medium lowercase', ready ? 'bg-foreground text-background' : 'bg-muted text-muted-foreground')}
            >
              show route
            </button>
            {hasRoute && (
              <button onClick={onClear} className="touch-44 w-full mt-2 py-2.5 rounded-2xl text-xs font-medium lowercase text-muted-foreground bg-muted">
                clear route and show all pins
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
