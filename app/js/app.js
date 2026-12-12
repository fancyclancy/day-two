// Day Two: app shell, Today, the entry editor. Navigation layer ported from Oppslag (see its CLAUDE.md):
// View Transitions between pages, an iOS-style swipe-back that follows the finger, and a single history
// entry in the Home Screen app so iOS's own swipe-back has nowhere to go.
import * as db from './db.js';
import * as geo from './geo.js';
import { icon } from './icons.js';
import { WAVE } from './motifs.js';
import * as voice from './voice.js';
import * as transcribe from './transcribe.js';
import { createMap } from './map.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const view = () => $('#view');
const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// ------------------------------------------------------------------ dates
const DAY = 864e5;
const startOfDay = (ms = Date.now()) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
const startOfWeek = (ms = Date.now()) => { const d = new Date(startOfDay(ms)); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); };   // Monday
const fmt = (ms, o) => new Date(ms).toLocaleString(undefined, o);
const timeOf = (ms) => fmt(ms, { hour: 'numeric', minute: '2-digit' });
const weekday = (ms) => fmt(ms, { weekday: 'long' });
const monthName = (ms) => fmt(ms, { month: 'long' });
const isThisYear = (ms) => new Date(ms).getFullYear() === new Date().getFullYear();
const pad = (n) => String(n).padStart(2, '0');
const localInput = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
function dayLabel(ms) {
  const t = startOfDay(), d = startOfDay(ms);
  if (d === t) return 'Today';
  if (d === t - DAY) return 'Yesterday';
  return fmt(ms, { weekday: 'long', day: 'numeric', month: 'long', ...(isThisYear(ms) ? {} : { year: 'numeric' }) });
}
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

// ------------------------------------------------------------------ settings (small, kept beside the entries)
const settings = { lastJournal: null, autoLocation: true };
async function loadSettings() { Object.assign(settings, await db.getMeta('settings', {})); }
function saveSettings() { return db.setMeta('settings', { ...settings }); }

// ------------------------------------------------------------------ the page layer and swipe-back
const STANDALONE = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const BROWSER_EDGE = !STANDALONE && (/iP(hone|ad|od)/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1));
const OWN_HISTORY = STANDALONE && navigator.maxTouchPoints > 0;
const MOBILE_NAV = () => innerWidth < 1100;
function nav(hash) { if (OWN_HISTORY) location.replace(hash); else location.hash = hash; }

let pageX = 0, settleTimer = null, backTarget = null;
function placePage(x, ms = 0) {
  clearTimeout(settleTimer);
  const r = document.documentElement;
  pageX = x;
  r.style.setProperty('--page-x', x + 'px');
  r.style.setProperty('--page-p', Math.min(1, x / innerWidth).toFixed(4));
  r.style.setProperty('--page-ms', (reducedMotion() ? 0 : ms) + 'ms');
  r.classList.add('page-moving');
}
function startBackDrag() {
  const prev = navStack.length > 1 ? navStack[navStack.length - 2] : backTarget;
  const snap = snaps.get(prev);
  $('#under')?.remove();
  const u = document.createElement('div');
  u.id = 'under'; u.inert = true; u.setAttribute('aria-hidden', 'true');
  if (snap) u.innerHTML = `<div class="under-scroll" style="transform:translateY(${-snap.y}px)">${snap.view}</div>`;
  document.body.appendChild(u);
}
function endBackDrag() {
  const r = document.documentElement;
  clearTimeout(settleTimer);
  r.classList.remove('page-moving'); r.style.removeProperty('--page-x'); r.style.removeProperty('--page-p');
  pageX = 0;
  $('#under')?.remove();
}
const releaseMs = (dist, v, max) => Math.round(Math.max(180, Math.min(max, Math.abs(dist) / Math.max(Math.abs(v), .8) * 1.4)));

// ------------------------------------------------------------------ router + transitions
const routes = [
  [/^#?\/?$/, () => viewToday()],
  [/^#\/e\/([\w-]+)$/, (m) => viewEntry(m[1])],
  [/^#\/cal(?:\/(\d{4}))?$/, (m) => viewYear(m[1] ? +m[1] : new Date().getFullYear())],
  [/^#\/map(?:\/([\w-]+))?$/, (m) => viewMap(m[1] || null)],
  [/^#\/cal\/(\d{4})-(\d{2})$/, (m) => +m[2] >= 1 && +m[2] <= 12 ? viewMonth(+m[1], +m[2] - 1) : nav(`#/cal/${m[1]}`)],
];
// how deep a page sits: Today 0, year and map 1, month 2, entry 3, an entry's place on the map 4
// (deeper slides in from the right)
const depth = (hash) => /^#\/map\/./.test(hash) ? 4 : /^#\/map/.test(hash) ? 1 : /^#\/e\//.test(hash) ? 3 : /^#\/cal\/\d{4}-\d{2}$/.test(hash) ? 2 : /^#\/cal/.test(hash) ? 1 : 0;
const navStack = [location.hash || '#/'];
const scrollMem = new Map();
let lastHash = location.hash || '#/';
let cleanup = null;
// a page can ask for one thing once it's in place and scrolled (the year view centres its month);
// it's told whether a back navigation restored an earlier scroll position
let landing = null;
function land(restored) { const f = landing; landing = null; f?.(restored); }
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';

async function route() {
  const c = cleanup; cleanup = null;
  await c?.();
  closeSheet(true);
  landing = null;
  view().onclick = view().onpointerdown = null;
  const hash = location.hash || '#/';
  for (const [re, fn] of routes) {
    const m = hash.match(re);
    if (!m) continue;
    try { await fn(m); }
    catch (e) { console.error(e); view().innerHTML = `<div class="empty"><h2>Something went wrong</h2><p>${h(e.message)}</p></div>`; }
    return;
  }
  nav('#/');
}

let skipAnim = false, browserSwipeAt = -1e9, expectBack = false, linkTapAt = -1e9, swipeBack = false;
document.addEventListener('click', (e) => { if (e.target.closest('a[href^="#"]')) linkTapAt = performance.now(); }, true);
if (OWN_HISTORY) document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="#"]');
  if (!a || e.defaultPrevented || a.target) return;
  e.preventDefault(); nav(a.getAttribute('href'));
});
addEventListener('popstate', (e) => { skipAnim = !!e.hasUAVisualTransition || (BROWSER_EDGE && performance.now() - browserSwipeAt < 800); });

// a picture of each page as it's left, shown underneath while a swipe-back drags the current page away
const snaps = new Map();
function snapshotPage(hash) {
  snaps.set(hash, { view: view().outerHTML, y: scrollY });
  if (snaps.size > 12) snaps.delete(snaps.keys().next().value);
}
function goBack(fromSwipe = false) {
  if (navStack.length > 1) {
    expectBack = true; swipeBack = fromSwipe;
    if (OWN_HISTORY) location.replace(navStack[navStack.length - 2]); else history.back();
  } else go(backTarget || '#/', fromSwipe ? 'none' : 'back').then(() => { if (fromSwipe) endBackDrag(); });
}
async function onHashChange() {
  const hash = location.hash || '#/';
  const fromSwipe = swipeBack; swipeBack = false;
  const instant = skipAnim || fromSwipe; skipAnim = false;
  snapshotPage(lastHash);
  scrollMem.set(lastHash, scrollY);
  let dir;
  const isBack = expectBack || performance.now() - linkTapAt > 400;
  expectBack = false;
  if (isBack && navStack.length > 1 && navStack[navStack.length - 2] === hash) { navStack.pop(); dir = 'back'; }
  else {
    navStack.push(hash);
    const a = depth(lastHash), b = depth(hash);
    dir = b > a ? 'forward' : b < a ? 'back' : 'fade';
  }
  lastHash = hash;
  const y = dir === 'back' ? (scrollMem.get(hash) || 0) : 0;
  await transition(instant ? 'none' : dir, async () => { await route(); window.scrollTo(0, y); land(dir === 'back' && scrollMem.has(hash)); });
  if (fromSwipe) endBackDrag();
}
let navSeq = 0, activeVT = null;
async function transition(dir, fn) {
  const my = ++navSeq;
  const root = document.documentElement;
  if (dir === 'none' || !document.startViewTransition || !document.body.classList.contains('ready')) return fn();
  root.dataset.nav = reducedMotion() ? 'fade' : dir;
  const t = document.startViewTransition(fn);
  activeVT = t;
  t.ready.catch(() => {}); t.updateCallbackDone.catch(() => {});
  try { await t.finished; } catch {}
  if (my === navSeq) delete root.dataset.nav;
}
async function go(hash, dir) {
  snapshotPage(lastHash);
  scrollMem.set(lastHash, scrollY);
  history[OWN_HISTORY ? 'replaceState' : 'pushState'](null, '', hash);
  if (dir === 'back' || dir === 'none') navStack.splice(0, navStack.length, hash); else navStack.push(hash);
  lastHash = hash;
  await transition(dir, async () => { await route(); window.scrollTo(0, 0); land(false); });
}
// change the page's address without a navigation (a calendar stepping to the next month)
function swapHash(hash) {
  history.replaceState(null, '', hash);
  navStack[navStack.length - 1] = hash;
  lastHash = hash;
}

// Swipe-back follows the finger from anywhere on a deeper page (Oppslag's gesture, without the menu).
const SWIPE_LOCK = 10, FLICK = .3;
function ownsSideways(el) {
  for (let n = el; n && n !== document.body; n = n.parentElement) {
    if (n.matches?.('input,textarea,select,[contenteditable],.sheet-wrap')) return true;
    if (n.scrollWidth > n.clientWidth + 2) { const o = getComputedStyle(n).overflowX; if (o === 'auto' || o === 'scroll') return true; }
  }
  return false;
}
function setupGestures() {
  let g = null;
  const onMove = (e) => {
    if (!g) return;
    const t = e.touches[0], dx = t.clientX - g.x0, dy = t.clientY - g.y0;
    if (!g.lock) {
      if (Math.abs(dy) > SWIPE_LOCK && Math.abs(dy) > Math.abs(dx)) { stop(); return; }
      if (Math.abs(dx) < SWIPE_LOCK || Math.abs(dx) < Math.abs(dy) * 1.4) return;
      if (dx < 0) { stop(); return; }
      g.lock = true; g.x0 = t.clientX;
      activeVT?.skipTransition();
      document.activeElement?.blur?.();
      startBackDrag();
    }
    e.preventDefault();
    const now = performance.now(), dt = now - g.t;
    if (dt > 0) g.v = .7 * ((t.clientX - g.lastX) / dt) + .3 * g.v;
    g.t = now; g.lastX = t.clientX;
    placePage(Math.max(0, Math.min(innerWidth, t.clientX - g.x0)), 0);
  };
  const stop = () => { document.removeEventListener('touchmove', onMove); g = null; };
  document.addEventListener('touchstart', (e) => {
    stop();
    if (!MOBILE_NAV() || e.touches.length > 1 || depth(location.hash) === 0 || $('.sheet-wrap')) return;
    const t = e.touches[0];
    if (BROWSER_EDGE && t.clientX < 24) { browserSwipeAt = performance.now(); return; }
    if (ownsSideways(e.target) && document.activeElement === e.target) return;   // a focused field keeps its own drags
    if (e.target.closest?.('[data-scrub]')) return;   // a memo's waveform scrubs
    if (e.target.closest?.('[data-hswipe]') && t.clientX > 28) return;   // the month grid swipes between months (the edge still goes back)
    g = { x0: t.clientX, y0: t.clientY, lock: false, t: performance.now(), lastX: t.clientX, v: 0 };
    document.addEventListener('touchmove', onMove, { passive: false });
  }, { passive: true });
  const end = (cancelled) => {
    if (!g) return;
    const m = g; stop();
    if (performance.now() - m.t > 90) m.v = 0;   // the finger stopped before lifting: no flick
    if (!m.lock) return;
    const x = pageX;
    const finish = !cancelled && (m.v > FLICK || (m.v > -.15 && x > innerWidth * .33));
    const ms = releaseMs((finish ? innerWidth : 0) - x, m.v, 380);
    placePage(finish ? innerWidth : 0, ms);
    settleTimer = setTimeout(() => { if (finish) goBack(true); else endBackDrag(); }, (reducedMotion() ? 0 : ms) + 20);
  };
  document.addEventListener('touchend', () => end(false), { passive: true });
  document.addEventListener('touchcancel', () => end(true), { passive: true });
  addEventListener('scroll', () => { if (scrollX) scrollTo(0, scrollY); }, { passive: true });
}

// ------------------------------------------------------------------ sheets (bottom sheets that float)
let openSheet = null;
function sheet(html, { onClose } = {}) {
  closeSheet(true);
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';
  wrap.innerHTML = `<div class="sheet-scrim"></div><div class="sheet" role="dialog" aria-modal="true"><div class="grab" aria-hidden="true"></div>${html}</div>`;
  $('#sheet-root').appendChild(wrap);
  const s = { wrap, el: $('.sheet', wrap), onClose, prevFocus: document.activeElement };
  openSheet = s;
  $('#view').inert = true;
  const lbl = $('h2', s.el); if (lbl) { lbl.id ||= 'sheet-title'; s.el.setAttribute('aria-labelledby', lbl.id); }
  requestAnimationFrame(() => requestAnimationFrame(() => wrap.classList.add('open')));
  $('.sheet-scrim', wrap).addEventListener('click', () => closeSheet());
  // drag down from the top of the sheet to dismiss it
  let y0 = null, last = 0, t0 = 0;
  s.el.addEventListener('touchstart', (e) => { if (s.el.scrollTop > 0 || e.target.closest('input,textarea')) return; y0 = e.touches[0].clientY; last = 0; t0 = performance.now(); }, { passive: true });
  s.el.addEventListener('touchmove', (e) => {
    if (y0 === null) return;
    const dy = e.touches[0].clientY - y0;
    if (dy <= 0) { wrap.style.removeProperty('--drag'); wrap.classList.remove('dragging'); return; }
    e.preventDefault(); last = dy;
    wrap.classList.add('dragging'); wrap.style.setProperty('--drag', dy + 'px');
  }, { passive: false });
  s.el.addEventListener('touchend', () => {
    if (y0 === null) return;
    const v = last / Math.max(1, performance.now() - t0);
    y0 = null; wrap.classList.remove('dragging');
    if (last > 110 || v > .6) closeSheet(); else wrap.style.removeProperty('--drag');
  });
  return s;
}
function closeSheet(instant = false) {
  const s = openSheet; if (!s) return;
  openSheet = null;
  $('#view').inert = false;
  s.wrap.classList.remove('open');
  s.wrap.style.removeProperty('--drag');
  setTimeout(() => s.wrap.remove(), instant || reducedMotion() ? 0 : 420);
  s.onClose?.();
  if (!instant && s.prevFocus?.isConnected) s.prevFocus.focus?.({ preventScroll: true });
}
addEventListener('keydown', (e) => { if (e.key === 'Escape' && openSheet) closeSheet(); });

// ------------------------------------------------------------------ "here": place and weather for the Today header
const HERE_KEY = 'daytwo.here';
const hereCache = () => { try { return JSON.parse(localStorage.getItem(HERE_KEY) || 'null'); } catch { return null; } };
let hereBusy = null;
async function refreshHere(ask = false) {
  if (hereBusy) return hereBusy;
  return hereBusy = (async () => {
    const perm = await geo.permission();
    if (perm === 'denied' || (perm !== 'granted' && !ask)) return null;
    const r = await geo.here();
    if (r === 'denied' || !r.loc) return r;
    const v = { at: Date.now(), loc: r.loc, weather: r.weather };
    try { localStorage.setItem(HERE_KEY, JSON.stringify(v)); } catch {}
    return v;
  })().finally(() => { hereBusy = null; });
}

// ------------------------------------------------------------------ TODAY
const FILTERS = [['today', 'Today'], ['week', 'This week'], ['all', 'All']];
let filter = sessionStorage.getItem('daytwo.filter') || 'today';
let freshId = null;   // the entry just written: its card springs in once

function greeting() {
  const hr = new Date().getHours();
  return hr >= 4 && hr < 12 ? 'Good morning' : hr >= 12 && hr < 17 ? 'Good afternoon' : 'Good evening';
}
function weatherSide(here, perm) {
  if (here?.loc) {
    const w = geo.describe(here.weather);
    return `<div class="side">
      ${w ? `<div class="temp">${icon(w.icon)}<span>${h(w.temp)}</span></div><div class="place">${h(w.label)}</div>` : ''}
      <div class="place">${h(here.loc.place || here.loc.area || here.loc.country)}</div></div>`;
  }
  const now = `<div class="temp"><span>${h(timeOf(Date.now()))}</span></div>`;
  if (perm === 'denied') return `<div class="side">${now}<div class="place">Location is off</div></div>`;
  return `<div class="side"><button class="ask" data-act="here">${now}<b>${icon('locate', 16)}Add place</b></button></div>`;
}
function cardHTML(e, j) {
  let title = e.title.trim(), body = e.text.trim();
  if (!title) { const lines = body.split('\n'); title = lines.shift().trim(); body = lines.join(' ').trim(); }
  const has = (k) => e.media?.some(m => m.kind === k);
  const memos = (e.media || []).filter(m => m.kind === 'audio');
  if (!title && !body && memos.length) { title = memos.length > 1 ? `${memos.length} voice memos` : 'Voice memo'; body = memos.map(m => m.transcript).filter(Boolean).join(' '); }
  const secs = memos.reduce((t, m) => t + (m.duration || 0), 0);
  const marks = (memos.length ? `<span class="mk">${icon('mic')}<span class="num">${voice.clock(secs)}</span></span>` : '') + (has('photo') ? icon('photo') : '');
  const place = geo.placeLine(e.loc);
  return `<a class="card field j-${j.color}${e.id === freshId ? ' fresh' : ''}" href="#/e/${e.id}">
    <div class="top"><h2>${title ? h(title) : '<span class="untitled">Untitled</span>'}</h2><span class="time">${h(timeOf(e.at))}</span></div>
    ${body ? `<p class="ex">${h(body.replace(/\s+/g, ' ').slice(0, 220))}</p>` : ''}
    <div class="foot">${place ? `<span class="where">${icon('pin')}<span>${h(place)}</span></span>` : ''}${marks ? `<span class="marks">${marks}</span>` : ''}</div>
  </a>`;
}
async function entriesFor(f) {
  const now = Date.now();
  if (f === 'today') return db.entriesBetween(startOfDay(now), startOfDay(now) + DAY - 1);
  if (f === 'week') return db.entriesBetween(startOfWeek(now), startOfDay(now) + DAY - 1);
  return db.allEntries();
}
function emptyHTML(f, total) {
  const [title, text] =
    f === 'today' ? ['Nothing written yet today', total ? 'A line or two is enough. Tap + to start.' : 'Your first entry starts here. A line or two is enough.'] :
    f === 'week' ? ['A quiet week so far', 'Entries from Monday onwards show up here.'] :
    ['Your journal is empty', 'Everything you write stays on this phone.'];
  return `<div class="empty">${WAVE}<h2>${title}</h2><p>${text}</p><button class="btn inline" data-act="new">${icon('plus', 20)}Write an entry</button></div>`;
}
async function viewToday() {
  document.body.dataset.page = 'today';
  const now = Date.now();
  const [list, journals, total, perm] = await Promise.all([entriesFor(filter), db.journals(), db.countEntries(), geo.permission()]);
  const byId = new Map(journals.map(j => [j.id, j]));
  const todayCount = filter === 'today' ? list.length : (await entriesFor('today')).length;
  let cards = '';
  if (!list.length) cards = emptyHTML(filter, total);
  else if (filter === 'today') cards = list.map(e => cardHTML(e, byId.get(e.journalId) || journals[0])).join('');
  else {
    let day = null;
    const groups = [];
    for (const e of list) { if (e.day !== day) { day = e.day; groups.push([e.at, []]); } groups[groups.length - 1][1].push(e); }
    cards = groups.map(([at, es]) => `<div class="dayhead"><b>${h(dayLabel(at))}</b><span>${plural(es.length, 'entry', 'entries')}</span></div>`
      + es.map(e => cardHTML(e, byId.get(e.journalId) || journals[0])).join('')).join('');
  }
  view().innerHTML = `
    <header class="t-greet"><div><h1>${greeting()}</h1><p>${todayCount ? `${plural(todayCount, 'entry', 'entries')} today` : 'Nothing written yet today'}</p></div>
      <nav class="hbtns" aria-label="Views"><a class="round outline" href="#/map" aria-label="Map">${icon('map', 20)}</a><a class="round outline" href="#/cal/${new Date(now).getFullYear()}" aria-label="Calendar">${icon('cal', 20)}</a></nav></header>
    <div class="filters" role="group" aria-label="Show">
      ${FILTERS.map(([k, label]) => `<button class="pill" data-filter="${k}" aria-pressed="${k === filter}">${label}</button>`).join('')}
      <button class="round outline" data-act="new" aria-label="New entry">${icon('plus', 20)}</button>
    </div>
    <section class="dateblock" aria-label="Today">
      <div><div class="wd">${h(weekday(now))}</div><div class="dd">${new Date(now).getDate()}</div><div class="mm">${h(monthName(now))}</div></div>
      ${weatherSide(hereCache(), perm)}
    </section>
    <div class="cards">${cards}</div>`;
  freshId = null;
  // press and hold + to start a voice memo straight away
  const plus = $('.filters [data-act="new"]');
  let holdTimer = 0, held = false;
  plus.addEventListener('pointerdown', () => { held = false; clearTimeout(holdTimer); holdTimer = setTimeout(() => { held = true; plus.classList.add('held'); newEntry({ record: true }); }, 420); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(t => plus.addEventListener(t, () => clearTimeout(holdTimer)));
  plus.addEventListener('contextmenu', (ev) => ev.preventDefault());
  view().onpointerdown = null;
  view().onclick = async (ev) => {
    if (held && ev.target.closest('.filters [data-act="new"]')) { held = false; return; }
    const f = ev.target.closest('[data-filter]');
    if (f) { filter = f.dataset.filter; sessionStorage.setItem('daytwo.filter', filter); await transition('fade', viewToday); return; }
    const a = ev.target.closest('[data-act]');
    if (!a) return;
    if (a.dataset.act === 'new') newEntry();
    if (a.dataset.act === 'here') {
      a.classList.add('busy'); $('b', a).lastChild.textContent = 'Finding you…';
      const r = await refreshHere(true);
      const side = $('.dateblock .side');
      if (side) side.outerHTML = weatherSide(r && r.loc ? r : hereCache(), r === 'denied' ? 'denied' : await geo.permission());
    }
  };
  // a header older than 20 minutes refreshes quietly when location is already allowed
  const c = hereCache();
  if (perm === 'granted' && (!c || now - c.at > 20 * 60e3)) refreshHere().then((r) => {
    const side = $('.dateblock .side');
    if (r?.loc && side && document.body.dataset.page === 'today') side.outerHTML = weatherSide(r, 'granted');
  });
}

// ------------------------------------------------------------------ CALENDAR
// Year: twelve month tiles, each in the colour of the journal written in most that month (empty months
// stay paper), with the days that have entries marked. Month: a big grid of days filled with their
// journal's colour; tap a day to see its entries below, or write on it. Today is the ochre sun disk.
const cal = { day: null, month: null };   // the chosen day ('YYYY-MM-DD') and the last month looked at ('YYYY-MM')
const ymKey = (y, m) => `${y}-${pad(m + 1)}`;
const parseDay = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
// writing on another day: that day, at the time it is now
function dayAt(k) {
  const t = parseDay(k);
  if (t === startOfDay()) return Date.now();
  const d = new Date(t), n = new Date();
  d.setHours(n.getHours(), n.getMinutes(), 0, 0);
  return d.getTime();
}
const weekInitials = () => Array.from({ length: 7 }, (_, i) => fmt(new Date(2026, 0, 5 + i).getTime(), { weekday: 'narrow' }));   // 5 Jan 2026 is a Monday
const leadDays = (y, m) => (new Date(y, m, 1).getDay() + 6) % 7;   // weeks start on Monday, like "This week"
const daysIn = (y, m) => new Date(y, m + 1, 0).getDate();
// count entries per journal; a tie goes to the journal written in most recently (lists come newest first)
function tally(list, keyOf) {
  const out = new Map();
  for (const e of list) {
    const k = keyOf(e);
    let t = out.get(k);
    if (!t) out.set(k, t = { n: 0, j: new Map() });
    t.n++; t.j.set(e.journalId, (t.j.get(e.journalId) || 0) + 1);
  }
  return out;
}
function topJournal(counts) { let best = null, max = 0; for (const [id, n] of counts) if (n > max) { max = n; best = id; } return best; }
const stepBtns = (prevLabel, nextLabel, nextOff) => `<div class="steps">
  <button class="round outline" data-step="-1" aria-label="${h(prevLabel)}">${icon('back', 18)}</button>
  <button class="round outline" data-step="1" aria-label="${h(nextLabel)}"${nextOff ? ' disabled' : ''}>${icon('next', 18)}</button></div>`;

async function viewYear(y) {
  document.body.dataset.page = 'cal';
  backTarget = '#/';
  const thisYear = new Date().getFullYear();
  if (y > thisYear) { swapHash(`#/cal/${thisYear}`); y = thisYear; }
  const [list, journals] = await Promise.all([db.entriesBetween(new Date(y, 0, 1).getTime(), new Date(y + 1, 0, 1).getTime() - 1), db.journals()]);
  const byId = new Map(journals.map(j => [j.id, j]));
  const colorOf = (id) => (byId.get(id) || journals[0]).color;
  const days = tally(list, e => e.day), months = tally(list, e => e.day.slice(0, 7));
  const today = db.dayKey(Date.now()), nowMonth = today.slice(0, 7);
  const initials = weekInitials();
  const tiles = Array.from({ length: 12 }, (_, m) => {
    const key = ymKey(y, m), mt = months.get(key);
    const tc = mt ? colorOf(topJournal(mt.j)) : null;
    let cells = '<i class="pad"></i>'.repeat(leadDays(y, m));
    for (let d = 1; d <= daysIn(y, m); d++) {
      const k = `${key}-${pad(d)}`, t = days.get(k);
      let cls = '';
      if (t) { const c = colorOf(topJournal(t.j)); cls = `has j-${c}${c === tc ? ' same' : ''}`; }
      if (k === today) cls += ' today';
      cells += `<i class="${cls}">${d}</i>`;
    }
    const name = fmt(new Date(y, m, 1).getTime(), { month: 'long' });
    return `<a class="ytile ${tc ? `field j-${tc}` : 'blank'}${key > nowMonth ? ' later' : ''}" href="#/cal/${key}" data-m="${key}"
      aria-label="${h(name)}${mt ? ', ' + plural(mt.n, 'entry', 'entries') : ''}">
      <div class="th"><span>${h(name)}</span>${mt ? `<span class="c num">${mt.n}</span>` : ''}</div>
      <div class="mini" aria-hidden="true">${initials.map(w => `<b>${h(w)}</b>`).join('')}${cells}</div></a>`;
  }).join('');
  const sum = list.length ? `${plural(list.length, 'entry', 'entries')} on ${plural(days.size, 'day')}` : y === thisYear ? 'Nothing written yet this year' : `Nothing written in ${y}`;
  view().innerHTML = `
    <div class="pbar"><button class="round" data-act="back" aria-label="Back to Today">${icon('back')}</button></div>
    <section class="cal-head">
      <div class="wd">Calendar</div><h1 class="big num">${y}</h1>
      <div class="row"><p class="sum">${h(sum)}</p>${stepBtns(String(y - 1), String(y + 1), y >= thisYear)}</div>
    </section>
    <div class="ygrid">${tiles}</div>`;
  view().onclick = (ev) => {
    const b = ev.target.closest('[data-act="back"],[data-step]'); if (!b) return;
    if (b.dataset.act === 'back') return goBack();
    const ny = y + +b.dataset.step;
    swapHash(`#/cal/${ny}`);
    transition('fade', async () => { await viewYear(ny); window.scrollTo(0, 0); });
  };
  // arriving (not coming back to a remembered place): bring the month last looked at, or this month, into view
  landing = (restored) => {
    if (restored) return;
    const focus = cal.month?.startsWith(y + '-') ? cal.month : y === thisYear ? nowMonth : null;
    const tile = focus && $(`.ytile[data-m="${focus}"]`);
    if (!tile) return;
    const r = tile.getBoundingClientRect();
    window.scrollTo(0, Math.max(0, scrollY + r.top + r.height / 2 - innerHeight / 2));
  };
}

async function viewMonth(y, m) {
  document.body.dataset.page = 'cal';
  const journals = await db.journals();
  const byId = new Map(journals.map(j => [j.id, j]));
  const jOf = (id) => byId.get(id) || journals[0];
  const initials = weekInitials();
  view().innerHTML = `
    <div class="pbar"><button class="round" data-act="back" aria-label="Back to the year">${icon('back')}</button></div>
    <section class="cal-head"></section>
    <div class="mbody" data-hswipe></div>
    <section class="dpanel" aria-live="polite"></section>`;
  const head = $('.cal-head'), body = $('.mbody'), panel = $('.dpanel');
  let list = [], days = new Map();
  const thisYear = new Date().getFullYear();
  const mName = (yy, mm, o = { month: 'long' }) => fmt(new Date(yy, mm, 1).getTime(), o);

  function cellHTML(d) {
    const key = `${ymKey(y, m)}-${pad(d)}`, t = days.get(key), today = db.dayKey(Date.now());
    let cls = 'mday', extra = '', label = fmt(parseDay(key), { weekday: 'long', day: 'numeric', month: 'long' });
    if (t) {
      const top = topJournal(t.j);
      cls += ` has field j-${jOf(top).color}`;
      const others = [...new Set([...t.j.keys()].filter(id => id !== top).map(id => jOf(id).color))].slice(0, 3);
      const marks = others.map(c => `<b class="j-${c}"></b>`).join('') + (t.n > 1 ? `<span class="num">${t.n}</span>` : '');
      if (marks) extra = `<span class="mk">${marks}</span>`;
      label += ', ' + plural(t.n, 'entry', 'entries');
    }
    if (key === today) { cls += ' today'; label = 'Today, ' + label; }
    else if (key > today) cls += ' later';
    return `<button class="${cls}" data-day="${key}" aria-pressed="${key === cal.day}" aria-label="${h(label)}"><span class="n num">${d}</span>${extra}</button>`;
  }
  function panelHTML() {
    if (!cal.day) return `<div class="empty">${WAVE}<h2>Nothing written in ${h(mName(y, m))}</h2><p>Tap a day to write about it.</p></div>`;
    const es = list.filter(e => e.day === cal.day);
    const write = `<button class="btn quiet inline dp-write" data-act="write">${icon('plus', 20)}${cal.day === db.dayKey(Date.now()) ? 'Write an entry' : 'Write on this day'}</button>`;
    return `<div class="dp-head"><h2>${h(dayLabel(parseDay(cal.day)))}</h2>${es.length ? `<span class="num">${plural(es.length, 'entry', 'entries')}</span>` : ''}</div>
      ${es.length ? `<div class="cards">${es.map(e => cardHTML(e, jOf(e.journalId))).join('')}</div>` : `<p class="dp-none">${cal.day === db.dayKey(Date.now()) ? 'Nothing written yet today.' : 'Nothing written on this day.'}</p>`}
      ${write}`;
  }
  async function paint(dir = 0) {
    list = await db.entriesBetween(new Date(y, m, 1).getTime(), new Date(y, m + 1, 1).getTime() - 1);
    days = tally(list, e => e.day);
    const key = ymKey(y, m), today = db.dayKey(Date.now());
    cal.month = key;
    backTarget = `#/cal/${y}`;
    if (!cal.day?.startsWith(key + '-')) cal.day = today.startsWith(key + '-') ? today : (list[0]?.day || null);
    const p = m ? [y, m - 1] : [y - 1, 11], n = m < 11 ? [y, m + 1] : [y + 1, 0];
    head.innerHTML = `<div class="wd num">${y}</div><h1 class="big month">${h(mName(y, m))}</h1>
      <div class="row"><p class="sum">${list.length ? `${plural(list.length, 'entry', 'entries')} on ${plural(days.size, 'day')}` : 'Nothing written yet'}</p>${stepBtns(mName(...p, { month: 'long', year: 'numeric' }), mName(...n, { month: 'long', year: 'numeric' }), n[0] > thisYear)}</div>`;
    body.innerHTML = `<div class="wkrow" aria-hidden="true">${initials.map(w => `<span>${h(w)}</span>`).join('')}</div>
      <div class="mgrid">${'<span></span>'.repeat(leadDays(y, m))}${Array.from({ length: daysIn(y, m) }, (_, i) => cellHTML(i + 1)).join('')}</div>`;
    panel.innerHTML = panelHTML();
    freshId = null;
    if (dir && !reducedMotion()) {
      for (const el of [head, body]) { el.classList.remove('from-l', 'from-r'); void el.offsetWidth; el.classList.add(dir > 0 ? 'from-r' : 'from-l'); }
      panel.classList.remove('swap'); void panel.offsetWidth; panel.classList.add('swap');
    }
  }
  async function step(d) {
    const ny = d > 0 ? (m < 11 ? y : y + 1) : (m ? y : y - 1), nm = (m + d + 12) % 12;
    if (ny > thisYear) return;
    // the year page underneath follows when the month crosses into another year
    if (ny !== y && OWN_HISTORY && /^#\/cal\/\d{4}$/.test(navStack[navStack.length - 2] || '')) navStack[navStack.length - 2] = `#/cal/${ny}`;
    y = ny; m = nm;
    swapHash(`#/cal/${ymKey(y, m)}`);
    await paint(d);
  }
  await paint();

  view().onclick = (ev) => {
    const b = ev.target.closest('[data-act],[data-step],[data-day]'); if (!b) return;
    if (b.dataset.act === 'back') return goBack();
    if (b.dataset.act === 'write') return newEntry({ at: dayAt(cal.day) });
    if (b.dataset.step) return step(+b.dataset.step);
    if (b.dataset.day && b.dataset.day !== cal.day) {
      cal.day = b.dataset.day;
      $$('.mday', body).forEach(x => x.setAttribute('aria-pressed', x === b));
      panel.innerHTML = panelHTML();
      if (!reducedMotion()) { panel.classList.remove('swap'); void panel.offsetWidth; panel.classList.add('swap'); }
    }
  };
  // swipe across the grid for the next or previous month
  let sx = null, sy = 0;
  body.addEventListener('touchstart', (ev) => { const t = ev.touches[0]; sx = ev.touches.length === 1 && t.clientX > 28 ? t.clientX : null; sy = t.clientY; }, { passive: true });
  body.addEventListener('touchend', (ev) => {
    if (sx === null) return;
    const t = ev.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
    sx = null;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.6) step(dx < 0 ? 1 : -1);
  }, { passive: true });
}

// ------------------------------------------------------------------ MAP
// Every entry with a place, as a pin in its journal's colour (a number when several entries share the
// place); nearby pins gather into ink clusters that zoom in when tapped. A pin opens a sheet with its
// entries, and the pin being looked at turns into the sail. The map itself is made once and kept, so
// coming back from an entry finds it where it was.
let mapApi = null, mapEl = null, mapFitted = false, mapFilter = 'all';
const darkMQ = matchMedia('(prefers-color-scheme: dark)');
darkMQ.addEventListener?.('change', () => mapApi?.setDark(darkMQ.matches));

// entries within ~100 m of each other count as one place (the place-name cache uses the same rounding)
function placesFrom(list, jOf) {
  const groups = new Map();
  for (const e of list) {
    const k = `${e.loc.lat.toFixed(3)},${e.loc.lon.toFixed(3)}`;
    let g = groups.get(k);
    if (!g) groups.set(k, g = { pid: k, lat: e.loc.lat, lon: e.loc.lon, es: [] });
    g.es.push(e);
  }
  return [...groups.values()].map(g => ({ ...g, n: g.es.length, color: jOf(topJournal(tally(g.es, () => 0).get(0).j)).color, label: geo.placeLine(g.es[0].loc) }));
}

async function viewMap(focusId) {
  document.body.dataset.page = 'map';
  backTarget = focusId ? `#/e/${focusId}` : '#/';
  const [all, journals] = await Promise.all([db.allEntries(), db.journals()]);
  const byId = new Map(journals.map(j => [j.id, j]));
  const jOf = (id) => byId.get(id) || journals[0];
  const located = all.filter(e => e.loc && Number.isFinite(e.loc.lat) && Number.isFinite(e.loc.lon));
  const used = journals.filter(j => located.some(e => e.journalId === j.id));
  if (mapFilter !== 'all' && !used.some(j => j.id === mapFilter)) mapFilter = 'all';
  const focus = focusId && located.find(e => e.id === focusId);
  if (focus) mapFilter = 'all';
  view().innerHTML = `
    <div class="map-wrap" data-hswipe></div>
    <div class="mapbar">
      <button class="round float" data-act="back" aria-label="Back">${icon('back')}</button>
      ${used.length > 1 ? `<div class="mfilters" role="group" aria-label="Journal" data-hswipe>
        <button class="pill" data-j="all" aria-pressed="${mapFilter === 'all'}">All</button>
        ${used.map(j => `<button class="pill j-${j.color}" data-j="${j.id}" aria-pressed="${mapFilter === j.id}"><span class="dot"></span>${h(j.name)}</button>`).join('')}</div>` : ''}
    </div>
    <div class="map-note" role="status" hidden></div>`;
  const wrap = $('.map-wrap'), note = $('.map-note');
  const showNote = (title, text, retry = false) => {
    note.hidden = false;
    note.innerHTML = `<h2>${title}</h2><p>${text}</p>${retry ? '<button class="pill sm" data-act="retry">Try again</button>' : ''}`;
  };
  view().onclick = (ev) => {
    const b = ev.target.closest('[data-act],[data-j]'); if (!b) return;
    if (b.dataset.act === 'back') return goBack();
    if (b.dataset.act === 'retry') return viewMap(focusId);
    if (b.dataset.j && b.dataset.j !== mapFilter) {
      mapFilter = b.dataset.j;
      $$('.mfilters .pill').forEach(x => x.setAttribute('aria-pressed', x === b));
      const ps = current();
      mapApi?.setPlaces(ps);
      mapApi?.fit(ps, { animate: !reducedMotion() });
    }
  };
  const current = () => placesFrom(mapFilter === 'all' ? located : located.filter(e => e.journalId === mapFilter), jOf);

  mapEl ||= Object.assign(document.createElement('div'), { className: 'map-canvas' });
  wrap.appendChild(mapEl);
  cleanup = () => { closeSheet(true); mapEl?.remove(); };
  // the page shows at once; the map library (first time) and its tiles arrive behind it
  startMap();
  async function startMap() {
    if (!mapApi) {
      if (!navigator.onLine) { showNote('The map needs a connection', 'Your entries are all here; the map itself is drawn from the internet. Try again when you are online.', true); return; }
      try {
        const here = hereCache()?.loc;
        const start = focus ? { center: [focus.loc.lon, focus.loc.lat], zoom: 13 } : !located.length && here ? { center: [here.lon, here.lat], zoom: 10 } : {};
        mapApi = await createMap(mapEl, { dark: darkMQ.matches, ...start, onPlace: (pid) => openPlace(pid) });
      } catch (err) {
        console.warn(err);
        mapEl.remove(); mapEl = null;
        showNote('The map didn\'t load', 'It needs a connection the first time. Check you are online and try again.', true);
        return;
      }
    } else requestAnimationFrame(() => mapApi.resize());
    if (document.body.dataset.page !== 'map') return;   // left while the map was loading

    const places = current();
    await mapApi.ready;
    mapApi.setPlaces(places);
    if (focus) {
      const pid = placesFrom([focus], jOf)[0].pid;
      mapApi.focus(focus.loc.lat, focus.loc.lon);
      mapApi.select(pid);
    } else {
      mapApi.select(null);
      if (!mapFitted) mapApi.fit(places);
    }
    mapFitted = true;
    if (!located.length) showNote('No places yet', settings.autoLocation
      ? 'Entries you write with a place show up here. Day Two adds where you are when you start an entry.'
      : 'Entries with a place show up here. Add one from the place button at the top of an entry.');
  }

  function openPlace(pid) {
    const g = current().find(p => p.pid === pid); if (!g) return;
    mapApi.select(pid);
    const first = g.es[g.es.length - 1].at, last = g.es[0].at;
    const month = (t) => fmt(t, { month: 'long', year: 'numeric' });
    const when = startOfDay(first) === startOfDay(last) ? fmt(last, { day: 'numeric', month: 'long', year: 'numeric' })
      : month(first) === month(last) ? month(last) : `${fmt(first, { month: 'short', year: 'numeric' })} – ${fmt(last, { month: 'short', year: 'numeric' })}`;
    // cards under their days, newest first, as on Today's "All"
    let day = null, list = '';
    for (const e of g.es) {
      if (e.day !== day) { day = e.day; list += `<div class="dayhead"><b>${h(dayLabel(e.at))}</b></div>`; }
      list += cardHTML(e, jOf(e.journalId));
    }
    sheet(`<h2>${h(g.label || 'A place without a name')}</h2>
      <p class="sub num">${plural(g.n, 'entry', 'entries')} · ${h(when)}</p>
      <div class="cards">${list}</div>`,
    { onClose: () => { if (document.body.dataset.page === 'map') mapApi.select(focus ? placesFrom([focus], jOf)[0].pid : null); } });
  }
}

// ------------------------------------------------------------------ ENTRY EDITOR
// A new entry lives only in memory until something is written; leaving it empty discards it.
const drafts = new Map();
async function newEntry({ record = false, at = Date.now() } = {}) {
  const journals = await db.journals();
  const jid = journals.some(j => j.id === settings.lastJournal) ? settings.lastJournal : journals[0].id;
  const e = db.newEntry(jid, at);
  e.isNew = true;
  e.recordNow = record;
  drafts.set(e.id, e);
  // where you are now only belongs to an entry about now (one written for another day gets no place)
  if (settings.autoLocation && Math.abs(Date.now() - at) < 3 * 3600e3) locate(e);
  nav(`#/e/${e.id}`);
}
// fill in place and weather for an entry (in the background; the editor updates if it's open)
async function locate(e, { fresh = false } = {}) {
  e.locating = true; paintSide(e);
  const r = await geo.here({ fresh });
  e.locating = false;
  if (r === 'denied') { e.locDenied = true; paintSide(e); return; }
  if (r.loc) {
    e.loc = r.loc;
    // weather only when the entry is about now (within three hours); past entries keep the place only
    e.weather = Math.abs(Date.now() - e.at) < 3 * 3600e3 ? r.weather : e.weather;
    try { localStorage.setItem(HERE_KEY, JSON.stringify({ at: Date.now(), loc: r.loc, weather: r.weather })); } catch {}
    if (!e.isNew) await store(e);
  }
  paintSide(e);
}
const stripTransient = (e) => { const { isNew, locating, locDenied, recordNow, ...rest } = e; return rest; };
// save without the editor's own flags, and carry the stored day and edit time back
async function store(e, opts) { const s = await db.saveEntry(stripTransient(e), opts); e.updated = s.updated; e.day = s.day; return e; }
let editing = null;   // the entry open in the editor

function sideHTML(e) {
  const w = geo.describe(e.weather);
  const place = geo.placeLine(e.loc);
  let btn;
  if (e.locating) btn = `<span class="add busy">${icon('locate', 18)}Finding place…</span>`;
  else if (place) btn = `${w ? `<span class="temp">${icon(w.icon)}${h(w.temp)}</span>` : ''}<span class="pl">${h(place)}</span>`;
  else btn = `<span class="add">${icon('pin', 18)}Add place</span>`;
  return `<div class="time">${h(timeOf(e.at))}</div><button data-act="place" aria-label="Place${place ? ': ' + h(place) : ''}">${btn}</button>`;
}
function paintSide(e) { if (editing === e) { const s = $('.ed-side'); if (s) s.innerHTML = sideHTML(e); } }
function dateHTML(e) {
  return `<div class="wd">${h(weekday(e.at))}</div><div class="dd">${new Date(e.at).getDate()}</div><div class="mm">${h(monthName(e.at))}</div>
    ${isThisYear(e.at) ? '' : `<div class="yy">${new Date(e.at).getFullYear()}</div>`}`;
}

async function viewEntry(id) {
  document.body.dataset.page = 'entry';
  backTarget = '#/';
  const e = drafts.get(id) || await db.entry(id);
  if (!e) { view().innerHTML = `<div class="empty">${WAVE}<h2>This entry isn't here</h2><p>It may have been deleted.</p><a class="btn inline" href="#/">Back to Today</a></div>`; return; }
  drafts.delete(id);
  editing = e;
  let j = await db.journal(e.journalId);
  view().innerHTML = `
    <div class="ed-bar">
      <button class="round" data-act="back" aria-label="Back">${icon('back')}</button>
      <button class="jpick j-${j.color}" data-act="journal" aria-label="Journal: ${h(j.name)}"><span class="dot"></span><span>${h(j.name)}</span>${icon('down')}</button>
      <div class="right"><button class="pill solid done" data-act="done" hidden>Done</button><button class="round" data-act="delete" aria-label="Delete entry">${icon('trash')}</button></div>
    </div>
    <section class="ed-field field j-${j.color}">
      <label class="ed-date"><span class="ed-date-text">${dateHTML(e)}</span><input type="datetime-local" aria-label="Date and time" value="${localInput(e.at)}"></label>
      <div class="ed-side">${sideHTML(e)}</div>
    </section>
    <textarea class="ed-title" rows="1" placeholder="Title" aria-label="Title" autocomplete="off" enterkeyhint="next">${h(e.title)}</textarea>
    <section class="memos" aria-label="Voice memos">${e.media.filter(m => m.kind === 'audio').map(memoHTML).join('')}</section>
    <textarea class="ed-text" placeholder="What happened today?" aria-label="Entry">${h(e.text)}</textarea>
    <p class="ed-foot"></p>
    <div class="ed-tools"><div class="in">
      <button class="tool" data-act="record"><span class="sun">${icon('mic', 18)}</span><span>Record</span></button>
    </div></div>`;
  const title = $('.ed-title'), text = $('.ed-text'), done = $('[data-act="done"]'), foot = $('.ed-foot');
  const grow = (el = text) => { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; };
  const footText = () => { foot.textContent = e.isNew ? 'Saved on this phone as you write.' : `Saved on this phone · edited ${fmt(e.updated, { day: 'numeric', month: 'short' })}, ${timeOf(e.updated)}`; };
  grow(); grow(title); footText();

  let timer = null;
  const save = async () => {
    clearTimeout(timer); timer = null;
    e.title = title.value; e.text = text.value;
    if (db.isEmpty(e)) { if (!e.isNew) { await db.deleteEntry(e.id); e.isNew = true; } return; }
    const first = e.isNew;
    e.isNew = false;
    await store(e);
    if (first) { freshId = e.id; db.persist(); }
    footText();
  };
  const later = () => { clearTimeout(timer); timer = setTimeout(save, 350); };
  // the title wraps like the body but stays one paragraph: pasted line breaks become spaces
  title.addEventListener('input', () => { if (title.value.includes('\n')) title.value = title.value.replace(/\s*\n\s*/g, ' '); grow(title); later(); });
  text.addEventListener('input', () => { grow(); later(); });
  title.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); text.focus(); } });
  const typing = () => { const t = document.activeElement === title || document.activeElement === text; done.hidden = !t; document.body.classList.toggle('typing', t); };
  [title, text].forEach(el => { el.addEventListener('focus', typing); el.addEventListener('blur', () => setTimeout(typing, 0)); });
  const flush = () => { if (timer || document.visibilityState === 'hidden') save(); };
  document.addEventListener('visibilitychange', flush);
  addEventListener('pagehide', flush);

  // date and time: the native picker sits over the date
  const dt = $('.ed-date input');
  dt.addEventListener('click', () => { try { dt.showPicker?.(); } catch {} });
  dt.addEventListener('change', () => {
    if (!dt.value) { dt.value = localInput(e.at); return; }
    e.at = new Date(dt.value).getTime();
    $('.ed-date-text').innerHTML = dateHTML(e); paintSide(e);
    if (!e.isNew) save();
  });

  view().onclick = async (ev) => {
    const a = ev.target.closest('[data-act]'); if (!a) return;
    const act = a.dataset.act;
    if (act === 'back') goBack();
    if (act === 'done') { document.activeElement?.blur(); }
    if (act === 'delete') confirmDelete(e);
    if (act === 'journal') pickJournal(e, async (nj) => {
      j = nj; e.journalId = nj.id;
      settings.lastJournal = nj.id; saveSettings();
      for (const el of [$('.jpick'), $('.ed-field')]) el.className = el.className.replace(/\bj-\w+/, 'j-' + nj.color);
      $('.jpick').setAttribute('aria-label', 'Journal: ' + nj.name);
      $('.jpick span:nth-child(2)').textContent = nj.name;
      if (!e.isNew) save();
    });
    if (act === 'place') placeSheet(e);
    if (act === 'record') record();
    const memoEl = a.closest('.memo'), m = memoEl && e.media.find(x => x.id === memoEl.dataset.m);
    if (!m) return;
    if (act === 'play') { if (!voice.player.has(m.id)) await prepare(m); voice.player.toggle(m.id, tick(m)); }
    if (act === 'memo-menu') memoMenu(m);
    if (act === 'transcribe') askTranscribe(m);
    if (act === 'retry') { if (m.tstate === 'error') { m.tstate = 'queued'; await store(e, { touch: false }); paintMemo(m); } transcribe.enqueue(e.id, m.id); }
    if (act === 'add-tx' && m.transcript && !m.added) {
      const cur = text.value.trimEnd();
      text.value = (cur ? cur + '\n\n' : '') + m.transcript;
      m.added = true; grow(); await save(); paintMemo(m);
    }
  };

  // ---- voice memos
  const memoEl = (m) => $(`.memo[data-m="${m.id}"]`);
  function paintMemo(m) { const el = memoEl(m); if (el) $('.memo-text', el).innerHTML = memoTextHTML(m); }
  // the play head: how far along, the time, and play/pause
  const tick = (m) => () => {
    const el = memoEl(m); if (!el) return;
    const t = voice.player.time(m.id), playing = voice.player.playing(m.id);
    el.style.setProperty('--p', Math.min(1, t / (m.duration || 1)).toFixed(4));
    el.classList.toggle('playing', !!playing);
    $('.memo-time', el).textContent = playing || t > .05 ? voice.clock(t) : voice.clock(m.duration);
    $('.memo-play', el).setAttribute('aria-label', playing ? 'Pause voice memo' : 'Play voice memo');
  };
  // load each memo's audio before it's tapped (iOS only starts playback inside the tap itself)
  const prepare = async (m) => { const r = await db.getMedia(m.id); if (r) voice.player.prepare(m.id, r.data, r.mime); };
  e.media.filter(m => m.kind === 'audio').forEach(prepare);
  fitWaves(e.media);
  const refit = () => fitWaves(e.media);
  addEventListener('resize', refit);
  // drag along the waveform to move through the memo
  view().onpointerdown = (ev) => {
    const w = ev.target.closest('[data-scrub]'); if (!w) return;
    const m = e.media.find(x => x.id === w.closest('.memo').dataset.m); if (!m) return;
    const r = w.getBoundingClientRect();
    const to = (x) => voice.player.seek(m.id, Math.max(0, Math.min(1, (x - r.left) / r.width)) * (m.duration || 0), tick(m));
    if (!voice.player.has(m.id)) { prepare(m).then(() => to(ev.clientX)); return; }
    to(ev.clientX);
    w.setPointerCapture?.(ev.pointerId);
    const move = (mv) => to(mv.clientX);
    const up = () => { w.removeEventListener('pointermove', move); w.removeEventListener('pointerup', up); w.removeEventListener('pointercancel', up); };
    w.addEventListener('pointermove', move); w.addEventListener('pointerup', up); w.addEventListener('pointercancel', up);
  };
  const unsub = transcribe.subscribe(() => e.media.forEach(m => m.kind === 'audio' && paintMemo(m)));

  function record() {
    document.activeElement?.blur?.();
    recordSheet(async (r) => {
      const data = await r.blob.arrayBuffer();
      if (data.byteLength < 800 || r.seconds < .5) return;   // a tap, not a memo
      let a;
      try { a = await voice.analyse(data); } catch (err) { console.warn(err); a = { duration: r.seconds, peaks: [] }; }
      const m = { id: db.uid(), kind: 'audio', at: Date.now(), duration: Math.round(a.duration * 10) / 10, peaks: a.peaks, transcript: '' };
      await db.putMedia({ id: m.id, entryId: e.id, kind: 'audio', mime: r.mime, data, created: Date.now() });
      if (whisperOn) m.tstate = 'queued';
      e.media.push(m);
      await save();
      voice.player.prepare(m.id, data, r.mime);
      $('.memos').insertAdjacentHTML('beforeend', memoHTML(m));
      memoEl(m)?.classList.add('fresh');
      fitWaves(e.media);
      if (whisperOn) transcribe.enqueue(e.id, m.id);
    });
  }
  function memoMenu(m) {
    const s = sheet(`<h2>Voice memo</h2><p class="sub">${h(voice.clock(m.duration))} · recorded ${h(timeOf(m.at))}</p>
      <ul class="opts">
        ${m.transcript ? `<li><button class="opt" data-x="copy">${icon('lines')}Copy transcript</button></li>` : ''}
        <li><button class="opt danger" data-x="del">${icon('trash')}Delete voice memo</button></li>
      </ul>`);
    s.el.addEventListener('click', async (ev) => {
      const b = ev.target.closest('[data-x]'); if (!b) return;
      if (b.dataset.x === 'copy') { try { await navigator.clipboard.writeText(m.transcript); } catch {} closeSheet(); return; }
      if (b.dataset.x === 'del' && !b.classList.contains('sure')) { b.classList.add('sure'); b.lastChild.textContent = 'Tap again to delete'; return; }
      closeSheet();
      voice.player.forget(m.id);
      e.media = e.media.filter(x => x.id !== m.id);
      memoEl(m)?.remove();
      await transcribe.dequeue(m.id);
      await db.deleteMedia(m.id);
      await save();
    });
  }
  function askTranscribe(m) {
    const s = sheet(`<h2>Transcribe voice memos</h2>
      <p class="sub">Day Two can turn your memos into text on this phone, using the Whisper speech model (English). The model is a one-time download of about ${transcribe.MODEL_MB} MB, best on Wi-Fi. After that it works offline, and your recordings never leave the phone.</p>
      <div class="actions"><button class="btn" data-x="go">Download and transcribe</button><button class="btn quiet" data-x="cancel">Not now</button></div>`);
    s.el.addEventListener('click', async (ev) => {
      const b = ev.target.closest('[data-x]'); if (!b) return;
      closeSheet();
      if (b.dataset.x !== 'go') return;
      whisperOn = true;
      // this entry's memos go first; later memos transcribe on their own
      for (const x of e.media) if (x.kind === 'audio' && x.tstate !== 'done') x.tstate = 'queued';
      await store(e, { touch: false });
      for (const x of e.media) if (x.tstate === 'queued') await transcribe.enqueue(e.id, x.id);
      await transcribe.turnOn();
      e.media.forEach(x => x.kind === 'audio' && paintMemo(x));
    });
  }
  // a brand-new entry opens ready to type (iOS only raises the keyboard inside the tap's own task, so
  // this works in a browser tab and on desktop; on the phone one tap on the page starts writing)
  if (e.recordNow) { e.recordNow = false; record(); }
  else if (e.isNew) requestAnimationFrame(() => text.focus({ preventScroll: true }));

  cleanup = async () => {
    document.removeEventListener('visibilitychange', flush);
    removeEventListener('pagehide', flush);
    document.body.classList.remove('typing');
    removeEventListener('resize', refit);
    unsub();
    voice.player.clear();
    await save();
    editing = null;
  };
}

// ------------------------------------------------------------------ VOICE MEMOS
let whisperOn = false;
function memoHTML(m) {
  return `<div class="memo" data-m="${m.id}">
    <div class="memo-row">
      <button class="memo-play" data-act="play" aria-label="Play voice memo">${icon('play', 20).replace('class="ic"', 'class="ic i-play"')}${icon('pause', 20).replace('class="ic"', 'class="ic i-pause"')}</button>
      <div class="memo-wave" data-scrub></div>
      <span class="memo-time num">${voice.clock(m.duration)}</span>
      <button class="memo-more" data-act="memo-menu" aria-label="Voice memo options">${icon('more', 20)}</button>
    </div>
    <div class="memo-text" aria-live="polite">${memoTextHTML(m)}</div>
  </div>`;
}
// waveforms are drawn once the memo is on screen, at the width it has there
function fitWaves(list) {
  for (const w of $$('.memo-wave')) {
    const m = list.find(x => x.id === w.closest('.memo').dataset.m), W = Math.round(w.clientWidth);
    if (!m || !W || +w.dataset.w === W) continue;
    w.dataset.w = W;
    const svg = voice.waveSVG(m.peaks, W);
    w.innerHTML = `${svg}<div class="played">${svg}</div>`;
  }
}
function memoTextHTML(m) {
  const st = transcribe.status;
  if (m.tstate === 'done') {
    if (!m.transcript) return `<p class="tx-note">No speech heard in this memo.</p>`;
    return `<p class="tx">${h(m.transcript)}</p>
      <div class="tx-acts">${m.added ? `<span class="tx-added">${icon('check', 16)}Added to the entry</span>` : `<button class="pill sm" data-act="add-tx">${icon('plus', 16)}Add to entry</button>`}</div>`;
  }
  if (st.current === m.id) {
    if (st.phase === 'model') {
      const pct = Math.round(st.progress * 100);
      return `<p class="tx-note">Getting the speech model ready${pct > 0 && pct < 99 ? ` · ${pct}%` : '…'}</p><div class="bar" aria-hidden="true"><i style="width:${Math.max(3, pct)}%"></i></div>`;
    }
    return `<p class="tx-note working">Transcribing…</p>`;
  }
  if (m.tstate === 'queued') {
    if (st.error === 'offline') return `<p class="tx-note">Waiting for a connection to download the speech model.</p>`;
    if (st.error === 'model') return `<p class="tx-note">The speech model didn't load.</p><div class="tx-acts"><button class="pill sm" data-act="retry">Try again</button></div>`;
    return `<p class="tx-note">Waiting to transcribe…</p>`;
  }
  if (m.tstate === 'error') return `<p class="tx-note">This memo couldn't be transcribed.</p><div class="tx-acts"><button class="pill sm" data-act="retry">Try again</button></div>`;
  return `<div class="tx-acts"><button class="pill sm" data-act="transcribe">${icon('lines', 16)}Transcribe</button></div>`;
}

// The recorder: a sheet with the time, a live waveform and the sun-disk button (pause / resume). Done, a
// tap on the scrim or a drag down all keep the memo; only Discard (tapped twice) throws it away.
function recordSheet(onSave) {
  if (!voice.canRecord()) {
    const s = sheet(`<h2>Recording isn't available</h2><p class="sub">This browser can't record audio. Open Day Two from your Home Screen, or in Safari.</p>
      <div class="actions"><button class="btn quiet" data-close>Close</button></div>`);
    $('[data-close]', s.el).addEventListener('click', () => closeSheet());
    return;
  }
  const rec = new voice.Recorder();
  let over = false, raf = 0, lastPush = 0;
  const levels = [];
  const s = sheet(`<h2 class="vh">Voice memo</h2>
    <div class="rec">
      <div class="rec-time num" aria-live="off">0:00</div>
      <p class="rec-state"><span class="rdot"></span><span class="rlabel">Starting…</span></p>
      <canvas class="rec-wave" aria-hidden="true"></canvas>
      <div class="rec-ctl">
        <button class="rec-x" data-r="cancel">Discard</button>
        <button class="rec-btn" data-r="toggle" aria-label="Pause" disabled><span class="disk"></span><span class="glyph">${icon('pause', 30).replace('class="ic"', 'class="ic i-pause"')}${icon('mic', 30).replace('class="ic"', 'class="ic i-mic"')}</span></button>
        <button class="pill solid rec-done" data-r="done" disabled>Done</button>
      </div>
    </div>`, { onClose: () => finish(true) });
  const el = s.el, cv = $('.rec-wave', el), timeEl = $('.rec-time', el), label = $('.rlabel', el), btn = $('.rec-btn', el);
  el.classList.add('rec-sheet');
  // iOS lets the level meter start only inside a tap: the finger lifting off + is enough
  const unlock = () => rec.unlock();
  document.addEventListener('touchend', unlock, true); document.addEventListener('click', unlock, true);

  async function finish(keep) {
    if (over) return; over = true;
    cancelAnimationFrame(raf);
    document.removeEventListener('touchend', unlock, true); document.removeEventListener('click', unlock, true);
    if (openSheet?.el === el) closeSheet();
    if (rec.state === 'idle') return;
    if (!keep) { rec.cancel(); return; }
    const r = await rec.stop();
    try { await onSave(r); } catch (err) { console.error(err); }
  }
  rec.onInterrupt = () => finish(true);

  const draw = (now) => {
    if (over) return;
    const t = rec.elapsed();
    timeEl.textContent = voice.clock(Math.floor(t));
    if (t >= voice.MAX_SECONDS) { finish(true); return; }
    const lv = rec.level();
    btn.style.setProperty('--lv', lv.toFixed(3));
    if (now - lastPush > 70) { lastPush = now; if (rec.state === 'recording') levels.push(lv); if (levels.length > 400) levels.splice(0, 200); }
    const dpr = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
    if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    g.strokeStyle = getComputedStyle(cv).color; g.lineWidth = 3; g.lineCap = 'round';
    g.beginPath();
    const n = Math.floor(W / 6);
    for (let i = 0; i < n; i++) {
      const v = levels[levels.length - n + i];
      const x = i * 6 + 3, hh = v == null ? 1.5 : Math.max(1.5, v * (H - 6));
      g.moveTo(x, H / 2 - hh / 2); g.lineTo(x, H / 2 + hh / 2);
    }
    g.globalAlpha = 1; g.stroke();
    raf = requestAnimationFrame(draw);
  };

  el.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-r]'); if (!b || over) return;
    const r = b.dataset.r;
    if (r === 'done') finish(true);
    if (r === 'toggle') {
      if (rec.state === 'recording') rec.pause(); else rec.resume();
      const rec_ = rec.state === 'recording';
      el.classList.toggle('paused', !rec_); label.textContent = rec_ ? 'Recording' : 'Paused';
      btn.setAttribute('aria-label', rec_ ? 'Pause' : 'Resume');
    }
    if (r === 'cancel') {
      if (rec.elapsed() < 3 || b.classList.contains('sure')) { finish(false); return; }
      b.classList.add('sure'); b.textContent = 'Tap again to discard';
      setTimeout(() => { b.classList.remove('sure'); b.textContent = 'Discard'; }, 3000);
    }
  });

  rec.start().then(() => {
    if (over) { rec.cancel(); return; }
    label.textContent = 'Recording';
    btn.disabled = false; $('.rec-done', el).disabled = false;
    raf = requestAnimationFrame(draw);
  }).catch((err) => {
    over = true; rec.release();
    const denied = err?.name === 'NotAllowedError' || err?.name === 'SecurityError';
    $('.rec', el).innerHTML = `<div class="rec-err"><h3>${denied ? 'Day Two can\'t use the microphone' : 'The microphone didn\'t start'}</h3>
      <p class="sub">${denied ? 'Allow it in Settings › Apps › Safari › Microphone, then try again.' : h(err?.message || 'Try again in a moment.')}</p>
      <div class="actions"><button class="btn quiet" data-close>Close</button></div></div>`;
    $('[data-close]', el).addEventListener('click', () => closeSheet());
  });
}

function confirmDelete(e) {
  if (e.isNew && db.isEmpty({ ...e, title: $('.ed-title').value, text: $('.ed-text').value })) { goBack(); return; }
  const s = sheet(`<h2>Delete this entry?</h2><p class="sub">It will be removed from this phone. This can't be undone.</p>
    <div class="actions"><button class="btn danger" data-x="del">${icon('trash', 20)}Delete entry</button><button class="btn quiet" data-x="cancel">Cancel</button></div>`);
  s.el.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-x]'); if (!b) return;
    if (b.dataset.x === 'cancel') return closeSheet();
    closeSheet(true);
    await db.deleteEntry(e.id);
    $('.ed-title').value = ''; $('.ed-text').value = ''; e.media = [];
    e.isNew = true;   // nothing left to save on the way out
    goBack();
  });
}

async function pickJournal(e, onPick) {
  const journals = await db.journals();
  const s = sheet(`<h2>Journal</h2><ul class="opts">
    ${journals.map(j => `<li><button class="opt j-${j.color}" data-j="${j.id}"><span class="dot"></span>${h(j.name)}${j.id === e.journalId ? `<span class="tick">${icon('check')}</span>` : ''}</button></li>`).join('')}
    <li><button class="opt" data-j="new">${icon('plus')}New journal</button></li></ul>`);
  s.el.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-j]'); if (!b) return;
    if (b.dataset.j === 'new') return newJournalSheet(onPick);
    const nj = journals.find(j => j.id === b.dataset.j);
    closeSheet(); onPick(nj);
  });
}
async function newJournalSheet(onPick) {
  const used = new Set((await db.journals()).map(j => j.color));
  let color = db.JOURNAL_COLORS.find(c => !used.has(c)) || 'teal';
  const names = { teal: 'Teal', terracotta: 'Terracotta', lavender: 'Lavender', ochre: 'Ochre', oxblood: 'Oxblood', sage: 'Sage', pink: 'Dusty pink', jade: 'Jade', slate: 'Slate', ink: 'Ink' };
  const s = sheet(`<h2>New journal</h2><form class="form">
    <input class="input" name="name" placeholder="Name, like Work or Garden" aria-label="Journal name" maxlength="40" autocomplete="off" required>
    <div class="swatches" role="radiogroup" aria-label="Colour">${db.JOURNAL_COLORS.map(c => `<button type="button" class="swatch j-${c}" role="radio" aria-checked="${c === color}" aria-label="${names[c]}" data-c="${c}"></button>`).join('')}</div>
    <button class="btn" type="submit">Create journal</button></form>`);
  const form = $('form', s.el);
  form.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-c]'); if (!b) return;
    color = b.dataset.c; $$('.swatch', form).forEach(x => x.setAttribute('aria-checked', x === b));
  });
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const name = form.name.value.trim(); if (!name) return;
    const j = await db.addJournal(name, color);
    closeSheet(); onPick(j);
  });
  setTimeout(() => form.name.focus(), 60);
}

async function placeSheet(e) {
  const perm = await geo.permission();
  const place = geo.placeLine(e.loc), w = geo.describe(e.weather);
  const s = sheet(`<h2>${place ? h(place) : 'No place yet'}</h2>
    <p class="sub">${place ? [w ? `${w.temp} · ${w.label}` : '', e.loc.country].filter(Boolean).map(h).join(' · ') : 'Add where you are to this entry.'}</p>
    <ul class="opts">
      <li><button class="opt" data-p="here">${icon('locate')}Use where I am now</button></li>
      ${place && !e.isNew ? `<li><button class="opt" data-p="map">${icon('map')}Show on map</button></li>` : ''}
      ${place ? `<li><button class="opt" data-p="remove">${icon('close')}Remove place and weather</button></li>` : ''}
    </ul>
    <label class="toggle-row"><span>Add place to new entries</span><input class="switch" type="checkbox" ${settings.autoLocation ? 'checked' : ''}></label>
    <p class="note">${perm === 'denied' || e.locDenied ? 'Location is turned off for Day Two. Turn it on in Settings › Privacy & Security › Location Services › Safari Websites.' : 'Only your coordinates are sent, to OpenStreetMap for the place name and Open-Meteo for the weather. Your writing stays on this phone.'}</p>`);
  s.el.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-p]'); if (!b) return;
    closeSheet();
    if (b.dataset.p === 'remove') { e.loc = null; e.weather = null; paintSide(e); if (!e.isNew) store(e); }
    if (b.dataset.p === 'here') locate(e, { fresh: true });
    if (b.dataset.p === 'map') nav(`#/map/${e.id}`);
  });
  $('.switch', s.el).addEventListener('change', (ev) => { settings.autoLocation = ev.target.checked; saveSettings(); });
}

// ------------------------------------------------------------------ boot
async function boot() {
  setupGestures();
  addEventListener('scroll', () => document.body.classList.toggle('scrolled', scrollY > 4), { passive: true });
  try {
    await db.journals();
    await loadSettings();
  } catch (e) {
    const m = $('#splash-msg'); m.hidden = false; m.textContent = 'Day Two could not open its storage: ' + e.message; return;
  }
  whisperOn = await transcribe.isOn();
  transcribe.setResultHandler(async (entryId, mediaId, patch) => {
    const target = editing?.id === entryId ? editing : await db.entry(entryId);
    const m = target?.media?.find(x => x.id === mediaId); if (!m) return;
    Object.assign(m, patch);
    if (target === editing) { if (!editing.isNew) await store(editing, { touch: false }); }
    else await db.saveEntry(target, { touch: false });
  });
  setTimeout(() => transcribe.pump(), 1500);
  // an entry link from an earlier session that was never written in: start on Today instead
  if (/^#\/e\//.test(location.hash) && !(await db.entry(location.hash.slice(4)))) { history.replaceState(null, '', '#/'); navStack[0] = lastHash = '#/'; }
  addEventListener('hashchange', onHashChange);
  await route();
  land(false);
  // a cold start shows the launch screen for at least a moment, then dissolves it; resumes never see it
  const hold = 300 - performance.now();
  if (hold > 0 && !document.documentElement.classList.contains('no-splash')) await new Promise(r => setTimeout(r, hold));
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  document.body.classList.add('ready');
  setTimeout(() => $('#splash')?.remove(), 500);

  // Today's greeting, date and header drift as the app sits open for hours: redraw on return
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hiddenAt = Date.now();
    else if (document.body.dataset.page === 'today' && Date.now() - hiddenAt > 60e3 && !openSheet) viewToday();
  });

  // (not on localhost, where a cached shell would hide every edit; add ?sw to the URL to test it there)
  const devHost = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && !location.search.includes('sw');
  if ('serviceWorker' in navigator && location.protocol !== 'file:' && !devHost) {
    // A new release installs in the background; once it takes over, switch to it the next time the app
    // goes to the background, without the launch screen (Oppslag's pattern).
    const hadController = !!navigator.serviceWorker.controller;
    let pending = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || pending) return;
      pending = true;
      document.addEventListener('visibilitychange', async () => {
        if (document.visibilityState !== 'hidden') return;
        await cleanup?.();   // save what's being written first
        try { sessionStorage.setItem('daytwo.quiet', '1'); } catch {}
        location.reload();
      });
    });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    }).catch(() => {});
  }
}
boot();
