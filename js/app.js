// Day Two: app shell, Today, the entry editor. Navigation layer ported from Oppslag (see its CLAUDE.md):
// View Transitions between pages, an iOS-style swipe-back that follows the finger, and a single history
// entry in the Home Screen app so iOS's own swipe-back has nowhere to go.
import * as db from './db.js';
import * as geo from './geo.js';
import { icon } from './icons.js';
import { WAVE } from './motifs.js';
import * as voice from './voice.js';
import * as transcribe from './transcribe.js';
import { createMap, warm as mapWarm } from './map.js';
import * as photos from './photos.js';
import * as backup from './backup.js';
import * as lock from './lock.js';
import * as P from './prompts.js';
import * as R from './reminders.js';
import * as sync from './sync.js';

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
// packs: prompt packs switched on or off ({id: bool}, else the pack's default); packJournal: {packId: journalId}
const settings = { lastJournal: null, autoLocation: true, packs: {}, packJournal: {} };
async function loadSettings() { Object.assign(settings, await db.getMeta('settings', {})); }
function saveSettings() { return db.setMeta('settings', { ...settings }); }

// ------------------------------------------------------------------ the page layer and swipe-back
const STANDALONE = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const BROWSER_EDGE = !STANDALONE && (/iP(hone|ad|od)/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1));
const OWN_HISTORY = STANDALONE && navigator.maxTouchPoints > 0;
const MOBILE_NAV = () => innerWidth < 1100;
// Where the app is. In the Home Screen app the page's address never changes: iOS can forget the microphone
// (and location) permission each time a Home Screen app's address does, even just the part after #
// (WebKit bug 215884), so every new entry brought the prompts back. The place is kept here instead, and in
// sessionStorage so a reload (a new release, or iOS reclaiming memory) comes back to it.
const AT_KEY = 'daytwo.at';
let at = location.hash;
if (OWN_HISTORY) {
  if (!at) try { at = sessionStorage.getItem(AT_KEY) || ''; } catch {}
  setAt(at);
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
}
function setAt(hash) { at = hash; try { sessionStorage.setItem(AT_KEY, hash); } catch {} }
const here = () => (OWN_HISTORY ? at : location.hash) || '#/';
function replaceHash(hash) { if (OWN_HISTORY) setAt(hash); else history.replaceState(null, '', hash); }
function nav(hash) {
  if (!OWN_HISTORY) { location.hash = hash; return; }
  if (hash === here()) return;
  setAt(hash);
  setTimeout(onHashChange, 0);   // after the caller is done, as a hashchange event would be
}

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
  [/^#\/search$/, () => viewSearch()],
  [/^#\/settings$/, () => viewSettings()],
  [/^#\/prompts$/, () => viewPrompts()],
  [/^#\/prompts\/(\w+)$/, (m) => viewPack(m[1])],
  [/^#\/new\?/, () => { const link = here(); swapHash('#/'); viewToday(); openLink(link); }],
];
// how deep a page sits: Today 0, year, map, search, settings and prompts 1, month and a prompt pack 2, entry 3,
// an entry's place on the map 4 (deeper slides in from the right)
const depth = (hash) => /^#\/map\/./.test(hash) ? 4 : /^#\/prompts\/./.test(hash) ? 2 : /^#\/(map|search|settings|prompts)/.test(hash) ? 1 : /^#\/e\//.test(hash) ? 3 : /^#\/cal\/\d{4}-\d{2}$/.test(hash) ? 2 : /^#\/cal/.test(hash) ? 1 : 0;
const navStack = [here()];
const scrollMem = new Map();
let lastHash = here();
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
  view().onclick = view().onpointerdown = view().onchange = null;
  const hash = here();
  for (const [re, fn] of routes) {
    const m = hash.match(re);
    if (!m) continue;
    try { await fn(m); }
    catch (e) { console.error(e); view().innerHTML = `<div class="empty"><h2>Something went wrong</h2><p>${h(e.message)}</p></div>`; }
    markRail();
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
    if (OWN_HISTORY) nav(navStack[navStack.length - 2]); else history.back();
  } else go(backTarget || '#/', fromSwipe ? 'none' : 'back').then(() => { if (fromSwipe) endBackDrag(); });
}
async function onHashChange() {
  const hash = here();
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
  if (OWN_HISTORY) setAt(hash); else history.pushState(null, '', hash);
  if (dir === 'back' || dir === 'none') navStack.splice(0, navStack.length, hash); else navStack.push(hash);
  lastHash = hash;
  await transition(dir, async () => { await route(); window.scrollTo(0, 0); land(false); });
}
// change the page's address without a navigation (a calendar stepping to the next month)
function swapHash(hash) {
  replaceHash(hash);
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
    if (!MOBILE_NAV() || e.touches.length > 1 || depth(here()) === 0 || $('.sheet-wrap') || $('#viewer') || lock.isLocked()) return;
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
// Today · This week · All. "All" is the Timeline: a month at a time, one coloured row per day with its
// entries laid out by time. Today also shows On This Day (earlier years, same date) and, once a month,
// a reminder to make a backup.
const FILTERS = [['today', 'Today'], ['week', 'This week'], ['all', 'All']];
let filter = sessionStorage.getItem('daytwo.filter') || 'today';
const wideMQ = matchMedia('(min-width: 1024px)');   // the sidebar layout (end of styles.css)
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
// snippet: ready-made HTML for the excerpt line (search uses it to show the words that matched)
function cardHTML(e, j, { snippet = null } = {}) {
  let title = e.title.trim(), body = e.text.trim();
  if (!title && e.prompt) title = promptTitle(e.prompt);
  if (!title) { const lines = body.split('\n'); title = lines.shift().trim(); body = lines.join(' ').trim(); }
  const memos = (e.media || []).filter(m => m.kind === 'audio'), pics = (e.media || []).filter(m => m.kind === 'photo');
  if (!title && !body && memos.length) { title = memos.length > 1 ? `${memos.length} voice memos` : 'Voice memo'; body = memos.map(m => m.transcript).filter(Boolean).join(' '); }
  if (!title && !body && pics.length) title = pics.length > 1 ? `${pics.length} photos` : 'Photo';
  const secs = memos.reduce((t, m) => t + (m.duration || 0), 0);
  const marks = (memos.length ? `<span class="mk">${icon('mic')}<span class="num">${voice.clock(secs)}</span></span>` : '')
    + (pics.length ? `<span class="thumbs">${pics.slice(0, 3).map(p => `<img data-thumb="${p.id}" alt="">`).join('')}${pics.length > 3 ? `<span class="num">+${pics.length - 3}</span>` : ''}</span>` : '');
  const place = geo.placeLine(e.loc);
  const ex = snippet ?? (body ? h(body.replace(/\s+/g, ' ').slice(0, 220)) : '');
  return `<a class="card field j-${j.color}${e.id === freshId ? ' fresh' : ''}" href="#/e/${e.id}">
    <div class="top"><h2>${title ? h(title) : '<span class="untitled">Untitled</span>'}</h2><span class="time">${h(timeOf(e.at))}</span></div>
    ${ex ? `<p class="ex">${ex}</p>` : ''}
    <div class="foot"><span class="meta"><span class="jn">${h(j.name)}</span>${place ? `<span class="where">${icon('pin')}<span>${h(place)}</span></span>` : ''}</span>${marks ? `<span class="marks">${marks}</span>` : ''}</div>
  </a>`;
}
// cards under day headings, newest first
function groupedCards(list, jOf, opts) {
  let day = null, out = '';
  for (const e of list) {
    if (e.day !== day) { day = e.day; out += `<div class="dayhead"><b>${h(dayLabel(e.at))}</b>${opts?.count ? `<span>${plural(list.filter(x => x.day === day).length, 'entry', 'entries')}</span>` : ''}</div>`; }
    out += cardHTML(e, jOf(e.journalId), opts?.card?.(e));
  }
  return out;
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

// ---- On This Day: entries written on this date in earlier years
async function onThisDayHTML(jOf) {
  const first = await db.firstAt(), now = new Date();
  if (!first) return '';
  const mmdd = db.dayKey(now.getTime()).slice(5), years = [];
  for (let y = now.getFullYear() - 1; y >= new Date(first).getFullYear(); y--) {
    const es = await db.entriesOnDay(`${y}-${mmdd}`);
    if (es.length) years.push([y, es]);
  }
  if (!years.length) return '';
  const ago = (y) => { const n = now.getFullYear() - y; return n === 1 ? 'A year ago' : `${n} years ago`; };
  return `<section class="otd" aria-label="On this day">
    <div class="otd-head">${icon('history', 20)}<h2>On this day</h2></div>
    ${years.map(([y, es]) => `<div class="dayhead"><b class="num">${y}</b><span>${ago(y)}</span></div>
      <div class="cards">${es.map(e => cardHTML(e, jOf(e.journalId))).join('')}</div>`).join('')}
  </section>`;
}

// ---- the monthly backup reminder
async function backupNudgeHTML(total) {
  if (!total) return '';
  const [last, snooze, first] = await Promise.all([db.getMeta('lastBackup', 0), db.getMeta('backupSnooze', 0), db.firstAt()]);
  const now = Date.now();
  if (snooze > now) return '';
  const since = last || first;
  if (!since || now - since < (last ? 30 : 7) * DAY) return '';
  const days = Math.floor((now - last) / DAY);
  return `<div class="nudge" role="note">
    <div><b>Time for a backup</b><p>${last ? `Your last backup was ${plural(days, 'day')} ago.` : 'You haven\'t made a backup yet.'} ${sync.on() ? 'A backup is a copy you keep yourself.' : 'Your journal lives only on this device.'}</p></div>
    <div class="acts"><button class="pill sm solid" data-act="backup">Back up now</button><button class="pill sm" data-act="snooze">Later</button></div></div>`;
}

// ---- the Timeline ("All")
// One long list, newest first, like a card file: a month heading that stays put while its month scrolls
// under it, then a row per entry (the day's date on its first row, prompt, title, a line or two, time ·
// journal · place, a photo or the memo's length on the right). A handle on the right edge appears while
// the list moves; dragging it runs through the months, with the month showing beside it.
const shortMonth = (key) => { const [y, m] = key.split('-').map(Number); return fmt(new Date(y, m - 1, 1).getTime(), { month: 'short' }).replace('.', ''); };
const longMonth = (key) => { const [y, m] = key.split('-').map(Number); return fmt(new Date(y, m - 1, 1).getTime(), { month: 'long', year: 'numeric' }); };
// what a row says: the prompt above, a title line, and what follows it
function rowText(e) {
  let title = e.title.trim(), body = e.text.trim();
  const lead = e.prompt ? promptTitle(e.prompt) : '';
  if (!title) { const lines = body.split('\n'); title = lines.shift().trim(); body = lines.join(' ').trim(); }
  const memos = e.media.filter(m => m.kind === 'audio'), pics = e.media.filter(m => m.kind === 'photo');
  if (!title && !body && memos.length) { title = memos.length > 1 ? `${memos.length} voice memos` : 'Voice memo'; body = memos.map(m => m.transcript).filter(Boolean).join(' '); }
  if (!title && !body && pics.length) title = pics.length > 1 ? `${pics.length} photos` : 'Photo';
  if (!title && lead) return { lead: '', title: lead, body: '' };
  return { lead, title, body: clip(body.replace(/\s+/g, ' '), wideMQ.matches ? 320 : 200) };
}
function tlRowHTML(e, j, first, today) {
  const t = rowText(e);
  const memos = e.media.filter(m => m.kind === 'audio'), pics = e.media.filter(m => m.kind === 'photo');
  const secs = memos.reduce((s, m) => s + (m.duration || 0), 0);
  const side = pics.length ? `<span class="tl-pic"><img data-thumb="${pics[0].id}" alt="">${pics.length > 1 ? `<b class="num">${pics.length}</b>` : ''}</span>`
    : memos.length ? `<span class="tl-memo field j-${j.color}">${icon('mic', 20)}<span class="num">${voice.clock(secs)}</span></span>` : '';
  const place = geo.placeLine(e.loc);
  const date = first ? `<span class="wd">${h(fmt(e.at, { weekday: 'short' }).replace('.', ''))}</span><span class="dd num">${String(new Date(e.at).getDate()).padStart(2, '0')}</span>` : '';
  return `<a class="tl-r${first ? ' first' : ''}${today ? ' is-today' : ''}${e.id === freshId ? ' fresh' : ''}" href="#/e/${e.id}">
    <span class="tl-d">${date}</span>
    <span class="tl-b">${t.lead ? `<span class="tl-p">${h(t.lead)}</span>` : ''}<span class="tl-t">${t.title ? h(t.title) : '<span class="untitled">Untitled</span>'}</span>${t.body ? `<span class="tl-x">${h(t.body)}</span>` : ''}
      <span class="tl-meta"><span class="num">${h(timeOf(e.at))}</span><span class="j j-${j.color}"><i class="dot"></i>${h(j.name)}</span>${place ? `<span class="pl">${h(place)}</span>` : ''}</span></span>
    ${side}</a>`;
}
async function timelineHTML(jOf) {
  const list = await db.allEntries(), today = db.dayKey(Date.now());
  let out = '', month = null, day = null;
  for (const e of list) {
    const mk = e.day.slice(0, 7);
    if (mk !== month) { out += `${month ? '</section>' : ''}<section class="tl-m" data-m="${mk}"><h2 class="tl-mh">${h(longMonth(mk))}</h2>`; month = mk; day = null; }
    out += tlRowHTML(e, jOf(e.journalId), e.day !== day, e.day === today);
    day = e.day;
  }
  return `<div class="tl-cap" aria-hidden="true"></div><div class="tl-list">${out}</section></div>
    <div class="tl-scrub" aria-hidden="true"><span class="tl-bubble"></span><span class="tl-handle">${icon('down', 14)}${icon('down', 14)}</span></div>`;
}
// the handle on the right edge: shows while the list moves, and dragging it runs through the months
let scrubHide = 0;
function timelineScrub() {
  const el = $('.tl-scrub'); if (!el) return;
  const handle = $('.tl-handle', el), bubble = $('.tl-bubble', el);
  let drag = null, tops = [];
  const max = () => document.documentElement.scrollHeight - innerHeight;
  const trackH = () => el.clientHeight - handle.offsetHeight;
  const place = () => el.style.setProperty('--y', Math.round(Math.min(1, Math.max(0, scrollY / Math.max(1, max()))) * trackH()) + 'px');
  const measure = () => { tops = $$('.tl-m').map(s => [s.getBoundingClientRect().top + scrollY, s.dataset.m]); };
  const monthAt = (y) => { let m = tops[0]?.[1]; for (const [t, k] of tops) { if (t <= y + 2) m = k; else break; } return m; };
  const label = () => { const m = monthAt(scrollY + ($('.tl-mh')?.offsetHeight || 0)); if (m) bubble.textContent = `${shortMonth(m)} ${m.slice(0, 4)}`; };
  const onScroll = () => {
    if (!el.isConnected) return removeEventListener('scroll', onScroll);
    if (max() < innerHeight * 2) return;   // short lists need no handle
    place(); el.classList.add('on');
    clearTimeout(scrubHide);
    if (!drag) scrubHide = setTimeout(() => el.classList.remove('on'), 1400);
  };
  addEventListener('scroll', onScroll, { passive: true });
  handle.addEventListener('pointerdown', (ev) => {
    ev.preventDefault(); handle.setPointerCapture(ev.pointerId);
    measure();
    drag = { grab: ev.clientY - handle.getBoundingClientRect().top };
    el.classList.add('on', 'drag'); clearTimeout(scrubHide); label();
  });
  handle.addEventListener('pointermove', (ev) => {
    if (!drag) return;
    const p = (ev.clientY - el.getBoundingClientRect().top - drag.grab) / Math.max(1, trackH());
    scrollTo(0, Math.round(Math.min(1, Math.max(0, p)) * max()));
    place(); label();
  });
  const end = () => { if (!drag) return; drag = null; el.classList.remove('drag'); onScroll(); };
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
}

async function viewToday() {
  document.body.dataset.page = 'today';
  backTarget = null;
  const now = Date.now();
  const [journals, total, perm] = await Promise.all([db.journals(), db.countEntries(), geo.permission()]);
  const byId = new Map(journals.map(j => [j.id, j]));
  const jOf = (id) => byId.get(id) || journals[0];
  const todays = await entriesFor('today');
  let body = '';
  if (filter === 'all') body = total ? await timelineHTML(jOf) : emptyHTML('all', 0);
  else {
    const list = filter === 'today' ? todays : await entriesFor(filter);
    const cards = !list.length ? emptyHTML(filter, total) : filter === 'today' ? list.map(e => cardHTML(e, jOf(e.journalId))).join('') : groupedCards(list, jOf, { count: true });
    // one column everywhere: date, prompt, entries. The backup reminder comes before the entries on a
    // phone and after them on a laptop, where the entries should start as high as they can
    const nudge = await backupNudgeHTML(total), wide = wideMQ.matches;
    body = `<section class="dateblock" aria-label="Today">
        <div><div class="wd">${h(weekday(now))}</div><div class="dd">${new Date(now).getDate()}</div><div class="mm">${h(monthName(now))}</div></div>
        ${weatherSide(hereCache(), perm)}
      </section>
      ${filter === 'today' ? await promptCardHTML(todays) : ''}
      ${wide ? '' : nudge}
      <div class="cards">${cards}</div>
      ${filter === 'today' ? await onThisDayHTML(jOf) : ''}
      ${wide ? nudge : ''}`;
  }
  view().innerHTML = `
    <header class="t-greet"><div><h1>${filter === 'all' && wideMQ.matches ? 'Timeline' : greeting()}</h1><p>${filter === 'all' && wideMQ.matches ? plural(total, 'entry', 'entries') : todays.length ? `${plural(todays.length, 'entry', 'entries')} today` : 'Nothing written yet today'}</p></div>
      <nav class="hbtns" aria-label="Views">
        <a class="round outline" href="#/search" aria-label="Search">${icon('search', 19)}</a>
        <a class="round outline" href="#/cal/${new Date(now).getFullYear()}" aria-label="Calendar">${icon('cal', 19)}</a>
        <a class="round outline" href="#/map" aria-label="Map">${icon('map', 19)}</a>
        <a class="round outline" href="#/settings" aria-label="Settings">${icon('gear', 19)}</a></nav></header>
    <div class="filters" role="group" aria-label="Show">
      ${FILTERS.map(([k, label]) => `<button class="pill" data-filter="${k}" aria-pressed="${k === filter}">${label}</button>`).join('')}
      <button class="round outline" data-act="new" aria-label="New entry">${icon('plus', 20)}</button>
    </div>
    <div class="t-body">${body}</div>`;
  freshId = null;
  timelineScrub();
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
    if (f) { filter = f.dataset.filter; sessionStorage.setItem('daytwo.filter', filter); await transition('fade', viewToday); markRail(); return; }
    const w = ev.target.closest('[data-write]');
    if (w) return newEntry({ at: dayAt(w.dataset.write) });
    const c = ev.target.closest('[data-cal]');
    if (c) { cal.day = c.dataset.cal; return nav(`#/cal/${c.dataset.cal.slice(0, 7)}`); }
    const a = ev.target.closest('[data-act]');
    if (!a) return;
    if (a.dataset.act === 'new') newEntry();
    if (a.dataset.act === 'tp-write') { const p = P.prompt(a.closest('.tp').dataset.p); if (p) writePrompt(p); }
    if (a.dataset.act === 'tp-shuffle') {
      const card = a.closest('.tp');
      card.outerHTML = await promptCardHTML(todays, { shuffle: true });
      const fresh = $('.tp'); if (fresh && !reducedMotion()) fresh.classList.add('swap');
      $('.tp [data-act="tp-shuffle"]')?.focus({ preventScroll: true });
    }
    if (a.dataset.act === 'backup') { settingsFocus = 'backup'; nav('#/settings'); }
    if (a.dataset.act === 'snooze') { await db.setMeta('backupSnooze', Date.now() + 7 * DAY); a.closest('.nudge')?.remove(); }
    if (a.dataset.act === 'here') {
      a.classList.add('busy'); $('b', a).lastChild.textContent = 'Finding you…';
      const r = await refreshHere(true);
      const side = $('.dateblock .side');
      if (side) side.outerHTML = weatherSide(r && r.loc ? r : hereCache(), r === 'denied' ? 'denied' : await geo.permission());
    }
  };
  // a header older than 20 minutes refreshes quietly when location is already allowed
  const c = hereCache();
  if (filter !== 'all' && perm === 'granted' && (!c || now - c.at > 20 * 60e3)) refreshHere().then((r) => {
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
  let list = [], days = new Map(), pics = new Map();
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
      // a day with photos shows one of them, its number on a disc of the journal's colour
      if (pics.has(key)) { cls += ' pic'; extra = `<img class="mthumb" data-thumb="${pics.get(key)}" alt="">` + extra; }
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
    pics = new Map();
    for (const e of list) { const p = !pics.has(e.day) && e.media?.find(x => x.kind === 'photo'); if (p) pics.set(e.day, p.id); }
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
        // start on the right view, so no tiles are fetched for a view that's thrown away a moment later
        const start = focus ? { center: [focus.loc.lon, focus.loc.lat], zoom: 13 } : !located.length && here ? { center: [here.lon, here.lat], zoom: 10 } : { places: current() };
        mapApi = await createMap(mapEl, { dark: darkMQ.matches, ...start, onPlace: (pid) => openPlace(pid) });
        mapFitted = !focus;
      } catch (err) {
        console.warn(err);
        mapEl.remove(); mapEl = null;
        showNote('The map didn\'t load', 'It needs a connection the first time. Check you are online and try again.', true);
        return;
      }
    } else requestAnimationFrame(() => mapApi.resize());
    if (document.body.dataset.page !== 'map') return;   // left while the map was loading

    // the pins go up with the style, without waiting for every tile underneath them
    const places = current();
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
      ? 'Entries you write with a place show up here. Day Two adds where you are when it can do so without asking; otherwise tap Add place in the entry.'
      : 'Entries with a place show up here. Add one from the place button at the top of an entry.');
  }

  function openPlace(pid) {
    const g = current().find(p => p.pid === pid); if (!g) return;
    mapApi.select(pid);
    const first = g.es[g.es.length - 1].at, last = g.es[0].at;
    const month = (t) => fmt(t, { month: 'long', year: 'numeric' });
    const when = startOfDay(first) === startOfDay(last) ? fmt(last, { day: 'numeric', month: 'long', year: 'numeric' })
      : month(first) === month(last) ? month(last) : `${fmt(first, { month: 'short', year: 'numeric' })} – ${fmt(last, { month: 'short', year: 'numeric' })}`;
    // cards under their days, newest first, as on Today's "This week"
    const list = groupedCards(g.es, jOf);
    sheet(`<h2>${h(g.label || 'A place without a name')}</h2>
      <p class="sub num">${plural(g.n, 'entry', 'entries')} · ${h(when)}</p>
      <div class="cards">${list}</div>`,
    { onClose: () => { if (document.body.dataset.page === 'map') mapApi.select(focus ? placesFrom([focus], jOf)[0].pid : null); } });
  }
}

// ------------------------------------------------------------------ ENTRY EDITOR
// A new entry lives only in memory until something is written; leaving it empty discards it.
const drafts = new Map();
async function newEntry({ record = false, at = Date.now(), journalId = null, prompt = null } = {}) {
  const journals = await db.journals();
  const jid = journals.some(j => j.id === journalId) ? journalId : journals.some(j => j.id === settings.lastJournal) ? settings.lastJournal : journals[0].id;
  const e = db.newEntry(jid, at);
  if (prompt) e.prompt = prompt;
  e.isNew = true;
  e.recordNow = record;
  drafts.set(e.id, e);
  // where you are now only belongs to an entry about now (one written for another day gets no place)
  if (settings.autoLocation && Math.abs(Date.now() - at) < 3 * 3600e3) await autoLocate(e);
  nav(`#/e/${e.id}`);
}
// A new entry never brings up a location prompt. Where permission is really granted it takes a fresh fix;
// anywhere else (a Home Screen app on iOS gets no lasting permission, so any request can prompt again) it
// takes the last fix if that is under an hour old, and otherwise starts without a place. "Add place" in the
// entry, or the weather on Today, asks when tapped.
async function autoLocate(e) {
  if (await geo.permission() === 'granted') return void locate(e);
  const c = hereCache();
  if (c?.loc && Date.now() - c.at < 3600e3) { e.loc = c.loc; e.weather = c.weather; }
}
// fill in place and weather for an entry (in the background; the editor updates if it's open)
async function locate(e, { fresh = false } = {}) {
  e.locating = true; paintSide(e);
  const r = await geo.here({ fresh });
  e.locating = false;
  if (r === 'denied') {
    e.locDenied = true; paintSide(e);
    return;
  }
  if (e.fromPhoto) { paintSide(e); return; }   // a photo brought its own place meanwhile
  if (r.loc) {
    e.loc = r.loc;
    // weather only when the entry is about now (within three hours); past entries keep the place only
    e.weather = Math.abs(Date.now() - e.at) < 3 * 3600e3 ? r.weather : e.weather;
    try { localStorage.setItem(HERE_KEY, JSON.stringify({ at: Date.now(), loc: r.loc, weather: r.weather })); } catch {}
    if (!e.isNew) await store(e);
  }
  paintSide(e);
}
const stripTransient = (e) => { const { isNew, locating, locDenied, recordNow, fromPhoto, ...rest } = e; return rest; };
// save without the editor's own flags, and carry the stored day and edit time back
// (savedAs remembers what was last stored, so leaving an entry that wasn't changed doesn't count as an edit)
const savedAs = new WeakMap();
const sigOf = (e) => { const { mod, updated, day, ...rest } = stripTransient(e); return JSON.stringify(rest); };
async function store(e, opts) { const sig = sigOf(e), s = await db.saveEntry(stripTransient(e), opts); savedAs.set(e, sig); e.updated = s.updated; e.day = s.day; if (opts?.touch !== false) R.wrote(e); return e; }
let editing = null;   // the entry open in the editor
let takeRemote = null; // the open editor's way to take a newer version from another device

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
  if (!e.isNew) savedAs.set(e, sigOf(e));
  let j = await db.journal(e.journalId);
  // a Gratitude prompt opens as Five good things: five numbered lines, kept in the text as "1. …" lines
  let five = e.prompt?.five ? splitFive(e.text) : null;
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
    ${promptHTML(e.prompt)}
    <section class="photos" aria-label="Photos"></section>
    <section class="memos" aria-label="Voice memos">${e.media.filter(m => m.kind === 'audio').map(memoHTML).join('')}</section>
    ${five ? fiveHTML(five.items) : ''}
    <textarea class="ed-text${five ? ' after-five' : ''}" placeholder="${h(textHint(e, !!five))}" aria-label="${five ? 'Anything else' : 'Entry'}">${h(five ? five.rest : e.text)}</textarea>
    <div class="ed-tags"></div>
    <p class="ed-foot"></p>
    <div class="ed-tools"><div class="in">
      <button class="tool" data-act="record"><span class="sun">${icon('mic', 18)}</span><span>Record</span></button>
      <label class="tool"><span class="ring">${icon('photo', 18)}</span><span>Photo</span><input class="ed-photo-in vh" type="file" accept="image/*" multiple></label>
      <button class="tool" data-act="tags"><span class="ring">${icon('tag', 18)}</span><span>Tags</span></button>
    </div></div>`;
  const title = $('.ed-title'), text = $('.ed-text'), done = $('[data-act="done"]'), foot = $('.ed-foot');
  const grow = (el = text) => { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; };
  const fiveIns = () => $$('.five-in');
  const currentText = () => five ? joinFive(fiveIns().map(x => x.value), text.value) : text.value;
  const paintPhotos = () => { const ps = e.media.filter(m => m.kind === 'photo'), sec = $('.photos'); sec.dataset.n = Math.min(ps.length, 3); sec.innerHTML = photosHTML(ps); };
  const paintTags = () => { $('.ed-tags').innerHTML = (e.tags || []).map(t => `<button class="tagchip" data-act="tags">#${h(t)}</button>`).join(''); };
  paintPhotos(); paintTags();
  const footText = () => {
    const where = sync.on() ? 'Saved and synced' : 'Saved on this device';
    foot.textContent = (e.conflict ? 'Kept as a copy: this entry was edited on two devices at once. ' : '')
      + (e.isNew ? `${where} as you write.` : `${where} · edited ${fmt(e.updated, { day: 'numeric', month: 'short' })}, ${timeOf(e.updated)}`);
  };
  grow(); grow(title); fiveIns().forEach(grow); footText();

  let timer = null;
  const save = async () => {
    clearTimeout(timer); timer = null;
    e.title = title.value; e.text = currentText();
    if (db.isEmpty(e)) { if (!e.isNew) { await db.deleteEntry(e.id); e.isNew = true; } return; }
    const first = e.isNew;
    if (!first && savedAs.get(e) === sigOf(e)) return;   // nothing changed
    e.isNew = false;
    await store(e);
    if (first) { freshId = e.id; db.persist(); }
    footText();
  };
  const later = () => { clearTimeout(timer); timer = setTimeout(save, 350); };
  // the title wraps like the body but stays one paragraph: pasted line breaks become spaces
  title.addEventListener('input', () => { if (title.value.includes('\n')) title.value = title.value.replace(/\s*\n\s*/g, ' '); grow(title); later(); });
  text.addEventListener('input', () => { grow(); later(); });
  title.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); (fiveIns()[0] || text).focus(); } });
  // the five lines are one line each: Return moves on to the next, and from the fifth to the text below
  fiveIns().forEach((el, i, all) => {
    el.addEventListener('input', () => { if (el.value.includes('\n')) el.value = el.value.replace(/\s*\n\s*/g, ' '); grow(el); later(); });
    el.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); (all[i + 1] || text).focus(); } });
  });
  // The tools hide only while the on-screen keyboard is really up (they'd sit behind it). Focus alone isn't
  // enough: on iOS a new entry's field is focused with no keyboard, which used to hide the tools until the
  // keyboard had been raised and put away once. The keyboard shows as the visual viewport shrinking.
  const coarse = matchMedia('(pointer: coarse)').matches;
  const kbUp = () => { const vv = window.visualViewport; return !!vv && innerHeight - vv.height * vv.scale > 120; };
  const typing = () => {
    const a = document.activeElement, t = a === title || a === text || !!a?.matches?.('.five-in');
    const kb = t && (!coarse || kbUp());
    done.hidden = !kb; document.body.classList.toggle('typing', kb && coarse);
  };
  [title, text, ...fiveIns()].forEach(el => { el.addEventListener('focus', typing); el.addEventListener('blur', () => setTimeout(typing, 0)); });
  window.visualViewport?.addEventListener('resize', typing);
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
    if (act === 'tags') { document.activeElement?.blur?.(); tagSheet(e, async () => { paintTags(); if (!e.isNew || !db.isEmpty({ ...e, title: title.value, text: currentText() })) await save(); }); }
    if (act === 'unprompt') {
      // the prompt goes; anything written stays (five good things become plain numbered lines)
      const cur = currentText();
      e.prompt = null;
      if (five) { five = null; $('.five')?.remove(); text.value = cur; text.classList.remove('after-five'); text.setAttribute('aria-label', 'Entry'); }
      $('.ed-prompt')?.remove();
      text.placeholder = textHint(e, false); grow();
      if (!e.isNew) await save();
    }
    if (act === 'photo') {
      const ps = e.media.filter(m => m.kind === 'photo');
      viewer(ps, ps.findIndex(p => p.id === a.dataset.p), async (p) => {
        e.media = e.media.filter(x => x.id !== p.id);
        await photos.remove(p.id);
        await save(); paintPhotos();
      });
    }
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

  // ---- photos: resized on the phone; the first photo of an entry with nothing else in it brings its own
  // date and place when it was taken earlier (a photo from last week makes an entry about last week)
  const picker = $('.ed-photo-in');
  picker.addEventListener('change', async () => {
    const files = [...picker.files]; picker.value = '';
    if (!files.length) return;
    const sec = $('.photos');
    sec.dataset.n = Math.min(3, e.media.filter(m => m.kind === 'photo').length + files.length);
    sec.insertAdjacentHTML('beforeend', files.map(() => '<div class="ph busy" aria-hidden="true"></div>').join(''));
    let failed = 0;
    for (const f of files) {
      let r;
      try { r = await photos.process(f); } catch (err) { console.warn(err); failed++; continue; }
      const first = !e.media.length && !title.value.trim() && !currentText().trim();
      await photos.store(e.id, r);
      e.media.push(r.photo);
      if (first && r.photo.taken && Math.abs(Date.now() - r.photo.taken) > 3 * 3600e3) {
        e.at = r.photo.taken; e.weather = null; e.loc = null; e.fromPhoto = true;
        dt.value = localInput(e.at); $('.ed-date-text').innerHTML = dateHTML(e);
        if (r.photo.gps) placeFrom(r.photo.gps); else paintSide(e);
      } else if (!e.loc && !e.locating && r.photo.gps) placeFrom(r.photo.gps);
      await save();
    }
    paintPhotos();
    if (failed) toast(failed > 1 ? `${failed} photos couldn't be added` : 'A photo couldn\'t be added');
  });
  async function placeFrom(gps) {
    e.fromPhoto = true;
    e.loc = { lat: gps.lat, lon: gps.lon, place: '', area: '', country: '' };
    paintSide(e);
    const n = await geo.placeName(gps.lat, gps.lon);
    if (n && e.loc?.lat === gps.lat) Object.assign(e.loc, n);
    paintSide(e);
    if (!e.isNew) await store(e);
  }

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
  // Sync brings a newer version of this entry from another device: show it here, unless something is being
  // written (then false, and sync keeps both). All in one go, so no keystroke can fall in between.
  takeRemote = (val) => {
    if (val.id !== e.id || e.isNew || timer || openSheet || JSON.stringify(val.prompt || null) !== JSON.stringify(e.prompt || null)) return false;
    if (savedAs.get(e) !== sigOf({ ...e, title: title.value, text: currentText() })) return false;
    const js = db.journalNow(val.journalId);
    if (!js) return false;
    Object.assign(e, val);
    savedAs.set(e, sigOf(e));
    const put = (el, v) => { if (el.value === v) return; const at = document.activeElement === el ? el.selectionStart : null; el.value = v; if (at != null) el.setSelectionRange(at, at); };
    put(title, e.title);
    if (five) { const f = splitFive(e.text); fiveIns().forEach((el, i) => { put(el, f.items[i] || ''); grow(el); }); put(text, f.rest); }
    else put(text, e.text);
    grow(); grow(title);
    j = js;
    for (const el of [$('.jpick'), $('.ed-field')]) el.className = el.className.replace(/\bj-\w+/, 'j-' + j.color);
    $('.jpick').setAttribute('aria-label', 'Journal: ' + j.name);
    $('.jpick span:nth-child(2)').textContent = j.name;
    dt.value = localInput(e.at); $('.ed-date-text').innerHTML = dateHTML(e); paintSide(e);
    paintPhotos(); paintTags();
    const audio = e.media.filter(m => m.kind === 'audio');
    $('.memos').innerHTML = audio.map(memoHTML).join(''); audio.forEach(prepare); fitWaves(e.media);
    footText();
    return true;
  };

  // a brand-new entry opens ready to type (iOS only raises the keyboard inside the tap's own task, so
  // this works in a browser tab and on desktop; on the phone one tap on the page starts writing)
  if (e.recordNow) { e.recordNow = false; record(); }
  else if (e.isNew) requestAnimationFrame(() => (fiveIns()[0] || text).focus({ preventScroll: true }));

  cleanup = async () => {
    document.removeEventListener('visibilitychange', flush);
    removeEventListener('pagehide', flush);
    document.body.classList.remove('typing');
    removeEventListener('resize', refit);
    window.visualViewport?.removeEventListener('resize', typing);
    unsub();
    voice.player.clear();
    await save();
    editing = null; takeRemote = null;
  };
}

// ------------------------------------------------------------------ PROMPTS
// One prompt a day on Today (prompts.js picks it), the editor's prompt line, Five good things, and the Prompts
// pages (#/prompts, #/prompts/<pack>). An entry keeps a copy of its prompt in entry.prompt.
const clip = (s, n) => s.length > n ? s.slice(0, n).replace(/[\s,;:]+\S*$/, '') + '…' : s;
// what a card shows as its title when the entry has none of its own
const promptTitle = (p) => p.by ? `“${clip(p.text, 80)}”` : p.text;
const textHint = (e, five) => five ? 'Anything else?' : e.prompt?.by ? 'What do you think about this?' : e.prompt ? 'Write your answer' : startOfDay(e.at) === startOfDay() ? 'What happened today?' : 'What happened?';

// the journal a pack writes into: the one chosen on its page, else the journal of its name, else the last used
async function packJournal(pk) {
  const journals = await db.journals();
  const id = settings.packJournal?.[pk.id];
  return journals.find(j => j.id === id)
    || (pk.journal && journals.find(j => j.name.trim().toLowerCase() === pk.journal.toLowerCase()))
    || journals.find(j => j.id === settings.lastJournal) || journals[0];
}
async function writePrompt(p, opts = {}) {
  const j = await packJournal(P.pack(p.pack));
  return newEntry({ ...opts, journalId: j.id, prompt: P.snapshot(p) });
}
// prompt id → the newest entry written from it
async function answeredMap() {
  const m = new Map();
  for (const e of await db.allEntries()) if (e.prompt && !m.has(e.prompt.id)) m.set(e.prompt.id, e.id);
  return m;
}
// today's prompt: picked once a day and kept (meta 'dayPrompt'), so it stays put after it's answered;
// shuffle steps on to the next pack's pick
async function dayPrompt({ shuffle = false } = {}) {
  const day = db.dayKey(Date.now());
  let kept = await db.getMeta('dayPrompt', null);
  if (kept?.day !== day) kept = { day, skip: 0, id: null };
  let p = !shuffle && kept.id ? P.prompt(kept.id) : null;
  if (p && !P.isOn(P.pack(p.pack), settings.packs)) p = null;   // its pack was switched off since
  if (p) return p;
  const answered = new Set((await answeredMap()).keys());
  let skip = kept.skip + (shuffle ? 1 : 0);
  p = P.pickFor(day, { prefs: settings.packs, answered, skip });
  if (shuffle && p && p.id === kept.id) p = P.pickFor(day, { prefs: settings.packs, answered, skip: ++skip });
  await db.setMeta('dayPrompt', { day, skip, id: p?.id || null });
  return p;
}
// what reminders.js needs from here: the prompt a reminder shows on a day (today's card when it's from the
// reminder's pack, so the notification and the card agree; else that pack's pick for the day) and its journal
let answeredCache = null;
async function reminderPrompt(r, day) {
  const pk = r.pack && P.pack(r.pack); if (!pk) return null;
  if (day === db.dayKey(Date.now())) {
    const kept = await db.getMeta('dayPrompt', null), p = kept?.day === day && kept.id ? P.prompt(kept.id) : null;
    if (p?.pack === pk.id) return p;
  }
  if (!answeredCache || Date.now() - answeredCache.at > 5000) answeredCache = { at: Date.now(), set: new Set((await answeredMap()).keys()) };
  return P.pickFor(day, { prefs: Object.fromEntries(P.PACKS.map(x => [x.id, x.id === pk.id])), answered: answeredCache.set });
}
async function reminderJournal(r) {
  const journals = await db.journals();
  if (journals.some(j => j.id === r.journal)) return r.journal;
  if (r.pack && P.pack(r.pack)) return (await packJournal(P.pack(r.pack))).id;
  return (journals.find(j => j.id === settings.lastJournal) || journals[0]).id;
}
// a reminder's notification was tapped: '#/new?j=<journal>&p=<prompt>' starts that entry
async function openLink(hash) {
  const m = /^#\/new\?(.*)$/.exec(hash || ''); if (!m) return nav(hash || '#/');
  const q = new URLSearchParams(m[1]), p = q.get('p') && P.prompt(q.get('p'));
  if (editing?.isNew && editing.prompt?.id && editing.prompt.id === p?.id) return;   // tapped twice
  await newEntry({ journalId: q.get('j'), prompt: p ? P.snapshot(p) : null });
}

async function promptCardHTML(todays, opts) {
  const p = await dayPrompt(opts);
  if (!p) return '';
  const written = todays.find(e => e.prompt?.id === p.id);
  return `<section class="tp" data-p="${p.id}" aria-label="Today's prompt">
    <div class="tp-head"><span>Today’s prompt</span><span class="tp-pack">${h(P.pack(p.pack).name)}</span></div>
    ${p.by ? `<blockquote class="tp-q wisdom">${h(p.text)}</blockquote><p class="tp-by">${h(P.attribution(p))}</p>` : `<p class="tp-q">${h(p.text)}</p>`}
    <div class="tp-acts">
      ${written ? `<a class="pill sm" href="#/e/${written.id}">${icon('check', 16)}Written today</a>` : `<button class="pill solid" data-act="tp-write">${icon('plus', 18)}Write</button>`}
      <button class="round outline" data-act="tp-shuffle" aria-label="Another prompt">${icon('shuffle', 18)}</button>
      <a class="tp-all" href="#/prompts">All prompts</a>
    </div></section>`;
}
// in the editor: a quiet line for a question, a larger quote with its source for Wisdom
function promptHTML(p) {
  if (!p) return '';
  const body = p.by
    ? `<blockquote>${h(p.text)}</blockquote><figcaption>${h(P.attribution(p))}</figcaption>`
    : `<span class="lbl">${h(P.pack(p.pack)?.name || 'Prompt')}</span><p class="q">${h(p.text)}</p>`;
  return `<figure class="ed-prompt${p.by ? ' wisdom' : ''}">${body}<button class="x" data-act="unprompt" aria-label="Remove prompt">${icon('close', 16)}</button></figure>`;
}
const FIVE = 5;
function fiveHTML(items) {
  return `<ol class="five" aria-label="Five good things">${items.map((t, i) => `<li><span class="n num" aria-hidden="true">${i + 1}</span><textarea class="five-in" rows="1" aria-label="Good thing ${i + 1}" enterkeyhint="next" autocomplete="off">${h(t)}</textarea></li>`).join('')}</ol>`;
}
// "1. …" lines at the top of the text are the five; whatever follows a blank line is the rest
function splitFive(text) {
  const lines = String(text || '').split('\n'), items = [];
  while (items.length < FIVE && lines.length) {
    const m = lines[0].match(/^(\d)\.\s?(.*)$/);
    if (!m || +m[1] !== items.length + 1) break;
    items.push(m[2]); lines.shift();
  }
  if (items.length && lines[0] === '') lines.shift();
  while (items.length < FIVE) items.push('');
  return { items, rest: lines.join('\n') };
}
function joinFive(items, rest) {
  let last = -1; items.forEach((t, i) => { if (t.trim()) last = i; });
  const head = items.slice(0, last + 1).map((t, i) => `${i + 1}.${t.trim() ? ' ' + t.trim() : ''}`).join('\n');
  const tail = rest.replace(/^\n+/, '');
  return head && tail.trim() ? `${head}\n\n${tail}` : head || tail;
}

async function viewPrompts() {
  document.body.dataset.page = 'prompts';
  backTarget = '#/';
  const answered = await answeredMap();
  const tiles = await Promise.all(P.PACKS.map(async (pk) => {
    const j = await packJournal(pk), all = P.inPack(pk.id), n = all.filter(p => answered.has(p.id)).length, on = P.isOn(pk, settings.packs);
    return `<a class="ptile ${on ? `field j-${j.color}` : 'off'}" href="#/prompts/${pk.id}">
      <span class="pt-name">${h(pk.name)}</span><span class="pt-blurb">${h(pk.blurb)}</span>
      <span class="pt-foot"><span class="num">${n} of ${all.length}</span>${on ? '' : '<span class="pt-off">Off</span>'}</span></a>`;
  }));
  view().innerHTML = `
    <div class="pbar"><button class="round" data-act="back" aria-label="Back">${icon('back')}</button></div>
    <section class="cal-head set-head"><div class="wd">Day Two</div><h1 class="big month">Prompts</h1>
      <p class="sum">Today shows one a day, taking turns between the packs that are on. A pack’s colour is the journal it writes in.</p></section>
    <div class="ptiles">${tiles.join('')}</div>`;
  view().onclick = (ev) => { if (ev.target.closest('[data-act="back"]')) goBack(); };
}
async function viewPack(id) {
  const pk = P.pack(id);
  if (!pk) return nav('#/prompts');
  document.body.dataset.page = 'prompts';
  backTarget = '#/prompts';
  const [answered, j] = await Promise.all([answeredMap(), packJournal(pk)]);
  const all = P.inPack(id), on = P.isOn(pk, settings.packs), n = all.filter(p => answered.has(p.id)).length;
  const rows = all.map(p => {
    const done = answered.get(p.id);
    return `<li><button class="prow${done ? ' done' : ''}" data-p="${p.id}"${done ? ` data-e="${done}"` : ''}>
      <span class="pr-t">${p.by ? `<span class="pr-q">${h(p.text)}</span><span class="pr-by">${h(P.attribution(p))}</span>` : h(p.text)}</span>
      ${done ? `<span class="pr-tick" role="img" aria-label="Written">${icon('check', 18)}</span>` : ''}</button></li>`;
  }).join('');
  view().innerHTML = `
    <div class="pbar"><button class="round" data-act="back" aria-label="Back to prompts">${icon('back')}</button></div>
    <section class="cal-head set-head"><div class="wd">Prompts</div><h1 class="big month pk-title">${h(pk.name)}</h1><p class="sum">${h(pk.blurb)}</p></section>
    <div class="opts pk-set">
      <label class="toggle-row"><span>In today’s prompt</span><input class="switch" type="checkbox" data-sw="on"${on ? ' checked' : ''}></label>
      <button class="opt j-${j.color}" data-act="pk-journal"><span class="dot"></span>Writes in<span class="meta">${h(j.name)}</span></button>
    </div>
    <p class="note num">${n} of ${all.length} written. Tap a prompt to write from it; a tick opens what you wrote.</p>
    <ul class="opts prows">${rows}</ul>`;
  const repaint = () => transition('none', async () => { const y = scrollY; await viewPack(id); scrollTo(0, y); });
  view().onchange = (ev) => {
    if (ev.target.dataset.sw !== 'on') return;
    settings.packs = { ...settings.packs, [id]: ev.target.checked }; saveSettings();
  };
  view().onclick = (ev) => {
    const b = ev.target.closest('[data-act],[data-p]'); if (!b) return;
    if (b.dataset.act === 'back') return goBack();
    if (b.dataset.act === 'pk-journal') return pickJournal({ journalId: j.id }, (nj) => { settings.packJournal = { ...settings.packJournal, [id]: nj.id }; saveSettings(); repaint(); });
    if (b.dataset.e) return nav(`#/e/${b.dataset.e}`);
    const p = P.prompt(b.dataset.p); if (p) writePrompt(p);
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
  let over = false, raf = 0;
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
    document.removeEventListener('visibilitychange', onAway);
    if (openSheet?.el === el) closeSheet();
    if (rec.state === 'idle') return;
    if (!keep) { rec.cancel(); return; }
    const r = await rec.stop();
    try { await onSave(r); } catch (err) { console.error(err); }
  }
  rec.onInterrupt = () => finish(true);
  const showState = (note) => {
    const on = rec.state === 'recording';
    el.classList.toggle('paused', !on); label.textContent = on ? 'Recording' : (note || 'Paused');
    btn.setAttribute('aria-label', on ? 'Pause' : 'Resume');
  };
  // iOS gives a web app no microphone in the background or with the screen locked (the wake lock keeps
  // auto-lock away, but the side button or a swipe home still does it). Pause on the way out, so the memo
  // gets no stretch of silence, and wait on the way back with the memo intact: one tap carries on. If iOS
  // took the microphone away altogether, the track's 'ended' has already saved what was recorded.
  const onAway = () => {
    if (over) return;
    if (document.visibilityState === 'hidden') { if (rec.state === 'recording') { rec.pause(); rec.away = true; } return; }
    rec.awake();
    if (!rec.away) return;
    rec.away = false;
    if (!rec.live()) { finish(true); return; }
    showState('Paused while you were away');
  };
  document.addEventListener('visibilitychange', onAway);

  const wave = voice.liveWave(cv);
  const draw = (now) => {
    if (over) return;
    const t = rec.elapsed();
    timeEl.textContent = voice.clock(Math.floor(t));
    if (t >= voice.MAX_SECONDS) { finish(true); return; }
    const env = wave.frame(now, rec.level(), rec.state === 'recording');
    btn.style.setProperty('--lv', env.toFixed(3));
    raf = requestAnimationFrame(draw);
  };

  el.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-r]'); if (!b || over) return;
    const r = b.dataset.r;
    if (r === 'done') finish(true);
    if (r === 'toggle') {
      if (rec.state === 'recording') rec.pause(); else rec.resume();
      showState();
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
  const s = sheet(`<h2>New journal</h2><form class="form">
    <input class="input" name="name" placeholder="Name, like Work or Garden" aria-label="Journal name" maxlength="40" autocomplete="off" required>
    <div class="swatches" role="radiogroup" aria-label="Colour">${db.JOURNAL_COLORS.map(c => `<button type="button" class="swatch j-${c}" role="radio" aria-checked="${c === color}" aria-label="${COLOR_NAMES[c]}" data-c="${c}"></button>`).join('')}</div>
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
    if (b.dataset.p === 'here') { e.fromPhoto = false; locate(e, { fresh: true }); }
    if (b.dataset.p === 'map') nav(`#/map/${e.id}`);
  });
  $('.switch', s.el).addEventListener('change', (ev) => { settings.autoLocation = ev.target.checked; saveSettings(); });
}

// ------------------------------------------------------------------ PHOTOS
// In the editor: one photo shows large at its own shape, two side by side, three or more as a grid of
// squares. A tap opens the viewer: the photo on ink, swipe between photos, drag down to close.
function photosHTML(ps) {
  const big = ps.length <= 2;
  return ps.map((p, i) => `<button class="ph" data-act="photo" data-p="${p.id}" aria-label="Photo ${i + 1} of ${ps.length}"${ps.length === 1 ? ` style="--ar:${Math.max(.75, Math.min(1.6, p.w / p.h)).toFixed(3)}"` : ''}>
    <img ${big ? 'data-full' : 'data-thumb'}="${p.id}" alt=""></button>`).join('');
}
function viewer(list, start, onDelete) {
  if (!list.length) return;
  let i = Math.max(0, start);
  const prevFocus = document.activeElement;
  const el = document.createElement('div');
  el.id = 'viewer'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Photo');
  el.innerHTML = `<div class="vw-bar">
      <button class="round" data-v="close" aria-label="Close">${icon('close')}</button>
      <span class="vw-count num" aria-live="polite"></span>
      <button class="round" data-v="del" aria-label="Delete photo">${icon('trash')}</button></div>
    <div class="vw-track">${list.map(p => `<figure class="vw-slide"><img data-full="${p.id}" alt=""></figure>`).join('')}</div>
    <p class="vw-cap num"></p>`;
  document.body.appendChild(el);
  $('#view').inert = true;
  const track = $('.vw-track', el), count = $('.vw-count', el), cap = $('.vw-cap', el), del = $('[data-v="del"]', el);
  const load = () => [i - 1, i, i + 1].forEach(k => { const img = track.children[k]?.querySelector('img'); if (img && !img.hasAttribute('src')) photos.hydrate(track.children[k]); });
  const place = (dx = 0, ms = 0) => { track.style.transition = ms ? `transform ${ms}ms var(--ease)` : 'none'; track.style.transform = `translate3d(calc(${-i * 100}% + ${dx}px), 0, 0)`; };
  const paint = () => {
    const p = list[i];
    count.textContent = list.length > 1 ? `${i + 1} of ${list.length}` : '';
    cap.textContent = p.taken ? 'Taken ' + fmt(p.taken, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
    del.classList.remove('sure'); del.setAttribute('aria-label', 'Delete photo');
    load();
  };
  const go = (k) => { i = Math.max(0, Math.min(list.length - 1, k)); place(0, reducedMotion() ? 0 : 320); paint(); };
  const close = () => {
    el.classList.remove('open');
    setTimeout(() => el.remove(), reducedMotion() ? 0 : 260);
    $('#view').inert = !!openSheet;
    removeEventListener('keydown', onKey);
    prevFocus?.focus?.({ preventScroll: true });
  };
  const onKey = (ev) => { if (ev.key === 'Escape') close(); if (ev.key === 'ArrowRight') go(i + 1); if (ev.key === 'ArrowLeft') go(i - 1); };
  addEventListener('keydown', onKey);
  el.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-v]'); if (!b) return;
    if (b.dataset.v === 'close') return close();
    if (b.dataset.v === 'del') {
      if (!b.classList.contains('sure')) { b.classList.add('sure'); b.setAttribute('aria-label', 'Tap again to delete this photo'); toast('Tap again to delete this photo'); return; }
      const p = list[i];
      await onDelete(p);
      list = list.filter(x => x !== p);
      if (!list.length) return close();
      track.children[i].remove();
      go(Math.min(i, list.length - 1));
    }
  });
  // drag sideways between photos, down to close
  let t0 = null;
  track.addEventListener('touchstart', (ev) => { if (ev.touches.length > 1) { t0 = null; return; } const t = ev.touches[0]; t0 = { x: t.clientX, y: t.clientY, at: performance.now(), axis: null }; }, { passive: true });
  track.addEventListener('touchmove', (ev) => {
    if (!t0) return;
    const t = ev.touches[0], dx = t.clientX - t0.x, dy = t.clientY - t0.y;
    if (!t0.axis) { if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return; t0.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : dy > 0 ? 'y' : 'none'; }
    ev.preventDefault();
    if (t0.axis === 'x') place(dx * ((i === 0 && dx > 0) || (i === list.length - 1 && dx < 0) ? .3 : 1));
    if (t0.axis === 'y') { el.style.setProperty('--drag', Math.max(0, dy) + 'px'); el.classList.add('dragging'); }
  }, { passive: false });
  track.addEventListener('touchend', (ev) => {
    if (!t0) return;
    const t = ev.changedTouches[0], dx = t.clientX - t0.x, dy = t.clientY - t0.y, v = (t0.axis === 'x' ? dx : dy) / Math.max(1, performance.now() - t0.at);
    const axis = t0.axis; t0 = null;
    if (axis === 'x') { if (dx < -innerWidth * .25 || v < -.4) go(i + 1); else if (dx > innerWidth * .25 || v > .4) go(i - 1); else go(i); }
    if (axis === 'y') { el.classList.remove('dragging'); if (dy > 120 || v > .6) close(); else el.style.removeProperty('--drag'); }
  });
  track.addEventListener('click', (ev) => { if (ev.target === track || ev.target.classList.contains('vw-slide')) close(); });
  place(); paint();
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('open')));
  $('[data-v="close"]', el).focus({ preventScroll: true });
}

// ------------------------------------------------------------------ TAGS
const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const normTag = (s) => s.trim().replace(/^#+/, '').replace(/[\s,]+/g, ' ').trim().slice(0, 30);
// every tag in the journal with how often it's used, most used first ('Walk' and 'walk' are one tag)
async function allTags(list) {
  const m = new Map();
  for (const e of list || await db.allEntries()) for (const t of e.tags || []) { const k = fold(t); const c = m.get(k); if (c) c.n++; else m.set(k, { name: t, n: 1 }); }
  return [...m.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
}
async function tagSheet(e, onDone) {
  const known = await allTags();
  e.tags ||= [];
  const s = sheet(`<h2>Tags</h2>
    <form class="tag-form"><input class="input" placeholder="Add a tag" aria-label="New tag" maxlength="30" autocomplete="off" autocapitalize="off" enterkeyhint="done"><button class="pill solid" type="submit">Add</button></form>
    <div class="tagpills" role="group" aria-label="Tags"></div>
    <p class="note">Tags help you find entries again: search for #tag, or tap a tag on the search page.</p>`, { onClose: onDone });
  const box = $('.tagpills', s.el), input = $('input', s.el);
  const paint = () => {
    const names = [...e.tags, ...known.map(k => k.name).filter(n => !e.tags.some(t => fold(t) === fold(n)))];
    box.innerHTML = names.length ? names.map(n => `<button class="pill sm tagpill" data-t="${h(n)}" aria-pressed="${e.tags.some(t => fold(t) === fold(n))}">#${h(n)}</button>`).join('') : '';
  };
  paint();
  box.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-t]'); if (!b) return;
    const t = b.dataset.t, on = e.tags.some(x => fold(x) === fold(t));
    e.tags = on ? e.tags.filter(x => fold(x) !== fold(t)) : [...e.tags, t];
    b.setAttribute('aria-pressed', !on);
  });
  $('form', s.el).addEventListener('submit', (ev) => {
    ev.preventDefault();
    const t = normTag(input.value); input.value = '';
    if (!t) return;
    const same = known.find(k => fold(k.name) === fold(t))?.name || t;
    if (!e.tags.some(x => fold(x) === fold(same))) e.tags.push(same);
    paint();
  });
}

// ------------------------------------------------------------------ SEARCH
// Everything written: titles, text, voice memo transcripts, places, journals and tags; accents and case
// don't matter. Words narrow the results down (all must match); #word asks for a tag.
let searchQ = sessionStorage.getItem('daytwo.q') || '';
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function snippetFor(e, words) {
  if (!words.length) return null;
  const src = [e.text, ...e.media.map(m => m.transcript || '')].join(' ').replace(/\s+/g, ' ').trim();
  const re = new RegExp(words.map(reEsc).join('|'), 'gi');
  const m = re.exec(src); if (!m) return null;
  let a = Math.max(0, m.index - 48);
  if (a > 0) { const sp = src.indexOf(' ', a); a = sp > -1 && sp < m.index ? sp + 1 : a; }
  const part = src.slice(a, a + 220);
  let out = '', last = 0;
  re.lastIndex = 0;
  for (const x of part.matchAll(re)) { out += h(part.slice(last, x.index)) + `<mark>${h(x[0])}</mark>`; last = x.index + x[0].length; }
  return (a > 0 ? '…' : '') + out + h(part.slice(last));
}
async function viewSearch() {
  document.body.dataset.page = 'search';
  backTarget = '#/';
  const [all, journals] = await Promise.all([db.allEntries(), db.journals()]);
  const byId = new Map(journals.map(j => [j.id, j]));
  const jOf = (id) => byId.get(id) || journals[0];
  const docs = all.map(e => ({ e, hay: fold([e.title, e.text, e.prompt?.text, e.prompt?.by, ...e.media.map(m => m.transcript || ''), geo.placeLine(e.loc), e.loc?.country, ...(e.tags || []), jOf(e.journalId).name].join('\n')) }));
  const tags = await allTags(all);
  view().innerHTML = `
    <div class="pbar sbar"><button class="round" data-act="back" aria-label="Back">${icon('back')}</button>
      <label class="sfield">${icon('search', 18)}<input type="search" enterkeyhint="search" placeholder="Search your journal" aria-label="Search your journal" autocomplete="off" autocapitalize="off" spellcheck="false" value="${h(searchQ)}"></label></div>
    <div class="sres" aria-live="polite"></div>`;
  const input = $('.sfield input'), res = $('.sres');
  function run() {
    searchQ = input.value; sessionStorage.setItem('daytwo.q', searchQ);
    const toks = fold(searchQ).split(/\s+/).filter(Boolean);
    const want = toks.filter(t => t.startsWith('#')).map(t => t.slice(1)).filter(Boolean), words = toks.filter(t => !t.startsWith('#'));
    if (!toks.length) {
      res.innerHTML = !all.length ? `<div class="empty">${WAVE}<h2>Nothing to search yet</h2><p>Once you've written a few entries, find them again here.</p></div>`
        : `<p class="s-hint">Search titles, writing, voice memo transcripts, places and journals.</p>
          ${tags.length ? `<section class="tagcloud"><h2>Tags</h2><div class="tagpills">${tags.map(t => `<button class="pill sm" data-tag="${h(t.name)}">#${h(t.name)}<span class="num">${t.n}</span></button>`).join('')}</div></section>` : ''}`;
      return;
    }
    const hits = docs.filter(d => words.every(w => d.hay.includes(w)) && want.every(t => (d.e.tags || []).some(x => fold(x) === t))).map(d => d.e);
    const origWords = searchQ.split(/\s+/).filter(w => w && !w.startsWith('#'));
    res.innerHTML = hits.length
      ? `<p class="s-count num">${plural(hits.length, 'entry', 'entries')}${hits.length > 200 ? ', the newest 200 shown' : ''}</p>
        <div class="cards">${groupedCards(hits.slice(0, 200), jOf, { card: (e) => ({ snippet: snippetFor(e, origWords) }) })}</div>`
      : `<div class="empty"><h2>No entries found</h2><p>Nothing matches “${h(searchQ.trim())}”.</p></div>`;
  }
  let t = 0;
  input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(run, 120); });
  input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') input.blur(); });
  view().onclick = (ev) => {
    const b = ev.target.closest('[data-act="back"],[data-tag]'); if (!b) return;
    if (b.dataset.act === 'back') return goBack();
    input.value = `#${b.dataset.tag} `; run();
  };
  run();
  if (!searchQ) requestAnimationFrame(() => input.focus({ preventScroll: true }));
}

// ------------------------------------------------------------------ SETTINGS
let settingsFocus = null;   // a section to scroll to on arrival ('backup' from the reminder)
const COLOR_NAMES = { teal: 'Teal', terracotta: 'Terracotta', lavender: 'Lavender', ochre: 'Ochre', oxblood: 'Oxblood', sage: 'Sage', pink: 'Dusty pink', jade: 'Jade', slate: 'Slate', ink: 'Ink' };
const mb = (n) => n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`;
function toast(msg) {
  $('.toast')?.remove();
  const el = Object.assign(document.createElement('div'), { className: 'toast', textContent: msg });
  el.setAttribute('role', 'status');
  document.body.appendChild(el);
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('in')));
  setTimeout(() => { el.classList.remove('in'); setTimeout(() => el.remove(), 300); }, 2600);
}

async function viewSettings() {
  document.body.dataset.page = 'settings';
  backTarget = '#/';
  const [journals, all, lk, faceOK, whisper, last, est] = await Promise.all([db.journals(), db.allEntries(), lock.config(), lock.canFaceID(),
    db.getMeta('whisper', null), db.getMeta('lastBackup', 0), navigator.storage?.estimate?.().catch(() => null)]);
  const [rems, subd] = await Promise.all([R.list(), R.subscribed()]);
  const acct = sync.account();
  const counts = new Map(); for (const e of all) counts.set(e.journalId, (counts.get(e.journalId) || 0) + 1);
  const memos = all.reduce((n, e) => n + e.media.filter(m => m.kind === 'audio').length, 0), pics = all.reduce((n, e) => n + e.media.filter(m => m.kind === 'photo').length, 0);
  const after = lock.AFTER.find(([ms]) => ms === (lk?.after ?? 5 * 60e3))?.[1] || '';
  const sw = (name, on, label) => `<label class="toggle-row"><span>${label}</span><input class="switch" type="checkbox" data-sw="${name}"${on ? ' checked' : ''}></label>`;
  view().innerHTML = `
    <div class="pbar"><button class="round" data-act="back" aria-label="Back to Today">${icon('back')}</button></div>
    <section class="cal-head set-head"><div class="wd">Day Two</div><h1 class="big month">Settings</h1></section>

    <section class="sgroup" aria-labelledby="sg-j"><h2 id="sg-j">Journals</h2>
      <ul class="opts">${journals.map(j => `<li><button class="opt j-${j.color}" data-journal="${j.id}"><span class="dot"></span>${h(j.name)}<span class="meta num">${counts.get(j.id) || 0}</span></button></li>`).join('')}
        <li><button class="opt" data-s="new-journal">${icon('plus')}New journal</button></li></ul>
      <p class="note">Each journal's colour fills its entries' cards and days.</p></section>

    <section class="sgroup" aria-labelledby="sg-l"><h2 id="sg-l">Lock</h2>
      <div class="opts">${sw('lock', !!lk, 'Lock with a passcode')}
      ${lk ? `${faceOK ? sw('face', !!lk.cred, 'Unlock with Face ID') : ''}
        <button class="opt" data-s="after">Lock when away<span class="meta">${h(after)}</span></button>
        <button class="opt" data-s="passcode">Change passcode</button>
        <button class="opt" data-s="lock-now">${icon('lock')}Lock now</button>` : ''}</div>
      <p class="note">${lk ? 'Day Two locks when you open it, and again after it has been in the background for the time above.' : 'Keeps people who pick up your phone out of your journal.'} The lock is a gate, not encryption: if you forget the passcode and Face ID is off, the journal stays locked, so keep a backup.</p></section>

    <section class="sgroup" aria-labelledby="sg-pr"><h2 id="sg-pr">Prompts</h2>
      <ul class="opts"><li><a class="opt" href="#/prompts">${icon('quote')}Prompt packs<span class="meta">${P.PACKS.filter(pk => P.isOn(pk, settings.packs)).length} of ${P.PACKS.length} on</span></a></li></ul>
      <p class="note">Today shows one prompt a day from the packs that are on. Gratitude prompts open as five good things.</p></section>

    <section class="sgroup" aria-labelledby="sg-r"><h2 id="sg-r">Reminders</h2>
      <div class="opts">${rems.map(r => `<div class="rem-row"><button class="opt" data-rem="${h(r.id)}">${icon('bell')}<span class="rem-t">${h(r.name)}<span class="rem-when num">${h(R.timeLabel(r.time))} · ${h(R.daysLabel(r.days))}</span></span></button>
          <input class="switch" type="checkbox" data-rsw="${h(r.id)}" aria-label="${h(r.name)} reminder"${r.on && subd ? ' checked' : ''}></div>`).join('')}
        <button class="opt" data-s="rem-add">${icon('plus')}Add reminder</button>
        ${subd && rems.some(r => r.on) ? `<button class="opt" data-s="rem-test">Send a test notification</button>` : ''}</div>
      <p class="note">${R.capability() === 'install' ? 'Reminders work once Day Two is on your Home Screen: in Safari, tap Share, then Add to Home Screen, and open it from there.' : 'A reminder opens a new entry with the day\u2019s prompt. A small server sends it at the time you choose; it knows the time and the prompt, never what you write.'}</p></section>

    <section class="sgroup" aria-labelledby="sg-p"><h2 id="sg-p">Place and weather</h2>
      <div class="opts">${sw('loc', settings.autoLocation, 'Add place to new entries')}</div>
      <p class="note">New entries never stop to ask for your location. If the phone wants to ask first, tap Add place in the entry, or the weather on Today; entries in the next hour use the same place. Only your coordinates are sent, to OpenStreetMap for the place name and Open-Meteo for the weather. Your writing stays on this phone.</p></section>

    <section class="sgroup" aria-labelledby="sg-t"><h2 id="sg-t">Transcription</h2>
      <div class="opts">${sw('whisper', !!whisper?.on, 'Transcribe voice memos')}
        ${whisper?.on || whisper?.since ? `<button class="opt" data-s="drop-model">${icon('trash')}Remove speech model<span class="meta">${transcribe.MODEL_MB} MB</span></button>` : ''}</div>
      <p class="note">Whisper (English) runs on this phone. It's a one-time download of about ${transcribe.MODEL_MB} MB; your recordings never leave the phone.</p></section>

    <section class="sgroup" id="sync" aria-labelledby="sg-s"><h2 id="sg-s">Sync</h2>
      ${acct ? `<div class="opts">
        <button class="opt" data-s="sync-now">${icon('sync')}<span class="rem-t">Sync now<span class="rem-when sync-state" aria-live="polite">${h(syncLine())}</span></span></button>
        <div class="opt static">${icon('person')}${h(acct.name)}<span class="meta num sync-space">…</span></div>
        <button class="opt" data-s="sync-off">Stop syncing on this device</button>
        <button class="opt" data-s="sync-delete">${icon('trash')}Delete the online copy</button></div>
      <p class="note">Your journal stays the same on every device signed in as ${h(acct.name)}. It's encrypted with your sync passphrase before it leaves this device, so the server can't read it. The lock and reminders are set on each device.</p>`
      : `<div class="opts">
        <button class="opt" data-s="sync-in">${icon('person')}Sign in</button>
        <button class="opt" data-s="sync-new">${icon('plus')}Make a sync account</button></div>
      <p class="note">Keep this journal the same on your phone and laptop. Everyone has their own account, so someone else using Day Two on their own phone keeps a journal of their own. Everything is encrypted with your passphrase before it leaves this device.</p>`}</section>

    <section class="sgroup" id="backup" aria-labelledby="sg-b"><h2 id="sg-b">Backup</h2>
      <div class="opts">
        <button class="opt" data-s="export">${icon('share')}Export a backup<span class="meta">${last ? h(fmt(last, { day: 'numeric', month: 'short', ...(isThisYear(last) ? {} : { year: 'numeric' }) })) : 'Never'}</span></button>
        <label class="opt">${icon('import')}Restore from a backup<input class="vh" type="file" accept=".zip,application/zip" data-s="import"></label></div>
      <p class="note">A backup is one .zip with everything: entries, voice memos, photos, and a Markdown file for each entry that any notes app can read. Save it to Files or iCloud Drive. Restoring adds what's missing and keeps whichever copy of an entry is newer.</p></section>

    <section class="sgroup about" aria-labelledby="sg-a"><h2 id="sg-a">On this phone</h2>
      <p class="num">${plural(all.length, 'entry', 'entries')} · ${plural(memos, 'voice memo')} · ${plural(pics, 'photo')}${est?.usage ? ` · ${mb(est.usage)} used` : ''}</p>
      <p class="note">${acct ? 'Everything is kept on this device, with an encrypted copy online for your other devices.' : 'Everything stays on this device unless you export it or turn on sync.'}</p></section>`;

  const repaint = () => transition('none', async () => { const y = scrollY; await viewSettings(); scrollTo(0, y); });
  view().onclick = async (ev) => {
    const b = ev.target.closest('[data-act],[data-s],[data-journal],[data-rem]'); if (!b || b.matches('input')) return;
    if (b.dataset.act === 'back') return goBack();
    if (b.dataset.journal) return journalSheet(journals.find(j => j.id === b.dataset.journal), journals, counts, repaint);
    const s = b.dataset.s;
    if (s === 'new-journal') newJournalSheet(() => repaint());
    if (s === 'after') afterSheet(repaint);
    if (s === 'passcode') passcodeSheet(repaint);
    if (s === 'lock-now') lock.lockNow();
    if (s === 'export') exportSheet(repaint);
    if (s === 'sync-new') syncAccountSheet(true, repaint);
    if (s === 'sync-in') syncAccountSheet(false, repaint);
    if (s === 'sync-now') { sync.syncNow(); }
    if (s === 'sync-off') syncOffSheet(false, repaint);
    if (s === 'sync-delete') syncOffSheet(true, repaint);
    if (b.dataset.rem) return reminderSheet(rems.find(r => r.id === b.dataset.rem), rems, subd, repaint);
    if (s === 'rem-add') return reminderSheet(null, rems, subd, repaint);
    if (s === 'rem-test') {
      b.disabled = true;
      try { await R.test(); toast('Sent. It should arrive in a few seconds'); }
      catch (err) { toast(err.status === 429 ? 'Wait a moment, then try again' : 'The test didn\u2019t send. Try again later'); }
      setTimeout(() => { b.disabled = false; }, 3000);
    }
    if (s === 'drop-model') {
      if (!b.classList.contains('sure')) { b.classList.add('sure'); b.firstChild.nextSibling.textContent = 'Tap again to remove it'; return; }
      try { await caches.delete('transformers-cache'); } catch {}
      await db.setMeta('whisper', { on: false }); whisperOn = false;
      toast('Speech model removed'); repaint();
    }
  };
  view().onchange = async (ev) => {
    const t = ev.target;
    if (t.dataset.s === 'import') { const f = t.files[0]; t.value = ''; if (f) importSheet(f, repaint); return; }
    if (t.dataset.rsw) return reminderSwitch(t, rems, subd, repaint);
    const k = t.dataset.sw; if (!k) return;
    if (k === 'loc') { settings.autoLocation = t.checked; saveSettings(); }
    if (k === 'lock') {
      if (t.checked) { t.checked = false; passcodeSheet(repaint, true); }
      else { await lock.turnOff(); toast('Lock turned off'); repaint(); }
    }
    if (k === 'face') {
      if (t.checked) {
        try { await lock.addFaceID(); toast('Face ID is on'); } catch (err) { console.warn(err); t.checked = false; toast('Face ID wasn\'t set up'); }
      } else { await lock.removeFaceID(); }
    }
    if (k === 'whisper') {
      if (t.checked) { await transcribe.turnOn(); whisperOn = true; toast('New voice memos will be transcribed'); }
      else { await db.setMeta('whisper', { ...(await db.getMeta('whisper', {})), on: false }); whisperOn = false; }
      repaint();
    }
  };
  if (settingsFocus) { const f = settingsFocus; settingsFocus = null; landing = () => $('#' + f)?.scrollIntoView({ block: 'start' }); }
  if (acct) {
    const unsub = sync.subscribe(() => { const el = $('.sync-state'); if (el) el.textContent = syncLine(); });
    cleanup = async () => unsub();
    sync.usage().then(u => { const el = $('.sync-space'); if (el) el.textContent = `${mb(u.bytes)} of ${Math.round(u.limit / 1e9)} GB`; })
      .catch(() => { const el = $('.sync-space'); if (el) el.textContent = ''; });
  }
}

// ---- sync (js/sync.js)
function syncLine() {
  const st = sync.status, p = st.progress;
  if (p) return p.phase === 'up' ? `Sending ${p.done} of ${p.total}…` : `Fetching photos and memos, ${p.done} of ${p.total}…`;
  if (st.state === 'syncing') return 'Syncing…';
  if (st.state === 'offline') return 'Offline. It will sync when you\u2019re connected';
  if (st.state === 'error') return st.error;
  if (!st.last) return 'Not synced yet';
  const ago = Date.now() - st.last;
  return ago < 60e3 ? 'Synced just now' : ago < 3600e3 ? `Synced ${Math.round(ago / 60e3)} min ago` : `Synced ${startOfDay(st.last) === startOfDay() ? 'today' : fmt(st.last, { day: 'numeric', month: 'short' })}, ${timeOf(st.last)}`;
}
function syncAccountSheet(make, done) {
  const s = sheet(`<h2>${make ? 'Make a sync account' : 'Sign in to sync'}</h2>
    <p class="sub">${make ? 'Choose a name and a passphrase. You\u2019ll use both to sign in on your other devices.' : 'Use the name and passphrase from your other device.'}</p>
    <form class="form" autocomplete="off">
      <input class="input" name="name" placeholder="Name" aria-label="Name" maxlength="30" autocapitalize="none" autocorrect="off" spellcheck="false" required>
      <input class="input" name="pass" type="password" placeholder="Sync passphrase" aria-label="Sync passphrase" autocomplete="${make ? 'new-password' : 'current-password'}" required>
      ${make ? `<input class="input" name="pass2" type="password" placeholder="Passphrase again" aria-label="Passphrase again" autocomplete="new-password" required>
      <input class="input" name="invite" placeholder="Invite code" aria-label="Invite code" autocapitalize="none" autocorrect="off" spellcheck="false" required>` : ''}
      <p class="note sync-msg" role="status"></p>
      <button class="btn" type="submit">${make ? 'Make account and sync' : 'Sign in and sync'}</button>
    </form>
    <p class="note">${make ? 'Write the passphrase down somewhere safe. It can\u2019t be reset: without it, the online copy can\u2019t be opened (the journal on your devices is unaffected).' : 'What\u2019s on this device is added to your account\u2019s journal, and journals with the same name are joined.'}</p>`);
  const form = $('form', s.el), msg = $('.sync-msg', s.el), btn = $('button[type="submit"]', form);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const name = form.name.value.trim(), pass = form.pass.value;
    if (make && pass.length < 8) { msg.textContent = 'Use at least 8 characters. A few words is easiest to remember.'; return; }
    if (make && pass !== form.pass2.value) { msg.textContent = 'The passphrases don\u2019t match.'; return; }
    btn.disabled = true; btn.textContent = make ? 'Making your account…' : 'Signing in…'; msg.textContent = '';
    document.activeElement?.blur?.();
    try {
      // the first sync starts at once; the sheet shows its progress
      const first = make ? sync.signUp(name, pass, form.invite.value.trim()) : sync.signIn(name, pass);
      const unsub = sync.subscribe(() => { if (sync.on()) btn.textContent = syncLine(); });
      await first; unsub();
      if (sync.status.state === 'error') throw Object.assign(new Error(sync.status.error), { shown: true });
      closeSheet(); toast(make ? 'Sync is on' : `Signed in as ${sync.account()?.name || name}`); done();
    } catch (err) {
      console.warn(err);
      btn.disabled = false; btn.textContent = make ? 'Make account and sync' : 'Sign in and sync';
      if (sync.on()) { closeSheet(); toast('Sync is on. It will finish later'); done(); return; }
      msg.textContent = err.shown ? err.message : sync.explain(err);
    }
  });
  setTimeout(() => form.name.focus(), 60);
}
function syncOffSheet(remove, done) {
  const name = sync.account()?.name || '';
  const s = sheet(remove
    ? `<h2>Delete the online copy?</h2><p class="sub">The account ${h(name)} and everything stored online for it are removed, and every device stops syncing. The journal on each device stays as it is. This can\u2019t be undone.</p>
      <div class="actions"><button class="btn danger-text" data-x="go">${icon('trash', 20)}Delete online copy</button><button class="btn quiet" data-x="no">Cancel</button></div>`
    : `<h2>Stop syncing on this device?</h2><p class="sub">The journal here stays as it is; it just stops keeping in step with your other devices. You can sign in again any time.</p>
      <div class="actions"><button class="btn" data-x="go">Stop syncing</button><button class="btn quiet" data-x="no">Cancel</button></div>`);
  s.el.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-x]'); if (!b) return;
    if (b.dataset.x === 'no') return closeSheet();
    b.disabled = true;
    try {
      if (remove) await sync.deleteOnline(); else await sync.signOut();
      closeSheet(); toast(remove ? 'Online copy deleted' : 'Sync is off on this device'); done();
    } catch (err) { b.disabled = false; toast(sync.explain(err)); }
  });
}
// Changes from another device: settings again, "written today" for reminders, and the page redrawn (not
// the editor, and not under an open sheet: the next visit shows them).
async function syncArrived(ch) {
  if (ch.prefs) await loadSettings();
  for (const e of ch.entries || []) if (!e.deleted && e.journalId) R.wrote(e);
  (ch.media || []).forEach(id => photos.forget(id.replace(/\.t$/, '')));
  answeredCache = null;
  const page = document.body.dataset.page;
  if (page === 'entry' || page === 'map' || openSheet) return;
  transition('none', async () => { const y = scrollY; await route(); scrollTo(0, y); });
}

// ---- reminders (js/reminders.js)
// Turning one on when this phone isn't subscribed yet asks for notifications: that has to start inside the
// tap, so nothing is awaited before R.enable().
function reminderSwitch(t, rems, subd, done) {
  const r = rems.find(x => x.id === t.dataset.rsw); if (!r) return;
  const on = t.checked;
  if (on && !subd) {
    const cap = R.capability();
    if (cap !== 'ok') { t.checked = false; return pushHelpSheet(cap); }
    const asking = R.enable();
    t.disabled = true;
    return asking.then(async () => {
      await R.save(rems.map(x => x.id === r.id ? { ...x, on: true } : x));
      toast(`${r.name}: ${R.timeLabel(r.time)}, ${R.daysLabel(r.days).toLowerCase()}`); done();
    }, (err) => {
      console.warn(err); t.checked = false; t.disabled = false;
      if (err.code === 'denied') pushHelpSheet('denied');
      else if (err.code !== 'default') toast('Reminders couldn\u2019t be turned on. Try again in a moment');
    });
  }
  R.save(rems.map(x => x.id === r.id ? { ...x, on } : x)).then(done);
}
function pushHelpSheet(cap) {
  const text = {
    install: ['Add Day Two to your Home Screen', 'iPhone only sends notifications to apps on the Home Screen. In Safari, tap Share, then Add to Home Screen. Open Day Two from there and turn the reminder on.'],
    denied: ['Notifications are off', 'Day Two isn\u2019t allowed to send notifications. Turn them on in the Settings app under Notifications › Day Two, then come back and try again.'],
    unsupported: ['Reminders aren\u2019t available here', 'This browser can\u2019t receive notifications from Day Two.'],
  }[cap];
  const s = sheet(`<h2>${text[0]}</h2><p class="sub">${text[1]}</p><button class="btn" type="button" data-x="ok">OK</button>`);
  $('[data-x="ok"]', s.el).addEventListener('click', () => closeSheet());
}
async function reminderSheet(r, rems, subd, done) {
  const isNew = !r;
  const journals = await db.journals();
  r = r ? { ...r } : { id: 'r' + Date.now().toString(36), name: 'Write', time: '20:00', days: [0, 1, 2, 3, 4, 5, 6], journal: null, pack: null, on: true, skip: true };
  const jid = await reminderJournal(r);
  const order = [1, 2, 3, 4, 5, 6, 0];
  const narrow = (d) => new Date(2026, 0, 4 + d).toLocaleString(undefined, { weekday: 'narrow' });
  const full = (d) => new Date(2026, 0, 4 + d).toLocaleString(undefined, { weekday: 'long' });
  const s = sheet(`<h2>${isNew ? 'New reminder' : h(r.name)}</h2><form class="form rem-form">
    <input class="input" name="name" value="${h(r.name)}" aria-label="Name (the notification's title)" maxlength="40" autocomplete="off" required>
    <label class="rem-field"><span>Time</span><input class="input" type="time" name="time" value="${h(r.time)}" required></label>
    <div class="rem-days" role="group" aria-label="Days">${order.map(d => `<button type="button" class="pill" data-d="${d}" aria-pressed="${r.days.includes(d)}" aria-label="${full(d)}">${narrow(d)}</button>`).join('')}</div>
    <label class="rem-field"><span>Journal</span><select class="input" name="journal">${journals.map(j => `<option value="${j.id}"${j.id === jid ? ' selected' : ''}>${h(j.name)}</option>`).join('')}</select></label>
    <label class="rem-field"><span>Prompt</span><select class="input" name="pack"><option value="">None</option>${P.PACKS.map(pk => `<option value="${pk.id}"${pk.id === r.pack ? ' selected' : ''}>${h(pk.name)}</option>`).join('')}</select></label>
    <label class="toggle-row"><span>Skip days I\u2019ve already written</span><input class="switch" type="checkbox" name="skip"${r.skip !== false ? ' checked' : ''}></label>
    <button class="btn" type="submit">${isNew ? 'Add reminder' : 'Save'}</button>
    ${isNew ? '' : `<button class="btn quiet danger-text" type="button" data-x="del">${icon('trash', 20)}Delete reminder</button>`}</form>`);
  const form = $('form', s.el);
  form.addEventListener('click', async (ev) => {
    const d = ev.target.closest('[data-d]');
    if (d) { const on = d.getAttribute('aria-pressed') !== 'true'; if (!on && $$('[data-d][aria-pressed="true"]', form).length === 1) return; d.setAttribute('aria-pressed', on); return; }
    const x = ev.target.closest('[data-x="del"]'); if (!x) return;
    if (!x.classList.contains('sure')) { x.classList.add('sure'); x.lastChild.textContent = 'Tap again to delete'; return; }
    await R.save(rems.filter(y => y.id !== r.id)); closeSheet(); toast(`${r.name} deleted`); done();
  });
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const name = form.name.value.trim(); if (!name || !form.time.value) return;
    const next = { ...r, name, time: form.time.value.slice(0, 5), days: $$('[data-d][aria-pressed="true"]', form).map(b => +b.dataset.d),
      journal: form.journal.value, pack: form.pack.value || null, skip: form.skip.checked };
    const list = isNew ? [...rems, next] : rems.map(y => y.id === r.id ? next : y);
    const off = list.map(y => y.id === next.id ? { ...y, on: false } : y);
    // a new reminder starts on: on a phone not yet subscribed that asks for notifications, inside this tap
    if (isNew && !subd) {
      const cap = R.capability();
      if (cap !== 'ok') { R.save(off).then(() => { closeSheet(); done(); pushHelpSheet(cap); }); return; }
      R.enable().then(() => R.save(list), (err) => R.save(off).then(() => { if (err.code === 'denied') setTimeout(() => pushHelpSheet('denied'), 400); }))
        .then(() => { closeSheet(); done(); });
      return;
    }
    R.save(list).then(() => { closeSheet(); done(); });
  });
}

function journalSheet(j, journals, counts, done) {
  let color = j.color;
  const n = counts.get(j.id) || 0, other = journals.find(x => x.id !== j.id);
  const s = sheet(`<h2>${h(j.name)}</h2><form class="form">
    <input class="input" name="name" value="${h(j.name)}" aria-label="Journal name" maxlength="40" autocomplete="off" required>
    <div class="swatches" role="radiogroup" aria-label="Colour">${db.JOURNAL_COLORS.map(c => `<button type="button" class="swatch j-${c}" role="radio" aria-checked="${c === color}" aria-label="${COLOR_NAMES[c]}" data-c="${c}"></button>`).join('')}</div>
    <button class="btn" type="submit">Save</button>
    ${other ? `<button class="btn quiet danger-text" type="button" data-x="del">${icon('trash', 20)}Delete journal</button>` : ''}</form>
    ${other && n ? `<p class="note">Deleting it moves its ${plural(n, 'entry', 'entries')} to ${h(other.name)}.</p>` : ''}`);
  const form = $('form', s.el);
  form.addEventListener('click', async (ev) => {
    const c = ev.target.closest('[data-c]');
    if (c) { color = c.dataset.c; $$('.swatch', form).forEach(x => x.setAttribute('aria-checked', x === c)); return; }
    const d = ev.target.closest('[data-x="del"]'); if (!d) return;
    if (!d.classList.contains('sure')) { d.classList.add('sure'); d.lastChild.textContent = 'Tap again to delete'; return; }
    await db.deleteJournal(j.id, other.id);
    if (settings.lastJournal === j.id) { settings.lastJournal = other.id; saveSettings(); }
    closeSheet(); toast(`${j.name} deleted`); done();
  });
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const name = form.name.value.trim(); if (!name) return;
    await db.saveJournal({ ...j, name, color });
    closeSheet(); done();
  });
}
function afterSheet(done) {
  lock.config().then((c) => {
    const s = sheet(`<h2>Lock when away</h2><p class="sub">How long Day Two can be in the background before it asks for the passcode again.</p>
      <ul class="opts">${lock.AFTER.map(([ms, label]) => `<li><button class="opt" data-ms="${ms}">${label}${ms === (c?.after ?? 5 * 60e3) ? `<span class="tick">${icon('check')}</span>` : ''}</button></li>`).join('')}</ul>`);
    s.el.addEventListener('click', async (ev) => { const b = ev.target.closest('[data-ms]'); if (!b) return; await lock.setAfter(+b.dataset.ms); closeSheet(); done(); });
  });
}
// choose a passcode: six digits, then the same six again; then offer Face ID
function passcodeSheet(done, first = false) {
  let code = '';
  const s = sheet(`<h2>${first ? 'Choose a passcode' : 'New passcode'}</h2><p class="sub pc-sub">Six digits you'll remember.</p>
    <input class="input pc" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="one-time-code" aria-label="Passcode">
    <p class="note pc-msg" role="status"></p>`);
  const input = $('.pc', s.el), sub = $('.pc-sub', s.el), msg = $('.pc-msg', s.el);
  input.addEventListener('input', async () => {
    input.value = input.value.replace(/\D/g, '').slice(0, 6);
    if (input.value.length < 6) return;
    if (!code) { code = input.value; input.value = ''; sub.textContent = 'Enter it again to confirm.'; msg.textContent = ''; return; }
    if (input.value !== code) { code = ''; input.value = ''; sub.textContent = 'Six digits you\'ll remember.'; msg.textContent = 'Those didn\'t match. Choose a passcode again.'; return; }
    input.blur();
    await lock.setPasscode(code);
    const c = await lock.config();
    if (first && !c.cred && await lock.canFaceID()) {
      s.el.innerHTML = `<div class="grab" aria-hidden="true"></div><h2>Use Face ID too?</h2><p class="sub">Open Day Two with a glance; the passcode stays as the fallback.</p>
        <div class="actions"><button class="btn" data-x="face">${icon('face', 20)}Use Face ID</button><button class="btn quiet" data-x="no">Not now</button></div>`;
      s.el.addEventListener('click', async (ev) => {
        const b = ev.target.closest('[data-x]'); if (!b) return;
        if (b.dataset.x === 'face') { try { await lock.addFaceID(); } catch (err) { console.warn(err); toast('Face ID wasn\'t set up'); } }
        closeSheet(); toast('Lock is on'); done();
      });
      return;
    }
    closeSheet(); toast(first ? 'Lock is on' : 'Passcode changed'); done();
  });
  setTimeout(() => input.focus(), 60);
}
function exportSheet(done) {
  const s = sheet(`<h2>Making your backup…</h2><p class="sub">Gathering entries, voice memos and photos.</p><div class="bar" aria-hidden="true"><i style="width:3%"></i></div>`);
  const bar = $('.bar i', s.el);
  backup.exportAll((p) => { bar.style.width = Math.max(3, Math.round(p * 100)) + '%'; }).then((r) => {
    if (openSheet?.el !== s.el) return;
    const file = new File([r.blob], r.name, { type: 'application/zip' });
    s.el.innerHTML = `<div class="grab" aria-hidden="true"></div><h2>Backup ready</h2>
      <p class="sub num">${[plural(r.entries, 'entry', 'entries'), r.photos && plural(r.photos, 'photo'), r.memos && plural(r.memos, 'voice memo')].filter(Boolean).join(', ')} · ${mb(r.blob.size)}</p>
      <div class="actions"><button class="btn" data-x="save">${icon('share', 20)}Save backup</button></div>
      <p class="note">Choose “Save to Files”, then iCloud Drive or another place off this phone.</p>`;
    // the share sheet has to open inside the tap itself, so the file is made first and saved on a second tap
    $('[data-x="save"]', s.el).addEventListener('click', async () => {
      try {
        if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: r.name });
        else { const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(r.blob), download: r.name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60e3); }
        closeSheet(); toast('Backup saved'); done();
      } catch (err) { if (err?.name !== 'AbortError') { console.warn(err); toast('The backup wasn\'t saved'); } }
    });
  }).catch((err) => {
    console.error(err);
    if (openSheet?.el === s.el) s.el.innerHTML = `<div class="grab" aria-hidden="true"></div><h2>The backup didn't work</h2><p class="sub">${h(err.message)}</p>`;
  });
}
async function importSheet(file, done) {
  const s = sheet(`<h2>Reading the backup…</h2><p class="sub">${h(file.name)}</p>`);
  let r;
  try { r = await backup.readBackup(file); }
  catch (err) { if (openSheet?.el === s.el) s.el.innerHTML = `<div class="grab" aria-hidden="true"></div><h2>This backup can't be restored</h2><p class="sub">${h(err.message)}</p>`; return; }
  if (openSheet?.el !== s.el) return;
  const made = r.exported ? fmt(Date.parse(r.exported), { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  const change = r.fresh + r.newer;
  s.el.innerHTML = `<div class="grab" aria-hidden="true"></div><h2>Restore this backup?</h2>
    <p class="sub num">${made ? `Made ${h(made)}. ` : ''}${plural(r.total, 'entry', 'entries')}: ${r.fresh} not on this phone${r.newer ? `, ${r.newer} newer than the copy here` : ''}.</p>
    <div class="actions">${change ? `<button class="btn" data-x="go">${icon('import', 20)}Restore ${plural(change, 'entry', 'entries')}</button>` : ''}<button class="btn quiet" data-x="no">${change ? 'Cancel' : 'Close'}</button></div>
    <p class="note">${change ? 'Entries on this phone that are newer than the backup stay as they are.' : 'Everything in this backup is already on this phone.'}</p>`;
  s.el.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-x]'); if (!b) return;
    if (b.dataset.x === 'no') return closeSheet();
    b.disabled = true; b.lastChild.textContent = 'Restoring…';
    try {
      const n = await backup.restore(r);
      closeSheet(); toast(`Restored ${plural(n.added + n.updated, 'entry', 'entries')}`); done();
    } catch (err) { console.error(err); closeSheet(); toast('The restore stopped: ' + err.message); }
  });
}

// ------------------------------------------------------------------ the laptop sidebar
// On a wide screen (styles.css, min-width 1024px) the views live in a sidebar on the left instead of
// the round buttons in Today's header. It's drawn once; the page in view is marked after every route.
const RAIL = [['today', '#/', 'book', 'Today'], ['all', '#/', 'lines', 'Timeline'], ['cal', `#/cal/${new Date().getFullYear()}`, 'cal', 'Calendar'],
  ['map', '#/map', 'map', 'Map'], ['search', '#/search', 'search', 'Search'], ['prompts', '#/prompts', 'quote', 'Prompts'], ['settings', '#/settings', 'gear', 'Settings']];
function buildRail() {
  const el = document.createElement('nav');
  el.id = 'rail'; el.setAttribute('aria-label', 'Day Two');
  el.innerHTML = `<div class="rl-brand"><img src="icons/dt3-192.png" alt="" width="32" height="32"><span>Day Two</span></div>
    <button class="btn rl-new" data-rail="new">${icon('plus', 20)}New entry</button>
    <ul>${RAIL.map(([k, href, ic, label]) => `<li><a href="${href}" data-rail="${k}">${icon(ic, 20)}<span>${label}</span></a></li>`).join('')}</ul>`;
  el.addEventListener('click', (ev) => {
    const a = ev.target.closest('[data-rail]'); if (!a) return;
    const k = a.dataset.rail;
    if (k === 'new') return newEntry();
    if (k !== 'today' && k !== 'all') return;
    // Today and Timeline are the same page with a different pill
    const want = k === 'all' ? 'all' : (filter === 'all' ? 'today' : filter);
    if (document.body.dataset.page === 'today') { ev.preventDefault(); ev.stopPropagation(); if (want !== filter) { filter = want; sessionStorage.setItem('daytwo.filter', filter); transition('fade', viewToday).then(markRail); } }
    else { filter = want; sessionStorage.setItem('daytwo.filter', filter); }
  }, true);
  $('#view').before(el);
}
function markRail() {
  const page = document.body.dataset.page;
  const on = page === 'today' ? (filter === 'all' ? 'all' : 'today') : page === 'entry' ? null : page;
  document.querySelectorAll('#rail a[data-rail]').forEach(a => a.toggleAttribute('aria-current', a.dataset.rail === on));
}

// ------------------------------------------------------------------ boot
async function boot() {
  buildRail();
  wideMQ.addEventListener('change', () => { if (document.body.dataset.page === 'today' && !openSheet) viewToday(); });
  setupGestures();
  addEventListener('scroll', () => document.body.classList.toggle('scrolled', scrollY > 4), { passive: true });
  try {
    await db.journals();
    await loadSettings();
  } catch (e) {
    const m = $('#splash-msg'); m.hidden = false; m.textContent = 'Day Two could not open its storage: ' + e.message; return;
  }
  await lock.watch();   // the lock screen goes up before anything is drawn behind it
  // thumbnails fill themselves in wherever a list puts them
  let hyd = 0;
  new MutationObserver(() => { hyd ||= requestAnimationFrame(() => { hyd = 0; photos.hydrate($('#view')); photos.hydrate($('#sheet-root')); photos.sweep(); }); })
    .observe(document.body, { childList: true, subtree: true });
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
  if (/^#\/e\//.test(here()) && !(await db.entry(here().slice(4)))) { replaceHash('#/'); navStack[0] = lastHash = '#/'; }
  // a reminder's notification opened the app at '#/new?…': start on Today and open the new entry over it
  let startLink = null;
  if (/^#\/new\?/.test(here())) { startLink = here(); replaceHash('#/'); navStack[0] = lastHash = '#/'; }
  addEventListener('hashchange', () => {
    if (!OWN_HISTORY) return onHashChange();
    // only something outside the app sets the address there (iOS opening a link in the running app)
    const hash = location.hash; if (!hash) return;
    history.replaceState(null, '', location.pathname + location.search);
    nav(hash);
  });
  await route();
  land(false);
  if (startLink) openLink(startLink);
  R.configure({ promptFor: reminderPrompt, journalFor: reminderJournal });
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (ev) => { if (ev.data?.type === 'open') openLink(ev.data.url); });
    navigator.serviceWorker.startMessages?.();
  }
  setTimeout(() => R.sync(), 2000);
  await sync.init({ busyId: () => editing?.id, takeOpen: (v) => !!takeRemote?.(v), onChanges: syncArrived });
  // a cold start shows the launch screen for at least a moment, then dissolves it; resumes never see it
  const hold = 300 - performance.now();
  if (hold > 0 && !document.documentElement.classList.contains('no-splash')) await new Promise(r => setTimeout(r, hold));
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  document.body.classList.add('ready');
  setTimeout(() => $('#splash')?.remove(), 500);
  // get the map library going in the quiet after start-up, so the map opens without a wait (a finger on
  // the map button starts it at once if that comes sooner)
  const warmMap = () => (window.requestIdleCallback || ((f) => setTimeout(f, 0)))(() => mapWarm(), { timeout: 3000 });
  setTimeout(warmMap, 2500);
  document.addEventListener('pointerdown', (ev) => { if (ev.target.closest?.('a[href^="#/map"]')) mapWarm(); }, true);

  // Today's greeting, date and header drift as the app sits open for hours: redraw on return
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    R.sync();   // on the way out (a prompt shuffled, a reminder answered) and back (a new day's prompts)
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
