import React, { useState, useEffect, useRef } from 'react';
import {
  ChevronLeft, ChevronRight, ChevronDown, Plus, X, Droplet, MapPin, Trash2, Pencil, Cake, Search, GripVertical, ChevronUp,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { DragDropContext, Droppable, Draggable } from '@hello-pangea/dnd';
import {
  startOfMonth, endOfMonth, startOfWeek, endOfWeek, eachDayOfInterval,
  format, isSameDay, isSameMonth, isToday, addMonths, subMonths, addDays, subDays,
  setMonth as setMonthOf, setYear as setYearOf,
} from 'date-fns';
import {
  getJournal, addJournalEntry, updateJournalEntry, deleteJournalEntry,
  getEvents, addEvent, getPeriodData, addPeriodEntry, deletePeriodEntry, getMapFolders, getSettings,
  getJournalDraft, setJournalDraft, clearJournalDraft,
  updateEvent, deleteEvent, getEventSeries, uid, setEventOrder,
} from '@/lib/store';
import RecurringEventModal from '@/components/RecurringEventModal';
import BirthdayModal from '@/components/BirthdayModal';
import { isBirthday, birthdaysOnDate, addBirthday, updateBirthday, skipBirthdayYear } from '@/lib/birthdays';
import ColorPicker from '@/components/ColorPicker';
import ImageUpload from '@/components/ImageUpload';
import { cn } from '@/lib/utils';
import { useTheme } from '@/lib/theme';

// save an edit made in the event modal. 'one' changes just that day; 'all' rebuilds the whole series
// (existing days that are still in the pattern are updated in place, removed days are deleted, new days added)
function applyEventEdit(ev, data) {
  const fields = { name: data.name, subheading: data.subheading, color: data.color, time: data.time || '', endTime: data.endTime || '' };
  if (data.scope === 'one') { updateEvent(ev.id, fields); return; }
  const series = getEventSeries(ev);
  const seriesId = ev.seriesId || uid();
  const want = new Set(data.dates);
  const have = new Set();
  series.forEach((e) => {
    if (want.has(e.date) && !have.has(e.date)) { have.add(e.date); updateEvent(e.id, { ...fields, seriesId, recMode: data.mode, recWeekday: data.weekday }); }
    else deleteEvent(e.id);
  });
  data.dates.forEach((ds) => {
    if (!have.has(ds)) addEvent({ ...fields, date: ds, recurrence: 'none', seriesId, recMode: data.mode, recWeekday: data.weekday });
  });
}

const timeRange = (e) => (e.time ? `${e.time}${e.endTime ? ' – ' + e.endTime : ''}` : '');

// order of a day's events: birthdays pinned on top (a–z when there are several), then the events in the
// order the user dragged them into (`dayOrder`). events never dragged yet keep the old behaviour — no-time
// first, then by time — and sit below any hand-ordered ones.
function orderDayEvents(list) {
  const birthdays = list.filter(isBirthday).sort((a, b) => (a.displayName || '').localeCompare(b.displayName || ''));
  const byTime = (a, b) => {
    if (!a.time && !b.time) return 0;
    if (!a.time) return -1;
    if (!b.time) return 1;
    return a.time.localeCompare(b.time); // 'HH:mm' sorts correctly as a string
  };
  const regular = list.filter((e) => !isBirthday(e)).sort((a, b) => {
    const ao = typeof a.dayOrder === 'number', bo = typeof b.dayOrder === 'number';
    if (ao && bo) return a.dayOrder - b.dayOrder;
    if (ao) return -1;
    if (bo) return 1;
    return byTime(a, b);
  });
  return [...birthdays, ...regular];
}

const MOODS = ['✨', '🌱', '☀️', '🌧️', '🔥', '💫', '🌙', '🌊'];

// backgroundColor + rgba alpha, not element opacity — opacity would also
// fade the date number text, unlike the original bg-opacity-only look.
function hexToRgba(hex, alpha) {
  const h = (hex || '#1a1a1a').replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const r = parseInt(full.slice(0, 2), 16) || 0;
  const g = parseInt(full.slice(2, 4), 16) || 0;
  const b = parseInt(full.slice(4, 6), 16) || 0;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export default function Journal() {
  const [month, setMonth] = useState(new Date());
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [entries, setEntries] = useState([]);
  const [events, setEvents] = useState([]);
  const [period, setPeriod] = useState([]);
  const [settings, setSettings] = useState(getSettings());
  const [recurringOpen, setRecurringOpen] = useState(false);
  const [birthdayMenu, setBirthdayMenu] = useState(false);
  const [birthdayNew, setBirthdayNew] = useState(false);
  const navigate = useNavigate();
  const { accent } = useTheme();
  const periodColor = settings.periodColor || accent;

  const refresh = () => {
    setEntries(getJournal());
    setEvents(getEvents());
    setPeriod(getPeriodData());
    setSettings(getSettings());
  };

  useEffect(() => {
    refresh();
    const handler = () => refresh();
    window.addEventListener('retrolist:synced', handler);
    window.addEventListener('retrolist:data-changed', handler);
    return () => {
      window.removeEventListener('retrolist:synced', handler);
      window.removeEventListener('retrolist:data-changed', handler);
    };
  }, []);

  const periodEnabled = !!settings.periodTracking;

  // < > step the selected day by one (the calendar follows into the neighbouring month when it
  // has to); today selects today's date again
  const goToDay = (d) => { setSelectedDate(d); setMonth(d); };

  const monthStart = startOfMonth(month);
  const monthEnd = endOfMonth(month);
  const calStart = startOfWeek(monthStart, { weekStartsOn: 0 });
  const calEnd = endOfWeek(monthEnd, { weekStartsOn: 0 });
  const days = eachDayOfInterval({ start: calStart, end: calEnd });

  const dateStr = (d) => format(d, 'yyyy-MM-dd');
  const entriesForDate = (d) => entries.filter((e) => e.date === dateStr(d));
  const isPeriodDay = (d) => periodEnabled && period.some((p) => p.date === dateStr(d));

  const eventsForDate = (d) => {
    const ds = dateStr(d);
    return [...events.filter((e) => {
      if (isBirthday(e)) return false; // birthdays have their own yearly rule below
      if (e.date === ds) return true;
      if (!e.recurrence || e.recurrence === 'none') return false;
      const start = new Date(e.date + 'T00:00:00');
      if (d < start) return false;
      if (e.recurrence === 'daily') return true;
      if (e.recurrence === 'weekly') return start.getDay() === d.getDay();
      if (e.recurrence === 'monthly') return start.getDate() === d.getDate();
      if (e.recurrence === 'yearly') return start.getMonth() === d.getMonth() && start.getDate() === d.getDate();
      return false;
    }), ...birthdaysOnDate(events, ds)];
  };

  const currentYear = new Date().getFullYear();
  const yearOptions = [];
  for (let y = currentYear - 10; y <= currentYear + 10; y++) yearOptions.push(y);

  return (
    <div className="safe-top px-6 sm:px-8 pb-4 min-h-screen">
      <header className="mb-5 flex items-start justify-between">
        <div>
          <h1 className="text-3xl font-extrabold lowercase tracking-tight">journal</h1>
          <p className="text-sm text-muted-foreground lowercase mt-0.5">your days, documented</p>
        </div>
        <div className="flex items-center gap-2 relative">
          <button
            onClick={() => setBirthdayMenu((v) => !v)}
            className="touch-44 w-10 h-10 rounded-full bg-foreground text-background flex items-center justify-center shadow-sm"
            aria-label="birthdays"
            aria-expanded={birthdayMenu}
          >
            <Cake className="w-5 h-5" />
          </button>
          <button
            onClick={() => setRecurringOpen(true)}
            className="touch-44 w-10 h-10 rounded-full bg-foreground text-background flex items-center justify-center shadow-sm"
            aria-label="add recurring event"
          >
            <Plus className="w-5 h-5" />
          </button>
          {birthdayMenu && (
            <>
              <button className="fixed inset-0 z-30 cursor-default" aria-label="close menu" onClick={() => setBirthdayMenu(false)} />
              <div className="absolute right-0 top-12 z-40 w-56 rounded-2xl bg-card border border-border shadow-lg p-1.5 animate-fade-in">
                <button
                  onClick={() => { setBirthdayMenu(false); navigate('/journal/birthdays'); }}
                  className="touch-44 w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium lowercase active:bg-muted"
                >
                  <Search className="w-4 h-4 text-muted-foreground" /> search birthdays
                </button>
                <button
                  onClick={() => { setBirthdayMenu(false); setBirthdayNew(true); }}
                  className="touch-44 w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium lowercase active:bg-muted"
                >
                  <Plus className="w-4 h-4 text-muted-foreground" /> new birthday
                </button>
              </div>
            </>
          )}
        </div>
      </header>

      <BirthdayModal
        open={birthdayNew}
        presetMonth={selectedDate.getMonth() + 1}
        presetDay={selectedDate.getDate()}
        onClose={() => setBirthdayNew(false)}
        onSave={(data) => { addBirthday(data); setBirthdayNew(false); refresh(); }}
      />

      <RecurringEventModal
        open={recurringOpen}
        onClose={() => setRecurringOpen(false)}
        onSave={({ name, subheading, color, dates, time, endTime, mode, weekday }) => {
          // materialized, not a computed rule — each matching day gets its
          // own real event entry sharing the same title/subheading/colour,
          // so it shows up on every one of those days past, present, and
          // future without depending on the existing single-event
          // recurrence engine (which only ever looks forward from its
          // start date, not backward).
          const seriesId = uid();
          dates.forEach((ds) => addEvent({ name, subheading, date: ds, recurrence: 'none', color, time: time || '', endTime: endTime || '', seriesId, recMode: mode, recWeekday: weekday }));
          setRecurringOpen(false);
          refresh();
        }}
      />

      {/* month + year filter: one row spanning the same width as the calendar grid below it
          (selects share the free space, nav buttons sit flush right), so nothing is left over on
          either side. The native dropdown arrow is replaced by our own chevron, inset from the edge. */}
      <div className="flex items-center mb-4 gap-2 w-full">
        <div className="flex flex-1 min-w-0 gap-1.5 items-center">
          <div className="relative flex-1 min-w-[104px]">
            <select
              value={month.getMonth()}
              onChange={(e) => setMonth(setMonthOf(month, parseInt(e.target.value)))}
              aria-label="month"
              className="w-full appearance-none pl-3 pr-8 py-2 rounded-xl bg-muted text-xs font-semibold lowercase outline-none focus:ring-1 focus:ring-foreground"
            >
              {Array.from({ length: 12 }, (_, i) => (
                <option key={i} value={i}>{format(new Date(2000, i, 1), 'MMMM').toLowerCase()}</option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 w-3 h-3 text-muted-foreground" />
          </div>
          <div className="relative w-[74px] shrink-0">
            <select
              value={month.getFullYear()}
              onChange={(e) => setMonth(setYearOf(month, parseInt(e.target.value)))}
              aria-label="year"
              className="w-full appearance-none pl-2.5 pr-6 py-2 rounded-xl bg-muted text-xs font-semibold outline-none focus:ring-1 focus:ring-foreground"
            >
              {yearOptions.map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 w-3 h-3 text-muted-foreground" />
          </div>
        </div>
        <div className="flex gap-1.5 shrink-0 items-center">
          <button
            onClick={() => goToDay(subDays(selectedDate, 1))}
            className="touch-44 w-8 h-8 rounded-full bg-muted flex items-center justify-center"
            aria-label="previous day"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => goToDay(new Date())}
            className="touch-44 px-3 h-8 rounded-full bg-muted flex items-center justify-center text-[10px] font-medium lowercase"
          >
            today
          </button>
          <button
            onClick={() => goToDay(addDays(selectedDate, 1))}
            className="touch-44 w-8 h-8 rounded-full bg-muted flex items-center justify-center"
            aria-label="next day"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* weekday labels */}
      <div className="grid grid-cols-7 gap-1 mb-2">
        {['s', 'm', 't', 'w', 't', 'f', 's'].map((d, i) => (
          <div key={i} className="text-center text-[10px] font-medium text-muted-foreground/50 uppercase">{d}</div>
        ))}
      </div>

      {/* calendar grid */}
      <div className="grid grid-cols-7 gap-1 mb-6">
        {days.map((day) => {
          const dayEntries = entriesForDate(day);
          const dayEvents = eventsForDate(day);
          const periodDay = isPeriodDay(day);
          const inMonth = isSameMonth(day, month);
          const today = isToday(day);
          const selected = isSameDay(day, selectedDate);
          const photoEntry = [...dayEntries].reverse().find((e) => e.photo);

          return (
            <button
              key={day.toISOString()}
              onClick={() => setSelectedDate(day)}
              className={cn(
                'touch-44 aspect-square rounded-2xl flex flex-col items-center justify-center gap-0.5 transition-colors relative overflow-hidden',
                !inMonth && 'opacity-30',
                // a selected period day keeps the muted base (the period shade +
                // selection ring show on top); only a selected non-period day
                // goes solid. previously every selected day went solid, which
                // hid the period colour on exactly the day you'd just toggled.
                !photoEntry?.photo && (
                  selected && !periodDay ? 'bg-foreground text-background' : 'bg-muted/50'
                ),
                today && !selected && 'ring-1 ring-foreground'
              )}
              style={
                photoEntry?.photo
                  ? {
                      backgroundImage: `url(${photoEntry.photo})`,
                      backgroundSize: 'cover',
                      backgroundPosition: 'center',
                    }
                  : undefined
              }
            >
              {photoEntry?.photo && <div className="absolute inset-0 bg-black/30" />}
              {/* period shade: its own layer at 50% of the chosen colour, under
                  the date number (z-10) — shows whether or not the day is
                  selected and whether or not it has a photo. */}
              {periodDay && (
                <div className="absolute inset-0 z-0 pointer-events-none" style={{ backgroundColor: hexToRgba(periodColor, 0.5) }} />
              )}
              <span className={cn('text-xs font-semibold relative z-10', photoEntry?.photo && 'text-white drop-shadow')}>
                {format(day, 'd')}
              </span>

              {/* note dots: one per entry (up to 3) */}
              {dayEntries.length > 0 && (
                <div className="flex gap-0.5 items-center absolute bottom-1 left-1 z-10">
                  {dayEntries.slice(0, 3).map((e) => (
                    <span
                      key={e.id}
                      className="w-1.5 h-1.5 rounded-full"
                      style={{ backgroundColor: e.color || (photoEntry?.photo ? '#ffffff' : '#3b82f6') }}
                    />
                  ))}
                  {dayEntries.length > 3 && (
                    <span className="text-[8px] text-white/90 font-bold leading-none">+</span>
                  )}
                </div>
              )}

              {/* event dots */}
              {dayEvents.length > 0 && (
                <div className="flex gap-0.5 absolute bottom-1 right-1 z-10">
                  {dayEvents.slice(0, 3).map((e) => (
                    <span key={e.id} className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: e.color || '#3b82f6' }} />
                  ))}
                </div>
              )}

              {/* period shown via inverted day colours */}

              {selected && <div className="absolute inset-0 ring-2 ring-foreground rounded-2xl z-10" />}
            </button>
          );
        })}
      </div>

      {/* day detail */}
      <DayDetail date={selectedDate} onRefresh={refresh} periodEnabled={periodEnabled} />
    </div>
  );
}

function DayDetail({ date, onRefresh, periodEnabled }) {
  const dateStr = format(date, 'yyyy-MM-dd');
  const [entries, setEntries] = useState([]);
  const [events, setEvents] = useState([]);
  const [period, setPeriod] = useState([]);
  const [mapPlaces, setMapPlaces] = useState([]);
  const [editing, setEditing] = useState(null); // null | 'new' | entry object
  const [editEvent, setEditEvent] = useState(null); // an event being edited
  const [editBirthday, setEditBirthday] = useState(null); // a birthday being edited (this day's showing of it)
  const [selecting, setSelecting] = useState(false); // 'select' mode: events can be reordered (drag the grip or use the arrows)

  const load = () => {
    setEntries(getJournal().filter((e) => e.date === dateStr));
    setEvents(orderDayEvents([...getEvents().filter((ev) => !isBirthday(ev) && ev.date === dateStr), ...birthdaysOnDate(getEvents(), dateStr)]));
    setPeriod(getPeriodData().filter((p) => p.date === dateStr));
    setMapPlaces(getMapFolders().flatMap((f) => f.places || []));
  };

  const [restoredDraft, setRestoredDraft] = useState(null);

  useEffect(() => {
    load();
    setSelecting(false);
    // a draft left unsaved (on this exact day) survives navigation and app
    // close — reopen the editor with it instead of discarding, so nothing
    // typed is ever lost until the user explicitly saves or deletes it.
    const draft = getJournalDraft();
    if (draft && draft.dateStr === dateStr) {
      setRestoredDraft(draft);
      setEditing(draft.entryId ? { id: draft.entryId } : 'new');
    } else {
      setRestoredDraft(null);
      setEditing(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateStr]);

  // tap 'select', then drag an event by its grip (or use its arrows) to reorder. birthdays sit outside the droppable, so they stay put on top and
  // nothing can be dropped above them. the new order is shown straight away and saved in one write.
  const moveEvent = (from, to) => {
    const birthdays = events.filter(isBirthday);
    const regular = events.filter((e) => !isBirthday(e));
    if (from === to || to < 0 || to >= regular.length) return;
    const [moved] = regular.splice(from, 1);
    regular.splice(to, 0, moved);
    setEvents([...birthdays, ...regular]);
    setEventOrder(regular.map((e) => e.id));
  };
  const onEventDragEnd = (result) => {
    if (!result.destination) return;
    moveEvent(result.source.index, result.destination.index);
  };

  const togglePeriod = () => {
    if (period.length > 0) {
      period.forEach((p) => deletePeriodEntry(p.id));
    } else {
      addPeriodEntry({ date: dateStr, type: 'period' });
    }
    onRefresh();
    load();
  };

  if (editing) {
    return (
      <EntryEditor
        dateStr={dateStr}
        entry={editing === 'new' ? null : entries.find((e) => e.id === editing.id) || editing}
        initialDraft={restoredDraft}
        mapPlaces={mapPlaces}
        onSave={(data) => {
          if (editing === 'new') addJournalEntry({ ...data, date: dateStr });
          else updateJournalEntry(editing.id, data);
          clearJournalDraft();
          setRestoredDraft(null);
          setEditing(null);
          onRefresh();
          load();
        }}
        onDelete={(id) => { if (id) deleteJournalEntry(id); clearJournalDraft(); setRestoredDraft(null); setEditing(null); onRefresh(); load(); }}
        onCancel={() => setEditing(null)}
      />
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-base font-bold lowercase">{format(date, 'EEEE, MMM d')}</h3>
        {events.filter((e) => !isBirthday(e)).length > 1 && (
          <button
            onClick={() => setSelecting((v) => !v)}
            className={cn('touch-44 ml-auto mr-2 px-3 h-8 rounded-full text-[11px] font-medium lowercase transition-colors', selecting ? 'bg-foreground text-background' : 'bg-muted')}
          >
            {selecting ? 'done' : 'select'}
          </button>
        )}
        {periodEnabled && (
          <div className="flex items-center gap-2">
            <Droplet className="w-3.5 h-3.5 text-muted-foreground" />
            <button
              onClick={togglePeriod}
              className={cn('touch-44 relative w-12 h-6 rounded-lg transition-colors', period.length > 0 ? 'bg-foreground' : 'bg-muted')}
            >
              <span className={cn('absolute top-0.5 w-5 h-5 rounded-md bg-background transition-all', period.length > 0 ? 'left-6' : 'left-0.5')} />
            </button>
          </div>
        )}
      </div>

      {/* events on this day: birthdays first (fixed, a–z), then the events — hold one to lift it, drag it
          up/down and the others slide out of the way; the order is remembered for that day */}
      {events.length > 0 && (
        <div className="space-y-1.5">
          {events.filter(isBirthday).map((e) => (
            <button
              key={e.id}
              onClick={() => setEditBirthday(e)}
              className="w-full text-left flex items-center gap-2 p-3 rounded-2xl border border-border active:scale-[0.98] transition-transform"
              style={{ borderLeftWidth: '3px', borderLeftColor: e.color }}
            >
              <Cake className="w-4 h-4 text-muted-foreground shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold lowercase truncate">{e.displayName}</p>
                {e.subheading && <p className="text-xs text-muted-foreground lowercase">{e.subheading}</p>}
                {e.time && <p className="text-xs text-muted-foreground">{timeRange(e)}{e.place ? ` · ${e.place}` : ''}</p>}
                {e.description && <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">{e.description}</p>}
              </div>
              <Pencil className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
            </button>
          ))}

          <DragDropContext onDragEnd={onEventDragEnd}>
            <Droppable droppableId="day-events">
              {(provided) => (
                <div ref={provided.innerRef} {...provided.droppableProps} className="space-y-1.5">
                  {events.filter((e) => !isBirthday(e)).map((e, index, regular) => (
                    <Draggable key={e.id} draggableId={String(e.id)} index={index} isDragDisabled={!selecting}>
                      {(prov, snap) => (
                        // dnd owns this wrapper's transform/transition (that's what makes the slide smooth)
                        <div ref={prov.innerRef} {...prov.draggableProps} style={prov.draggableProps.style}>
                          <div
                            className={cn(
                              'w-full flex items-center gap-2 p-3 rounded-2xl border border-border bg-background transition-shadow',
                              snap.isDragging && 'shadow-xl ring-1 ring-foreground/20'
                            )}
                            style={{ borderLeftWidth: '3px', borderLeftColor: e.color }}
                          >
                            {selecting && (
                              <div {...prov.dragHandleProps} className="touch-44 -ml-1 px-1 py-2 text-muted-foreground cursor-grab" aria-label="drag to reorder">
                                <GripVertical className="w-4 h-4" />
                              </div>
                            )}
                            <button
                              onClick={() => { if (!selecting) setEditEvent(e); }}
                              className={cn('flex-1 min-w-0 text-left flex items-center gap-2', !selecting && 'active:scale-[0.98] transition-transform')}
                            >
                              <MapPin className="w-4 h-4 text-muted-foreground shrink-0" />
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-semibold lowercase truncate">{e.name}</p>
                                {e.subheading && <p className="text-xs text-muted-foreground lowercase">{e.subheading}</p>}
                                {e.time && <p className="text-xs text-muted-foreground">{timeRange(e)}{e.place ? ` · ${e.place}` : ''}</p>}
                                {e.description && <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">{e.description}</p>}
                              </div>
                              {!selecting && <Pencil className="w-3.5 h-3.5 text-muted-foreground shrink-0" />}
                            </button>
                            {selecting && (
                              <div className="flex flex-col shrink-0">
                                <button onClick={() => moveEvent(index, index - 1)} disabled={index === 0} className="touch-44 p-0.5 text-muted-foreground disabled:opacity-25" aria-label="move up">
                                  <ChevronUp className="w-4 h-4" />
                                </button>
                                <button onClick={() => moveEvent(index, index + 1)} disabled={index === regular.length - 1} className="touch-44 p-0.5 text-muted-foreground disabled:opacity-25" aria-label="move down">
                                  <ChevronDown className="w-4 h-4" />
                                </button>
                              </div>
                            )}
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
        </div>
      )}

      <RecurringEventModal
        open={!!editEvent}
        event={editEvent}
        onClose={() => setEditEvent(null)}
        onSave={(data) => { applyEventEdit(editEvent, data); setEditEvent(null); onRefresh(); load(); }}
        onDelete={(scope) => {
          if (scope === 'all') getEventSeries(editEvent).forEach((x) => deleteEvent(x.id));
          else deleteEvent(editEvent.id);
          setEditEvent(null); onRefresh(); load();
        }}
      />

      <BirthdayModal
        open={!!editBirthday}
        birthday={editBirthday}
        occurrenceYear={editBirthday?.occurrenceYear}
        onClose={() => setEditBirthday(null)}
        onSave={(data) => { updateBirthday(editBirthday.id, data); setEditBirthday(null); onRefresh(); load(); }}
        onDelete={(scope) => {
          if (scope === 'all') deleteEvent(editBirthday.id); else skipBirthdayYear(editBirthday.id, editBirthday.occurrenceYear);
          setEditBirthday(null); onRefresh(); load();
        }}
      />

      {/* entries list */}
      {entries.length > 0 ? (
        <div className="space-y-2">
          {entries.map((e) => (
            <button
              key={e.id}
              onClick={() => { setRestoredDraft(null); setEditing(e); }}
              className="w-full text-left rounded-2xl border border-border p-3 active:scale-[0.98] transition-transform"
              style={{ borderLeftWidth: '3px', borderLeftColor: e.color || '#f59e0b' }}
            >
              <div className="flex items-start gap-2">
                {e.photo && <img src={e.photo} alt="" className="w-10 h-10 rounded-lg object-cover shrink-0" />}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5">
                    {e.mood && <span className="text-sm">{e.mood}</span>}
                    <p className="text-sm font-semibold lowercase truncate">{e.title || 'untitled'}</p>
                  </div>
                  {e.content && (
                    <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2 whitespace-pre-wrap">{e.content}</p>
                  )}
                </div>
                <Pencil className="w-3.5 h-3.5 text-muted-foreground shrink-0 mt-1" />
              </div>
            </button>
          ))}
        </div>
      ) : (
        <p className="text-center text-xs text-muted-foreground/50 lowercase py-4">no entries for this day</p>
      )}

      <button
        onClick={() => { setRestoredDraft(null); setEditing('new'); }}
        className="touch-44 w-full flex items-center justify-center gap-2 py-3 rounded-2xl border-2 border-dashed border-border text-sm font-medium lowercase text-muted-foreground"
      >
        <Plus className="w-4 h-4" /> add entry
      </button>
    </div>
  );
}

function EntryEditor({ dateStr, entry, initialDraft, mapPlaces, onSave, onDelete, onCancel }) {
  const [title, setTitle] = useState(initialDraft?.title ?? entry?.title ?? '');
  const [content, setContent] = useState(initialDraft?.content ?? entry?.content ?? '');
  const [color, setColor] = useState(initialDraft?.color ?? entry?.color ?? '#f59e0b');
  const [mood, setMood] = useState(initialDraft?.mood ?? entry?.mood ?? '');
  const [photo, setPhoto] = useState(initialDraft?.photo ?? entry?.photo ?? null);
  const [showPlaces, setShowPlaces] = useState(false);

  const handleSave = () => onSave({ title, content, color, mood, photo });

  // autosave every change (debounced) into a standalone draft, independent
  // of the real journal entry — this is what lets an unsaved entry survive
  // navigating away and even fully closing the app, restored by DayDetail
  // above until the user explicitly saves or deletes it.
  const draftTimer = useRef(null);
  const skipFirst = useRef(true);
  useEffect(() => {
    if (skipFirst.current) { skipFirst.current = false; return; }
    clearTimeout(draftTimer.current);
    draftTimer.current = setTimeout(() => {
      setJournalDraft({ dateStr, entryId: entry?.id || null, title, content, color, mood, photo });
    }, 400);
    return () => clearTimeout(draftTimer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, content, color, mood, photo]);
  useEffect(() => () => clearTimeout(draftTimer.current), []);

  const addPlaceToJournal = (place) => {
    const next = content + (content ? '\n' : '') + `📍 ${place.name}${place.address ? ' — ' + place.address : ''}`;
    setContent(next);
    setShowPlaces(false);
  };

  return (
    <div className="space-y-3 animate-fade-in">
      <div className="flex items-center justify-between">
        <button onClick={onCancel} className="touch-44 flex items-center gap-1 text-xs font-medium lowercase text-muted-foreground">
          <ChevronLeft className="w-4 h-4" /> back
        </button>
        <h3 className="text-sm font-bold lowercase">{entry ? 'edit entry' : 'new entry'}</h3>
        {entry ? (
          <button onClick={() => onDelete(entry.id)} className="touch-44 p-1 rounded-full text-destructive">
            <Trash2 className="w-4 h-4" />
          </button>
        ) : <span className="w-8" />}
      </div>

      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="title..."
        className="w-full px-4 py-2.5 rounded-xl bg-muted text-sm font-semibold outline-none focus:bg-background focus:ring-1 focus:ring-foreground"
      />
      <textarea
        value={content}
        onChange={(e) => setContent(e.target.value)}
        placeholder="what happened today..."
        rows={5}
        className="w-full px-4 py-3 rounded-xl bg-muted text-sm outline-none focus:bg-background focus:ring-1 focus:ring-foreground resize-none selectable"
      />

      <div className="flex gap-2 flex-wrap">
        {MOODS.map((m) => (
          <button
            key={m}
            onClick={() => setMood(mood === m ? '' : m)}
            className={cn(
              'touch-44 w-10 h-10 rounded-full flex items-center justify-center text-lg transition-transform',
              mood === m ? 'bg-foreground/10 scale-110' : 'bg-muted/50'
            )}
          >
            {m}
          </button>
        ))}
        <button
          onClick={() => setShowPlaces(!showPlaces)}
          className="touch-44 px-3 h-10 rounded-full bg-muted/50 flex items-center gap-1.5 text-xs font-medium lowercase text-muted-foreground"
        >
          <MapPin className="w-3.5 h-3.5" /> place
        </button>
      </div>

      {showPlaces && (
        <div className="p-3 rounded-xl bg-muted/50 max-h-40 overflow-y-auto no-scrollbar space-y-1 animate-fade-in">
          {mapPlaces.length === 0 ? (
            <p className="text-xs text-muted-foreground lowercase text-center py-2">no saved places</p>
          ) : (
            mapPlaces.map((p) => (
              <button
                key={p.id}
                onClick={() => addPlaceToJournal(p)}
                className="touch-44 w-full text-left px-2 py-2 rounded-lg hover:bg-background text-xs lowercase"
              >
                📍 {p.name}
              </button>
            ))
          )}
        </div>
      )}

      {photo && (
        <div className="relative rounded-xl overflow-hidden">
          <img src={photo} alt="" className="w-full max-h-48 object-cover" />
          <button
            onClick={() => setPhoto(null)}
            className="touch-44 absolute top-2 right-2 w-8 h-8 rounded-full bg-black/40 backdrop-blur flex items-center justify-center"
          >
            <X className="w-4 h-4 text-white" />
          </button>
        </div>
      )}

      <ImageUpload value={photo} onChange={setPhoto} label="day photo" aspect={1} maxSize={1000} className="h-28" />
      <ColorPicker value={color} onChange={setColor} label="day colour" />

      <button
        onClick={handleSave}
        className="touch-44 w-full py-3 rounded-2xl bg-foreground text-background text-sm font-medium lowercase"
      >
        save entry
      </button>
    </div>
  );
}