import React from 'react';
import { useNavigate } from 'react-router-dom';
import { DragDropContext, Droppable, Draggable } from '@hello-pangea/dnd';
import { Menu, Folder, ChevronRight } from 'lucide-react';
import { countItemsDeep, isLeafFolder } from '@/lib/store';

// drag-to-reorder list of child folders (vertical rows). rows show a ≡ handle only while `reordering` is on;
// dragging from a newest/oldest/a–z view keeps the order you see, applies your move and goes to custom order.
export default function ChildFoldersList({ folders, sort, setSort, onReorder, reordering = false }) {
  const navigate = useNavigate();
  const sorted = (() => {
    const arr = folders.slice();
    if (sort === 'newest') arr.sort((a, b) => (b.created_date || 0) - (a.created_date || 0));
    else if (sort === 'oldest') arr.sort((a, b) => (a.created_date || 0) - (b.created_date || 0));
    else if (sort === 'alpha') arr.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    return arr;
  })();
  const handleDragEnd = (res) => {
    if (!res.destination || res.source.index === res.destination.index) return;
    const ids = sorted.map((f) => f.id);
    const [moved] = ids.splice(res.source.index, 1);
    ids.splice(res.destination.index, 0, moved);
    onReorder?.(ids);
  };
  return (
    <div className="mb-4">
      <DragDropContext onDragEnd={handleDragEnd}>
        <Droppable droppableId="childfolders">
          {(provided) => (
            <div ref={provided.innerRef} {...provided.droppableProps} className="space-y-2">
              {sorted.map((c, index) => (
                <Draggable key={c.id} draggableId={c.id} index={index} isDragDisabled={!reordering}>
                  {(prov) => (
                    <div ref={prov.innerRef} {...prov.draggableProps} className="flex items-stretch gap-0.5">
                      {reordering && (
                        // touch-action: none so a finger drags this instead of scrolling the page
                        <div
                          {...prov.dragHandleProps}
                          style={{ touchAction: 'none' }}
                          className="flex items-center justify-center w-8 shrink-0 text-muted-foreground cursor-grab active:cursor-grabbing select-none"
                          aria-label="drag to reorder"
                        >
                          <Menu className="w-4 h-4" />
                        </div>
                      )}
                      <button onClick={() => navigate(`/folder/${c.id}`)} className="flex-1 flex items-center gap-3 p-3 rounded-2xl border border-border bg-card active:scale-[0.98] transition-transform text-left min-w-0">
                        <span className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ backgroundColor: c.color || '#f4f4f5' }}>
                          <Folder className="w-5 h-5 text-foreground/70" />
                        </span>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-semibold lowercase truncate">{c.name}</p>
                          {!isLeafFolder(c) && <p className="text-xs text-muted-foreground lowercase">{countItemsDeep(c.id)} items</p>}
                        </div>
                        <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
                      </button>
                    </div>
                  )}
                </Draggable>
              ))}
              {provided.placeholder}
            </div>
          )}
        </Droppable>
      </DragDropContext>
    </div>
  );
}