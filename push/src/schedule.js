// When is a reminder due? Times are wall-clock times in the phone's own time zone, worked out with Intl,
// so daylight-saving changes and travel (the app sends its current zone) need nothing special.

export const WINDOW = 15;   // minutes: a reminder still goes out if up to two 5-minute cron runs were missed

const DOW = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const fmts = new Map();

export function validZone(tz) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return typeof tz === 'string' && tz.length < 64; }
  catch { return false; }
}

// Wall-clock date ('YYYY-MM-DD'), minutes since midnight and weekday (0 = Sunday) at `ms` in `tz`.
export function localParts(ms, tz) {
  let f = fmts.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });
    fmts.set(tz, f);
  }
  const p = {};
  for (const { type, value } of f.formatToParts(ms)) p[type] = value;
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: (+p.hour % 24) * 60 + +p.minute, dow: DOW[p.weekday] };
}

// The occurrence of a reminder (time in minutes, days as a bitmask with bit 0 = Sunday) that falls in the
// WINDOW minutes up to `ms`, as { date } in local terms, or null. A 23:55 reminder checked at 00:05 belongs
// to the day before.
export function dueOccurrence(ms, tz, time, days) {
  const now = localParts(ms, tz);
  const late = (now.minutes - time + 1440) % 1440;
  if (late >= WINDOW) return null;
  const at = late ? localParts(ms - late * 60000, tz) : now;
  if (at.minutes !== time) return null;   // a clock jump (DST) skipped or repeated this minute; caught on the next run
  return days & (1 << at.dow) ? { date: at.date } : null;
}
