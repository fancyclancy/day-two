// Day Two: app shell, Today, the entry editor. Navigation layer ported from Oppslag (see its CLAUDE.md):
// View Transitions between pages, an iOS-style swipe-back that follows the finger, and a single history
// entry in the Home Screen app so iOS's own swipe-back has nowhere to go.
import * as db from './db.js';
import * as geo from './geo.js';
import { icon } from './icons.js';
import { WAVE } from './motifs.js';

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
];
const depth = (hash) => /^#\/e\//.test(hash) ? 1 : 0;
const navStack = [location.hash || '#/'];
const scrollMem = new Map();
let lastHash = location.hash || '#/';
let cleanup = null;
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';

async function route() {
  const c = cleanup; cleanup = null;
  await c?.();
  closeSheet(true);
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
  await transition(instant ? 'none' : dir, async () => { await route(); window.scrollTo(0, y); });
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
  await transition(dir, async () => { await route(); window.scrollTo(0, 0); });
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
  const marks = (has('audio') ? icon('mic') : '') + (has('photo') ? icon('photo') : '');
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
    <header class="t-greet"><div><h1>${greeting()}</h1><p>${todayCount ? `${plural(todayCount, 'entry', 'entries')} today` : 'Nothing written yet today'}</p></div></header>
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
  view().onclick = async (ev) => {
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

// ------------------------------------------------------------------ ENTRY EDITOR
// A new entry lives only in memory until something is written; leaving it empty discards it.
const drafts = new Map();
async function newEntry() {
  const journals = await db.journals();
  const jid = journals.some(j => j.id === settings.lastJournal) ? settings.lastJournal : journals[0].id;
  const e = db.newEntry(jid);
  e.isNew = true;
  drafts.set(e.id, e);
  if (settings.autoLocation) locate(e);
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
const stripTransient = (e) => { const { isNew, locating, locDenied, ...rest } = e; return rest; };
// save without the editor's own flags, and carry the stored day and edit time back
async function store(e) { const s = await db.saveEntry(stripTransient(e)); e.updated = s.updated; e.day = s.day; return e; }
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
    <textarea class="ed-text" placeholder="What happened today?" aria-label="Entry">${h(e.text)}</textarea>
    <p class="ed-foot"></p>`;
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
  const typing = () => { done.hidden = !(document.activeElement === title || document.activeElement === text); };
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
  };
  // a brand-new entry opens ready to type (iOS only raises the keyboard inside the tap's own task, so
  // this works in a browser tab and on desktop; on the phone one tap on the page starts writing)
  if (e.isNew) requestAnimationFrame(() => text.focus({ preventScroll: true }));

  cleanup = async () => {
    document.removeEventListener('visibilitychange', flush);
    removeEventListener('pagehide', flush);
    await save();
    editing = null;
  };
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
      ${place ? `<li><button class="opt" data-p="remove">${icon('close')}Remove place and weather</button></li>` : ''}
    </ul>
    <label class="toggle-row"><span>Add place to new entries</span><input class="switch" type="checkbox" ${settings.autoLocation ? 'checked' : ''}></label>
    <p class="note">${perm === 'denied' || e.locDenied ? 'Location is turned off for Day Two. Turn it on in Settings › Privacy & Security › Location Services › Safari Websites.' : 'Only your coordinates are sent, to OpenStreetMap for the place name and Open-Meteo for the weather. Your writing stays on this phone.'}</p>`);
  s.el.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-p]'); if (!b) return;
    closeSheet();
    if (b.dataset.p === 'remove') { e.loc = null; e.weather = null; paintSide(e); if (!e.isNew) store(e); }
    if (b.dataset.p === 'here') locate(e, { fresh: true });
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
  // an entry link from an earlier session that was never written in: start on Today instead
  if (/^#\/e\//.test(location.hash) && !(await db.entry(location.hash.slice(4)))) { history.replaceState(null, '', '#/'); navStack[0] = lastHash = '#/'; }
  addEventListener('hashchange', onHashChange);
  await route();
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
