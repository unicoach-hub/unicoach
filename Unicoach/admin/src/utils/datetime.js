/**
 * Dates the way we read them in India: day, month, year.
 *
 * Left to itself the browser printed "12/1/26", which an Indian reader takes
 * as 12 January and an American as 1 December. Same string, two different days.
 * These say the month in words, so there is nothing to misread.
 *
 * The time zone is deliberately the reader's own: a session at 10:30 PM IST
 * should read as 6 PM to someone sitting in Dublin, not as 10:30 PM.
 */

const DATE = { day: 'numeric', month: 'short', year: 'numeric' };
const TIME = { hour: 'numeric', minute: '2-digit' };

const asDate = (value) => {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** 1 Dec 2026 */
export const fmtDate = (value, fallback = '—') => {
  const d = asDate(value);
  return d ? d.toLocaleDateString('en-IN', DATE) : fallback;
};

/** 1 Dec 2026, 10:30 pm */
export const fmtDateTime = (value, fallback = '—') => {
  const d = asDate(value);
  return d ? d.toLocaleString('en-IN', { ...DATE, ...TIME }) : fallback;
};

/** 10:30 pm */
export const fmtTime = (value, fallback = '—') => {
  const d = asDate(value);
  return d ? d.toLocaleTimeString('en-IN', TIME) : fallback;
};

export default { fmtDate, fmtDateTime, fmtTime };
