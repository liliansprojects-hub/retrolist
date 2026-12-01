// Birthdays live in the normal events list (so they sync with everything else), flagged kind:'birthday'.
// One stored event per person — NOT one per year: it repeats every year by itself, and the age is worked out
// for whichever year is being shown ("annie's 19th birthday"). `date` holds the birth date (month + day, with
// the real birth year when it was given); `birthYear` is null when no year was entered.
import { getEvents, addEvent, updateEvent } from '@/lib/store';

export const BIRTHDAY_COLOR = '#ec4899';
const BASE_YEAR = 2000; // a leap year, so 29 feb is valid when there's no birth year

const pad = (n) => String(n).padStart(2, '0');
export const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
export const daysInMonth = (month, year) => [31, isLeap(year ?? BASE_YEAR) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];

export const ordinal = (n) => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};

export const isBirthday = (e) => !!e && e.kind === 'birthday';
export const getBirthdays = () => getEvents().filter(isBirthday);

const monthDay = (e) => {
  const [, m, d] = String(e.date).split('-').map(Number);
  return { month: m, day: d };
};

// the 'yyyy-MM-dd' this birthday falls on in a given year (29 feb is marked on 28 feb in other years),
// or null when it doesn't show that year (not born yet / that year was deleted)
export function occurrenceInYear(e, year) {
  if (e.birthYear && year <= e.birthYear) return null;
  if ((e.skipYears || []).includes(year)) return null;
  const { month, day } = monthDay(e);
  const d = month === 2 && day === 29 && !isLeap(year) ? 28 : day;
  return `${year}-${pad(month)}-${pad(d)}`;
}

export function birthdayTitle(e, year) {
  const name = (e.name || '').trim() || 'birthday';
  return e.birthYear ? `${name}'s ${ordinal(year - e.birthYear)} birthday` : `${name}'s birthday`;
}

const derive = (e, dateStr) => {
  const year = Number(dateStr.slice(0, 4));
  return { ...e, occurrenceDate: dateStr, occurrenceYear: year, displayName: birthdayTitle(e, year), age: e.birthYear ? year - e.birthYear : null };
};

// every birthday that lands on one day
export const birthdaysOnDate = (events, dateStr) => {
  const year = Number(dateStr.slice(0, 4));
  return events.filter((e) => isBirthday(e) && occurrenceInYear(e, year) === dateStr).map((e) => derive(e, dateStr));
};

// 'yyyy-MM-dd' -> [birthdays] for a whole year (used to shade the calendar)
export function birthdaysByDay(events, year) {
  const map = new Map();
  events.filter(isBirthday).forEach((e) => {
    const ds = occurrenceInYear(e, year);
    if (!ds) return;
    map.set(ds, [...(map.get(ds) || []), derive(e, ds)]);
  });
  return map;
}

export const addBirthday = ({ name, subheading, month, day, year, color }) =>
  addEvent({
    name: name.trim(), subheading: (subheading || '').trim(), color: color || BIRTHDAY_COLOR,
    date: `${year || BASE_YEAR}-${pad(month)}-${pad(day)}`, recurrence: 'none',
    kind: 'birthday', birthYear: year || null, skipYears: [],
  });

export const updateBirthday = (id, { name, subheading, month, day, year, color }) =>
  updateEvent(id, {
    name: name.trim(), subheading: (subheading || '').trim(), color: color || BIRTHDAY_COLOR,
    date: `${year || BASE_YEAR}-${pad(month)}-${pad(day)}`, birthYear: year || null,
  });

// delete just one year's showing of a birthday ("individual delete")
export const skipBirthdayYear = (id, year) => {
  const e = getEvents().find((x) => x.id === id);
  if (e) updateEvent(id, { skipYears: [...new Set([...(e.skipYears || []), year])] });
};
