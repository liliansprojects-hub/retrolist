import React, { useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Check, X } from 'lucide-react';
import { COLORS, getSettings, saveSettings } from '@/lib/store';
import { cn } from '@/lib/utils';

// ── colour maths ──
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
function hslToHex(h, s, l) { // h 0-360, s/l 0-1
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return '#' + [f(0), f(8), f(4)].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
}
function hexToHsl(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  return { h, s, l };
}
const isHex = (v) => /^#[0-9a-f]{6}$/i.test(v || '');

// the rainbow: hue runs left → right, light at the top, dark at the bottom (pure colours in the middle)
const RAINBOW = {
  backgroundImage: 'linear-gradient(to bottom, #fff 0%, rgba(255,255,255,0) 50%, rgba(0,0,0,0) 50%, #000 100%), linear-gradient(to right, #f00 0%, #ff0 17%, #0f0 33%, #0ff 50%, #00f 67%, #f0f 83%, #f00 100%)',
};
const GREYS = { backgroundImage: 'linear-gradient(to right, #fff, #000)' };

// popup: drag anywhere on the rainbow (or the grey strip) to try shades, then confirm
function ColourPopup({ initial, onConfirm, onCancel }) {
  const start = hexToHsl(initial);
  const [pos, setPos] = useState(start && start.s >= 0.15 ? { x: start.h / 360, y: 1 - start.l } : null);
  const [grey, setGrey] = useState(start && start.s < 0.15 ? 1 - start.l : null);
  const [hex, setHex] = useState(isHex(initial) ? initial.toLowerCase() : '#3b82f6');
  const [hexText, setHexText] = useState(isHex(initial) ? initial.toLowerCase() : '#3b82f6');
  const dragging = useRef(null);

  const apply = (next) => { setHex(next); setHexText(next); };
  const fromPalette = (e, el) => {
    const r = el.getBoundingClientRect();
    const x = clamp((e.clientX - r.left) / r.width, 0, 1);
    const y = clamp((e.clientY - r.top) / r.height, 0, 1);
    setPos({ x, y }); setGrey(null);
    apply(hslToHex(x * 360, 1, 1 - y));
  };
  const fromGrey = (e, el) => {
    const r = el.getBoundingClientRect();
    const t = clamp((e.clientX - r.left) / r.width, 0, 1);
    setGrey(t); setPos(null);
    apply(hslToHex(0, 0, 1 - t));
  };
  const handlers = (fn) => ({
    onPointerDown: (e) => { dragging.current = true; e.currentTarget.setPointerCapture(e.pointerId); fn(e, e.currentTarget); },
    onPointerMove: (e) => { if (dragging.current) fn(e, e.currentTarget); },
    onPointerUp: () => { dragging.current = false; },
    onPointerCancel: () => { dragging.current = false; },
  });

  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center" onClick={(e) => { e.stopPropagation(); onCancel(); }}>
      <div className="absolute inset-0 bg-background/60 backdrop-blur-sm animate-fade-in" />
      <div className="relative w-full max-w-sm bg-card rounded-t-3xl sm:rounded-3xl border border-border p-5 pb-7 animate-slide-up" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-base font-semibold lowercase">pick a shade</h3>
          <button onClick={onCancel} className="touch-44 p-1 rounded-full" aria-label="close"><X className="w-5 h-5 text-muted-foreground" /></button>
        </div>

        <div className="relative w-full h-56 rounded-2xl border border-border cursor-crosshair select-none" style={{ ...RAINBOW, touchAction: 'none' }} {...handlers(fromPalette)}>
          {pos && (
            <span className="absolute w-7 h-7 -ml-3.5 -mt-3.5 rounded-full border-[3px] border-white shadow-[0_0_0_1px_rgba(0,0,0,0.35),0_2px_6px_rgba(0,0,0,0.4)] pointer-events-none" style={{ left: `${pos.x * 100}%`, top: `${pos.y * 100}%`, backgroundColor: hex }} />
          )}
        </div>
        <div className="relative w-full h-6 mt-3 rounded-full border border-border cursor-pointer select-none" style={{ ...GREYS, touchAction: 'none' }} {...handlers(fromGrey)}>
          {grey !== null && (
            <span className="absolute top-1/2 w-7 h-7 -ml-3.5 -mt-3.5 rounded-full border-[3px] border-white shadow-[0_0_0_1px_rgba(0,0,0,0.35),0_2px_6px_rgba(0,0,0,0.4)] pointer-events-none" style={{ left: `${grey * 100}%`, backgroundColor: hex }} />
          )}
        </div>

        <div className="flex items-center gap-3 mt-4">
          <span className="w-11 h-11 rounded-full border-2 border-border shrink-0" style={{ backgroundColor: hex }} />
          <input
            value={hexText}
            onChange={(e) => {
              let v = e.target.value.trim();
              if (v && v[0] !== '#') v = '#' + v;
              setHexText(v);
              if (isHex(v)) {
                setHex(v.toLowerCase());
                const h = hexToHsl(v);
                if (h.s >= 0.15) { setPos({ x: h.h / 360, y: 1 - h.l }); setGrey(null); } else { setGrey(1 - h.l); setPos(null); }
              }
            }}
            maxLength={7}
            className="flex-1 min-w-0 px-3 py-2.5 rounded-xl bg-background border border-border text-sm lowercase outline-none focus:border-foreground"
            aria-label="hex colour"
          />
        </div>

        <div className="flex gap-2 mt-4">
          <button onClick={onCancel} className="touch-44 flex-1 py-3 rounded-2xl bg-muted text-muted-foreground text-sm font-medium lowercase">cancel</button>
          <button onClick={() => onConfirm(hex)} className="touch-44 flex-1 py-3 rounded-2xl bg-foreground text-background text-sm font-medium lowercase">confirm shade</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// palette: optional replacement for the preset swatches. validate(hex) -> bool: when given, swatches in "my colours"
// that fail it are hidden and a custom shade that fails it is refused with invalidMessage.
export default function ColorPicker({ value, onChange, label = 'colour', palette: paletteProp, validate, invalidMessage = 'that colour won’t work here' }) {
  const [showAll, setShowAll] = useState(false);
  const [popup, setPopup] = useState(false);

  const all = paletteProp || COLORS;
  const palette = showAll ? all : all.slice(0, 36);
  const [err, setErr] = useState('');
  const isCustom = !!value && !all.includes(value);

  // "my colours": every custom shade you confirm is kept (exact hex) so it can be picked again anywhere
  const [mine, setMine] = useState(() => getSettings().myColours || []);
  const [editMine, setEditMine] = useState(false);
  const remember = (hex) => {
    const h = hex.toLowerCase();
    if (COLORS.some((c) => c.toLowerCase() === h)) return; // already a preset
    const next = [h, ...(getSettings().myColours || []).filter((c) => c !== h)].slice(0, 54);
    saveSettings({ myColours: next });
    setMine(next);
  };
  const shownMine = validate ? mine.filter((c) => validate(c)) : mine;
  const forget = (hex) => {
    const next = (getSettings().myColours || []).filter((c) => c !== hex);
    saveSettings({ myColours: next });
    setMine(next);
    if (!next.length) setEditMine(false);
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-medium text-muted-foreground lowercase">{label}</span>
        {all.length > 36 && (
          <button
            onClick={() => setShowAll(!showAll)}
            className="text-xs text-muted-foreground lowercase underline"
          >
            {showAll ? 'less' : 'more'}
          </button>
        )}
      </div>
      <div className="grid grid-cols-9 gap-2">
        {palette.map((c) => (
          <button
            key={c}
            onClick={() => { setErr(''); onChange(c); }}
            className={cn(
              'w-8 h-8 rounded-full border-2 transition-transform active:scale-90 icon-no-select',
              value === c ? 'border-foreground scale-110' : 'border-transparent'
            )}
            style={{ backgroundColor: c }}
          >
            {value === c && (
              <Check
                className="w-3.5 h-3.5 mx-auto"
                style={{ color: parseInt(c.slice(1, 3), 16) > 180 ? '#000' : '#fff' }}
              />
            )}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-3 mt-3">
        <button
          onClick={() => setPopup(true)}
          className="touch-44 relative w-11 h-11 rounded-full border-2 border-border overflow-hidden flex items-center justify-center"
          style={{ background: 'conic-gradient(red, yellow, lime, cyan, blue, magenta, red)' }}
          aria-label="open colour palette"
        >
          <span className="text-xs font-bold text-white drop-shadow">+</span>
        </button>
        <span className="text-xs text-muted-foreground lowercase">custom colour</span>
        {isCustom && <span className="w-6 h-6 rounded-full border-2 border-foreground" style={{ backgroundColor: value }} />}
      </div>
      {err && <p className="mt-2 text-[11px] text-destructive lowercase">{err}</p>}
      {shownMine.length > 0 && (
        <div className="mt-3">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium text-muted-foreground lowercase">my colours</span>
            <button onClick={() => setEditMine(!editMine)} className="text-xs text-muted-foreground lowercase underline">{editMine ? 'done' : 'edit'}</button>
          </div>
          <div className="grid grid-cols-9 gap-2">
            {shownMine.map((c) => (
              <div key={c} className="relative w-8 h-8">
                <button
                  onClick={() => (editMine ? forget(c) : onChange(c))}
                  className={cn(
                    'w-8 h-8 rounded-full border-2 transition-transform active:scale-90 icon-no-select',
                    value?.toLowerCase() === c ? 'border-foreground scale-110' : 'border-transparent'
                  )}
                  style={{ backgroundColor: c }}
                  aria-label={editMine ? `remove ${c}` : `use ${c}`}
                >
                  {editMine ? (
                    <X className="w-3.5 h-3.5 mx-auto" style={{ color: parseInt(c.slice(1, 3), 16) > 180 ? '#000' : '#fff' }} />
                  ) : value?.toLowerCase() === c ? (
                    <Check className="w-3.5 h-3.5 mx-auto" style={{ color: parseInt(c.slice(1, 3), 16) > 180 ? '#000' : '#fff' }} />
                  ) : null}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
      {popup && (
        <ColourPopup
          initial={value}
          onCancel={() => setPopup(false)}
          onConfirm={(hex) => {
            if (validate && !validate(hex)) { setErr(invalidMessage); setPopup(false); return; }
            setErr(''); remember(hex); onChange(hex); setPopup(false);
          }}
        />
      )}
    </div>
  );
}
