import React, { useState, useEffect } from 'react';
import { X, Trash2, RotateCcw } from 'lucide-react';
import ColorPicker from './ColorPicker';
import ImageUpload from './ImageUpload';
import { LIST_TYPES, BLOCK_SIZES } from '@/lib/store';

export default function FolderEditModal({ open, onClose, onSave, onDelete, folder, defaultType, defaultParentId }) {
  const [name, setName] = useState('');
  const [type, setType] = useState('list');
  const [color, setColor] = useState('#f4f4f5');
  const [cover, setCover] = useState(null);
  const [emoji, setEmoji] = useState('');
  const [size, setSize] = useState('portrait');
  const [subtitle, setSubtitle] = useState('');
  const [body, setBody] = useState('');
  const [resetSize, setResetSize] = useState(false); // staged: applied when "save" is pressed

  useEffect(() => {
    if (open) {
      const label = LIST_TYPES[folder?.type || defaultType]?.label || 'folder';
      setName(folder?.name || ('new ' + label));
      setType(folder?.type || defaultType || 'list');
      setColor(folder?.color || '#f4f4f5');
      setCover(folder?.cover || null);
      setEmoji(folder?.emoji || '');
      setSize(folder?.size || 'portrait');
      setSubtitle(folder?.subtitle || '');
      setBody(folder?.body || '');
      setResetSize(false);
    }
  }, [open, folder, defaultType]);

  if (!open) return null;

  const sz = BLOCK_SIZES.find((s) => s.id === (size || 'portrait')) || BLOCK_SIZES[1];
  const [aw, ah] = sz.ratio.split('/').map((n) => Number(n.trim()));
  // the cover cropper follows the block's real shape: a dragged custom size if it's staying, else the chosen option
  const keepsCustomSize = !!folder && folder.w != null && folder.h != null && !resetSize;
  const coverAspect = keepsCustomSize ? folder.w / folder.h : aw / ah;
  // a block counts as resized once it has a dragged width/height of its own (the size options below are ignored then)
  const isResized = !!folder && (folder.w != null || folder.h != null);
  // picking a shape option also drops any dragged / older custom shape, otherwise it would have no visible effect
  const hasCustomShape = !!folder && (folder.w != null || folder.h != null || folder.aspect != null || folder.span === 2);

  const handleSave = () => {
    if (!name.trim()) return;
    onSave({ name: name.trim(), type, color, cover, emoji: emoji.trim(), size, subtitle: subtitle.trim(), ...(resetSize ? { w: null, h: null, aspect: null, span: null } : {}), ...(type === 'note' ? { body } : {}), ...(defaultParentId && !folder ? { parent_id: defaultParentId } : {}) });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center" onClick={onClose}>
      <div className="absolute inset-0 bg-background/60 backdrop-blur-sm animate-fade-in" />
      <div
        className="relative w-full max-w-lg max-h-[85vh] overflow-y-auto no-scrollbar bg-card rounded-t-3xl sm:rounded-3xl border border-border p-5 pb-8 animate-slide-up"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base font-semibold lowercase">{folder ? ('edit ' + (LIST_TYPES[folder.type]?.label || 'folder')) : ('new ' + (LIST_TYPES[defaultType]?.label || 'folder'))}</h3>
          <div className="flex items-center gap-1">
            {folder && onDelete && (
              <button onClick={() => { onDelete(); }} className="touch-44 p-1 rounded-full text-destructive">
                <Trash2 className="w-4 h-4" />
              </button>
            )}
            <button onClick={onClose} className="touch-44 p-1 rounded-full">
              <X className="w-5 h-5 text-muted-foreground" />
            </button>
          </div>
        </div>

        <div className="space-y-4">
          <div>
            <label className="text-xs font-medium text-muted-foreground lowercase block mb-1.5">name</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="folder name"
              autoFocus
              className="w-full px-3 py-2.5 rounded-xl bg-background border border-border text-sm outline-none focus:border-foreground"
            />
          </div>

          <div>
            <label className="text-xs font-medium text-muted-foreground lowercase block mb-1.5">subheading</label>
            <input
              value={subtitle}
              onChange={(e) => setSubtitle(e.target.value)}
              placeholder="add a subheading…"
              className="w-full px-3 py-2.5 rounded-xl bg-background border border-border text-sm outline-none focus:border-foreground"
            />
          </div>

          {type === 'note' && (
            <div>
              <label className="text-xs font-medium text-muted-foreground lowercase block mb-1.5">note</label>
              <textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="write your note…"
                rows={6}
                className="w-full px-3 py-2.5 rounded-xl bg-background border border-border text-sm outline-none focus:border-foreground resize-none selectable"
              />
            </div>
          )}

          <div>
            <label className="text-xs font-medium text-muted-foreground lowercase block mb-1.5">type</label>
            <div className="flex flex-wrap gap-2">
              {Object.entries(LIST_TYPES).map(([key, cfg]) => (
                <button
                  key={key}
                  onClick={() => setType(key)}
                  className={`px-3 py-1.5 rounded-full text-xs font-medium lowercase transition-colors ${
                    type === key ? 'bg-foreground text-background' : 'bg-muted text-muted-foreground'
                  }`}
                >
                  {cfg.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-medium text-muted-foreground lowercase">size</label>
              {isResized && (
                <button
                  onClick={() => setResetSize((r) => !r)}
                  className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] lowercase transition-colors ${resetSize ? 'bg-foreground text-background' : 'bg-muted text-muted-foreground'}`}
                  aria-label="revert to default size"
                  title="revert to default size"
                >
                  <RotateCcw className="w-3 h-3" /> default
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {BLOCK_SIZES.map((s) => {
                const [aw, ah] = s.ratio.split('/').map((n) => Number(n.trim()));
                const max = 26;
                const pw = aw >= ah ? max : Math.round(max * (aw / ah));
                const ph = ah >= aw ? max : Math.round(max * (ah / aw));
                return (
                  <button
                    key={s.id}
                    onClick={() => { setSize(s.id); if (hasCustomShape) setResetSize(true); }}
                    className={`flex flex-col items-center gap-1 px-2.5 py-2 rounded-xl border transition-colors ${size === s.id ? 'border-foreground bg-foreground/5' : 'border-border bg-muted'}`}
                  >
                    <span
                      className={`block rounded-sm ${size === s.id ? 'bg-foreground' : 'bg-muted-foreground/60'}`}
                      style={{ width: pw, height: ph }}
                    />
                    <span className={`text-[10px] font-medium lowercase ${size === s.id ? 'text-foreground' : 'text-muted-foreground'}`}>{s.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <ImageUpload value={cover} onChange={setCover} label="cover photo" aspect={coverAspect} maxSize={2000} quality={0.9} className="" />

          <div>
            <label className="text-xs font-medium text-muted-foreground lowercase block mb-1.5">emoji (optional)</label>
            <input
              value={emoji}
              onChange={(e) => setEmoji(e.target.value.slice(0, 2))}
              placeholder="✨"
              className="w-full px-3 py-2.5 rounded-xl bg-background border border-border text-sm outline-none focus:border-foreground"
            />
          </div>

          <ColorPicker value={color} onChange={setColor} label="folder colour" />
        </div>

        <p className="text-[10px] text-muted-foreground/60 lowercase text-center mt-5">
          created {new Date(folder?.created_date || Date.now()).toLocaleString()}
        </p>
        <div className="flex gap-2 mt-3">
          <button
            onClick={onClose}
            className="touch-44 flex-1 py-3 rounded-2xl bg-muted text-muted-foreground text-sm font-medium lowercase"
          >
            cancel
          </button>
          <button
            onClick={handleSave}
            disabled={!name.trim()}
            className="touch-44 flex-1 py-3 rounded-2xl bg-foreground text-background text-sm font-medium lowercase disabled:opacity-40"
          >
            {folder ? 'save' : 'create'}
          </button>
        </div>
      </div>
    </div>
  );
}