import React from 'react';
import { DragDropContext, Droppable, Draggable } from '@hello-pangea/dnd';
import { Menu } from 'lucide-react';
import ItemRow from './ItemRow';

// drag-to-reorder list of items: rows show a ≡ handle only while `reordering` is on (the reorder button in the
// page's top right); otherwise they look plain. dragging from a newest/oldest/a–z view keeps
// the order you see, applies your move, and switches the list to custom order.
export default function ItemsList({ items, sort, setSort, onReorder, reordering = false, folderType, folderId, onUpdate, onOpen, emptyText }) {
  const sorted = (() => {
    const arr = items.slice();
    if (sort === 'newest') arr.sort((a, b) => (b.created_date || 0) - (a.created_date || 0));
    else if (sort === 'oldest') arr.sort((a, b) => (a.created_date || 0) - (b.created_date || 0));
    else if (sort === 'alpha') arr.sort((a, b) => (a.text || '').localeCompare(b.text || ''));
    return arr;
  })();
  const handleDragEnd = (res) => {
    if (!res.destination || res.source.index === res.destination.index) return;
    const ids = sorted.map((i) => i.id);
    const [moved] = ids.splice(res.source.index, 1);
    ids.splice(res.destination.index, 0, moved);
    onReorder?.(ids);
  };
  return (
    <>
      <DragDropContext onDragEnd={handleDragEnd}>
        <Droppable droppableId="items">
          {(provided) => (
            <div ref={provided.innerRef} {...provided.droppableProps} className="space-y-2">
              {sorted.map((item, index) => (
                <Draggable key={item.id} draggableId={item.id} index={index} isDragDisabled={!reordering}>
                  {(prov) => (
                    <div ref={prov.innerRef} {...prov.draggableProps} className="flex items-stretch gap-0.5">
                      {reordering && (
                        // touch-action: none lets a finger drag the handle instead of scrolling the page (the app sets
                        // pan-x pan-y on html/body, which otherwise wins)
                        <div
                          {...prov.dragHandleProps}
                          style={{ touchAction: 'none' }}
                          className="flex items-center justify-center w-8 shrink-0 text-muted-foreground cursor-grab active:cursor-grabbing select-none"
                          aria-label="drag to reorder"
                        >
                          <Menu className="w-4 h-4" />
                        </div>
                      )}
                      <div className="flex-1 min-w-0">
                        <ItemRow item={item} folderType={folderType} folderId={folderId} onUpdate={onUpdate} onOpen={onOpen} />
                      </div>
                    </div>
                  )}
                </Draggable>
              ))}
              {provided.placeholder}
            </div>
          )}
        </Droppable>
      </DragDropContext>
      {sorted.length === 0 && emptyText && (
        <p className="text-center text-sm text-muted-foreground/50 lowercase py-12">{emptyText}</p>
      )}
    </>
  );
}