// Order of one day's entries + events in the journal (birthdays are handled separately — they always sit on
// top). Anything the user has dragged carries a numeric `dayOrder` (saved by setDayOrder in the store) and keeps
// that position. Anything not dragged yet falls below, with events in chronological order (all-day / no-time
// first, then by start time) followed by entries in the order they're stored (newest first).
const hasOrder = (x) => typeof x.dayOrder === 'number';

const chronological = (a, b) => {
  const at = a.time || '', bt = b.time || '';
  if (at !== bt) {
    if (!at) return -1;
    if (!bt) return 1;
    return at.localeCompare(bt); // 'HH:mm' sorts correctly as a string
  }
  return (a.created_date || 0) - (b.created_date || 0);
};

// -> [{ kind: 'event' | 'entry', id, data }]
export function orderDayItems(entries, events) {
  const items = [
    ...events.map((data) => ({ kind: 'event', id: data.id, data })),
    ...entries.map((data) => ({ kind: 'entry', id: data.id, data })),
  ];
  const ordered = items.filter((i) => hasOrder(i.data)).sort((a, b) => a.data.dayOrder - b.data.dayOrder);
  const rest = items.filter((i) => !hasOrder(i.data));
  const restEvents = rest.filter((i) => i.kind === 'event').sort((a, b) => chronological(a.data, b.data));
  const restEntries = rest.filter((i) => i.kind === 'entry');
  return [...ordered, ...restEvents, ...restEntries];
}
