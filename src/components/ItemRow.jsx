import React from 'react';
import { Check, ChevronRight, Paperclip, Bell } from 'lucide-react';
import { cn } from '@/lib/utils';
import { kindInfo, metaFor, showsIcon } from '@/lib/itemKinds';

function readableText(hex) {
  if (!hex || hex[0] !== '#') return undefined;
  const c = hex.length === 4 ? hex.slice(1).split('').map((x) => x + x).join('') : hex.slice(1);
  const r = parseInt(c.slice(0, 2), 16);
  const g = parseInt(c.slice(2, 4), 16);
  const b = parseInt(c.slice(4, 6), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.6 ? '#1a1a1a' : '#fff';
}

// compact item row: vertically centred, meta line sits just under the title,
// optional todo/checklist toggle, paperclip count, chevron to the editor.
// colour styles: full = solid colour fill; tip (l)/(r) = a 1/6-width rounded
// bar on one side with a semicircular inner edge (like "(" / ")").
export default function ItemRow({ item, folderType, onUpdate, onOpen }) {
  const info = kindInfo(item, folderType === 'reminder' ? 'todo' : folderType);
  const kind = info.kind;
  const KindIcon = info.icon;
  const isTodo = kind === 'todo';
  const isChecklist = kind === 'checklist';
  const mediaCount = (item.media?.length || 0) + (item.photo ? 1 : 0);

  const toggle = () => { if (isTodo || isChecklist) onUpdate(item.id, { done: !item.done }); };

  const hasColor = !!item.color;
  const isFull = hasColor && item.style === 'full';
  const tipLeft = hasColor && item.style === 'tip-left';
  const tipRight = hasColor && item.style === 'tip-right';
  const contentColor = isFull ? readableText(item.color) : undefined;

  const textClass = cn(
    'w-full text-sm bg-transparent outline-none selectable min-w-0',
    isTodo && item.done && 'line-through text-muted-foreground',
    isChecklist && item.done && 'text-muted-foreground'
  );

  const meta = metaFor(item, folderType === 'reminder' ? 'todo' : folderType);

  // "short" compresses the row (less padding, smaller meta text) but keeps the subheading in the preview.
  const short = item.itemHeight === 'short';
  // short still shows the subheading/meta line (just tighter): smaller padding, no fixed min-height beyond the
  // title + one small line
  const padY = short ? 'py-1.5' : 'py-4';
  const minH = short ? 'min-h-[44px]' : 'min-h-[72px]';

  // the tip is a thick coloured edge on the rounded card (same as a journal entry), so it curves with the corner
  const bg = {
    ...(isFull ? { backgroundColor: item.color + 'D9' } : {}),
    ...(tipLeft ? { borderLeftWidth: '4px', borderLeftColor: item.color } : {}),
    ...(tipRight ? { borderRightWidth: '4px', borderRightColor: item.color } : {}),
  };

  return (
    <div
      className={cn(
        'relative rounded-2xl overflow-hidden transition-all flex items-center',
        padY, minH,
        !isFull && 'border border-border'
      )}
      style={bg}
    >
      <div
        className="relative flex items-center gap-2 w-full"
        style={{ paddingLeft: '12px', paddingRight: '12px', ...(contentColor ? { color: contentColor } : {}) }}
      >
        {isTodo && (
          <button onClick={toggle} className={cn('touch-44 w-6 h-6 rounded-full border-2 flex items-center justify-center shrink-0 icon-no-select', item.done ? 'bg-foreground border-foreground' : 'border-border')}>
            {item.done && <Check className="w-3.5 h-3.5 text-background" strokeWidth={3} />}
          </button>
        )}
        {isChecklist && (
          <button onClick={toggle} className={cn('touch-44 w-6 h-6 rounded-md border-2 flex items-center justify-center shrink-0 icon-no-select', item.done ? 'bg-foreground border-foreground' : 'border-border')}>
            {item.done && <Check className="w-3.5 h-3.5 text-background" strokeWidth={3} />}
          </button>
        )}
        {showsIcon(item, folderType) && <KindIcon className="w-4 h-4 shrink-0 opacity-60" />}
        <div className="flex-1 min-w-0 flex flex-col justify-center leading-tight">
          <input value={item.text || ''} onChange={(e) => onUpdate(item.id, { text: e.target.value })} placeholder="type something..." className={textClass} />
          {(meta.length > 0 || mediaCount > 0) && (
            // one line: a long subheading is cut off with an ellipsis (never wrapped or pushed under the arrow)
            <div className={cn('flex items-center gap-2 min-w-0 pr-3 lowercase', short ? 'text-[10px] leading-none mt-0.5' : 'text-[11px]', isFull ? '' : 'text-muted-foreground')}>
              {meta.length > 0 && <span className="min-w-0 truncate">{meta.join(' · ')}</span>}
              {mediaCount > 0 && (
                <span className="flex items-center gap-0.5 shrink-0"><Paperclip className="w-3 h-3" /> {mediaCount}</span>
              )}
            </div>
          )}
        </div>
        {folderType === 'reminder' && (
          <button
            onClick={() => {
              const time = prompt('set reminder time (e.g. 14:30)');
              if (time) { onUpdate(item.id, { remindAt: time }); if ('Notification' in window) Notification.requestPermission(); }
            }}
            className="touch-44 p-1 rounded-full text-muted-foreground shrink-0"
          >
            <Bell className={cn('w-4 h-4', item.remindAt && 'text-foreground fill-foreground')} />
          </button>
        )}
        <button onClick={() => onOpen?.(item)} className="touch-44 ml-1 p-1 rounded-full text-muted-foreground shrink-0">
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}