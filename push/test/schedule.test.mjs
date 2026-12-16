import test from 'node:test';
import assert from 'node:assert/strict';
import { dueOccurrence, localParts } from '../src/schedule.js';

const ALL = 0b1111111, at = (iso) => Date.parse(iso);
const NINE = 21 * 60;

test('local parts', () => {
  assert.deepEqual(localParts(at('2026-12-16T12:00:00Z'), 'Asia/Tokyo'), { date: '2026-12-16', minutes: 21 * 60, dow: 3 });
});
test('due from 21:00 for 15 minutes, in the phone’s zone', () => {
  assert.equal(dueOccurrence(at('2026-12-16T11:55:00Z'), 'Asia/Tokyo', NINE, ALL), null);           // 20:55
  assert.deepEqual(dueOccurrence(at('2026-12-16T12:00:00Z'), 'Asia/Tokyo', NINE, ALL), { date: '2026-12-16' });
  assert.deepEqual(dueOccurrence(at('2026-12-16T12:10:00Z'), 'Asia/Tokyo', NINE, ALL), { date: '2026-12-16' });
  assert.equal(dueOccurrence(at('2026-12-16T12:15:00Z'), 'Asia/Tokyo', NINE, ALL), null);
  assert.equal(dueOccurrence(at('2026-12-16T12:00:00Z'), 'Europe/Oslo', NINE, ALL), null);           // 13:00 there
});
test('weekdays only', () => {
  const weekdays = 0b0111110;
  assert.ok(dueOccurrence(at('2026-12-18T12:00:00Z'), 'Asia/Tokyo', NINE, weekdays));                 // Friday
  assert.equal(dueOccurrence(at('2026-12-19T12:00:00Z'), 'Asia/Tokyo', NINE, weekdays), null);       // Saturday
});
test('23:55 checked after midnight belongs to the day before', () => {
  const r = dueOccurrence(at('2026-12-16T15:05:00Z'), 'Asia/Tokyo', 23 * 60 + 55, 1 << 3);           // Thu 00:05, Wednesday-only
  assert.deepEqual(r, { date: '2026-12-16' });
});
test('daylight saving: 21:00 Oslo is 20:00 UTC in winter, 19:00 in summer', () => {
  assert.ok(dueOccurrence(at('2026-12-16T20:00:00Z'), 'Europe/Oslo', NINE, ALL));
  assert.ok(dueOccurrence(at('2026-07-16T19:00:00Z'), 'Europe/Oslo', NINE, ALL));
  assert.equal(dueOccurrence(at('2026-07-16T20:00:00Z'), 'Europe/Oslo', NINE, ALL), null);
});
