// The map: MapLibre GL JS (pinned jsDelivr URL, loaded only when the map is first opened; sw.js keeps a
// copy in its library cache) over OpenFreeMap vector tiles, in Day Two's own quiet paper style.
// Pins and clusters are DOM markers, so they take the journal colours, the typeface and dark mode from
// styles.css. Only tile and font requests go to OpenFreeMap (they show which part of the world is on
// screen); entries themselves never leave the phone.
const ML = 'https://cdn.jsdelivr.net/npm/maplibre-gl@6.22.0/dist/';
export const LIB_URLS = [ML + 'maplibre-gl.mjs', ML + 'maplibre-gl-worker.mjs', ML + 'maplibre-gl.css'];

const TILEJSON = 'https://tiles.openfreemap.org/planet';
let libp = null;
export function load() {
  return libp ||= (async () => {
    const css = new Promise((resolve, reject) => {
      const l = document.createElement('link');
      l.rel = 'stylesheet'; l.href = ML + 'maplibre-gl.css'; l.crossOrigin = 'anonymous';
      l.onload = resolve; l.onerror = () => reject(new Error('The map style sheet did not load'));
      document.head.appendChild(l);
    });
    const [lib] = await Promise.all([import(ML + 'maplibre-gl.mjs'), css]);
    // two workers cut tiles in parallel (MapLibre starts with one); then start them now, not on the first tile
    if (lib.getWorkerCount?.() < 2) lib.setWorkerCount?.(2);
    lib.prewarm?.();
    return lib;
  })().catch((e) => { libp = null; throw e; });
}

// Get the map ready before it's asked for: called once Today has settled. The library comes from the
// service worker's cache (no download after the first), so this moves its parsing and the worker start-up
// off the tap. The tile index (one small file, no place in it) is fetched into the HTTP cache, where
// MapLibre finds it, and the tile server's connection is opened.
let warmed = false;
export function warm() {
  if (warmed || !navigator.onLine) return;
  warmed = true;
  const pc = document.createElement('link');
  pc.rel = 'preconnect'; pc.href = 'https://tiles.openfreemap.org'; pc.crossOrigin = 'anonymous';
  document.head.appendChild(pc);
  load().then(() => fetch(TILEJSON, { mode: 'cors', credentials: 'same-origin' }).catch(() => {})).catch(() => { warmed = false; });
}

// ---------------------------------------------------------------- the paper style
const INK = {
  light: { land: '#EDE4D2', water: '#C3D2CB', waterLine: '#B3C6BE', green: '#DCE0C6', road: '#FAF6EE', roadMinor: '#F5EFE3', rail: '#CFC3AD',
    building: '#E3D9C5', border: '#9C9586', text: '#55605C', textSoft: '#7B827E', waterText: '#5F7F78', halo: '#F2EADB' },
  dark: { land: '#171C1B', water: '#1E2D2B', waterLine: '#263936', green: '#1B2420', road: '#2B3432', roadMinor: '#242C2A', rail: '#333D3A',
    building: '#202826', border: '#5A6461', text: '#B3AC9F', textSoft: '#8C877D', waterText: '#6F9A93', halo: '#161B1A' },
};
const NAME = ['coalesce', ['get', 'name_en'], ['get', 'name:latin'], ['get', 'name']];
const zoomed = (...stops) => ['interpolate', ['exponential', 1.6], ['zoom'], ...stops];
const cls = (...names) => ['match', ['get', 'class'], names, true, false];

export function mapStyle(dark) {
  const c = dark ? INK.dark : INK.light;
  const line = (id, minzoom, filter, color, width, extra = {}) => ({ id, type: 'line', source: 'ofm', 'source-layer': 'transportation', minzoom, filter,
    layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': width, ...extra } });
  const label = (id, minzoom, maxzoom, filter, size, font = 'Noto Sans Regular', color = c.text, extra = {}) => ({ id, type: 'symbol', source: 'ofm', 'source-layer': 'place', minzoom, maxzoom, filter,
    layout: { 'text-field': NAME, 'text-font': [font], 'text-size': size, 'text-max-width': 8, ...extra },
    paint: { 'text-color': color, 'text-halo-color': c.halo, 'text-halo-width': 1.4 } });
  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: { ofm: { type: 'vector', url: TILEJSON } },
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': c.land } },
      { id: 'green', type: 'fill', source: 'ofm', 'source-layer': 'landcover', filter: cls('wood', 'grass'), paint: { 'fill-color': c.green, 'fill-opacity': .7 } },
      { id: 'park', type: 'fill', source: 'ofm', 'source-layer': 'park', paint: { 'fill-color': c.green, 'fill-opacity': .8 } },
      { id: 'water', type: 'fill', source: 'ofm', 'source-layer': 'water', filter: ['!=', ['get', 'brunnel'], 'tunnel'], paint: { 'fill-color': c.water } },
      { id: 'waterway', type: 'line', source: 'ofm', 'source-layer': 'waterway', minzoom: 8, paint: { 'line-color': c.waterLine, 'line-width': zoomed(8, .5, 14, 2, 18, 6) } },
      { id: 'building', type: 'fill', source: 'ofm', 'source-layer': 'building', minzoom: 14, paint: { 'fill-color': c.building, 'fill-opacity': zoomed(14, 0, 15, 1) } },
      line('rail', 10, cls('rail', 'transit'), c.rail, zoomed(10, .5, 16, 1.5), { 'line-dasharray': [3, 3] }),
      line('road-minor', 12, cls('minor', 'service', 'track'), c.roadMinor, zoomed(12, .5, 15, 2.5, 18, 10)),
      line('road-mid', 8, cls('secondary', 'tertiary'), c.road, zoomed(8, .4, 12, 1.4, 15, 4, 18, 14)),
      line('road-major', 5, cls('motorway', 'trunk', 'primary'), c.road, zoomed(5, .5, 10, 1.6, 14, 5, 18, 18)),
      { id: 'border', type: 'line', source: 'ofm', 'source-layer': 'boundary', filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]],
        paint: { 'line-color': c.border, 'line-width': zoomed(1, .6, 8, 1.2), 'line-dasharray': [4, 3] } },
      { id: 'region-border', type: 'line', source: 'ofm', 'source-layer': 'boundary', minzoom: 5, filter: ['all', ['==', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]],
        paint: { 'line-color': c.border, 'line-width': .6, 'line-opacity': .5, 'line-dasharray': [2, 3] } },
      { id: 'water-name', type: 'symbol', source: 'ofm', 'source-layer': 'water_name', filter: cls('ocean', 'sea', 'lake', 'bay'),
        layout: { 'text-field': NAME, 'text-font': ['Noto Sans Italic'], 'text-size': 12, 'text-max-width': 6, 'text-letter-spacing': .05 },
        paint: { 'text-color': c.waterText, 'text-halo-color': c.water, 'text-halo-width': 1 } },
      label('neighbourhood', 13, 24, cls('suburb', 'quarter', 'neighbourhood'), 12, 'Noto Sans Regular', c.textSoft),
      label('village', 11, 24, cls('village', 'hamlet'), 12, 'Noto Sans Regular', c.textSoft),
      label('town', 8, 24, cls('town'), zoomed(8, 11, 14, 14)),
      label('city', 4, 24, cls('city'), zoomed(4, 11, 10, 16), 'Noto Sans Bold'),
      label('country', 1, 7, cls('country'), zoomed(1, 10, 6, 13), 'Noto Sans Bold', c.textSoft, { 'text-transform': 'uppercase', 'text-letter-spacing': .12 }),
    ],
  };
}

// ---------------------------------------------------------------- the map with its pins
// places: [{pid, lat, lon, n, color, label}]; onPlace(pid) when a pin is tapped. Clusters zoom in.
const SAIL = `<svg class="sail" viewBox="0 0 34 44" aria-hidden="true">
  <path class="cloth" d="M17 3c5.5 8.5 9.5 19 10.5 30H8c2.4-10.2 5.3-20 9-30Z"/>
  <path class="hull" d="M3.5 35.5h27l-4.2 6.5H7.7Z"/></svg>`;

// the camera that shows these places: one place close up, several fitted inside the bar and pin margins
const PAD = { top: 110, bottom: 80, left: 48, right: 48 };
function boundsOf(list) {
  let w = 180, s = 90, e = -180, n = -90;
  for (const p of list) { w = Math.min(w, p.lon); e = Math.max(e, p.lon); s = Math.min(s, p.lat); n = Math.max(n, p.lat); }
  return [[w, s], [e, n]];
}

// places (optional): start already framed on them, so the world view's tiles are never fetched first
export async function createMap(el, { dark, center, zoom, places: framed, onPlace }) {
  const ml = await load();
  const camera = center ? { center, zoom: zoom ?? 13 }
    : framed?.length === 1 ? { center: [framed[0].lon, framed[0].lat], zoom: 12 }
    : framed?.length ? { bounds: boundsOf(framed), fitBoundsOptions: { padding: PAD, maxZoom: 12 } }
    : { center: [10, 30], zoom: 1.4 };
  const map = new ml.Map({
    container: el, style: mapStyle(dark), ...camera,
    minZoom: 0, maxZoom: 18, attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false,
    fadeDuration: 120, cooperativeGestures: false,
    // a phone's 3x screen drawn at 2x: half the pixels to fill on every frame, and vector lines stay crisp
    pixelRatio: Math.min(devicePixelRatio || 1, 2),
  });
  // the map fades up from the paper once its first tiles are drawn (or after a moment, whichever is first),
  // so streets never pop in square by square; the pins are already standing on the paper by then
  el.classList.remove('shown');
  const show = () => { clearTimeout(showTimer); el.classList.add('shown'); };
  const showTimer = setTimeout(show, 900);
  map.once('load', show);
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation?.();
  map.addControl(new ml.AttributionControl({ compact: true }), 'bottom-right');

  let places = [], selected = null, entrance = 0;
  // the markers on the map, keyed by what they show (a cluster by its first place and its count)
  let shown = new Map();

  // Clusters are worked out here, from the places themselves, rather than by a GeoJSON source: that runs
  // in MapLibre's worker, behind the street tiles (at world zoom a tile can be over a megabyte), so the
  // pins came up last. A journal has hundreds of places at most, so a greedy pass in screen space at each
  // whole zoom level is instant; each level is worked out once and kept until the places change.
  const RADIUS = 44, CLUSTER_MAX_ZOOM = 15;
  const mx = (lon) => (lon + 180) / 360;
  const my = (lat) => { const s = Math.sin(lat * Math.PI / 180); return .5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };
  const unx = (x) => x * 360 - 180;
  const uny = (y) => 360 / Math.PI * Math.atan(Math.exp((1 - 2 * y) * Math.PI)) - 90;
  let byZoom = new Map();
  function clustersAt(z) {
    if (byZoom.has(z)) return byZoom.get(z);
    const scale = 512 * 2 ** z, r2 = RADIUS * RADIUS, pts = places.map(p => ({ p, x: mx(p.lon) * scale, y: my(p.lat) * scale, taken: false }));
    const out = [];
    // busiest places first, so a cluster gathers around where most was written
    pts.sort((a, b) => b.p.n - a.p.n);
    for (const a of pts) {
      if (a.taken) continue;
      a.taken = true;
      if (z > CLUSTER_MAX_ZOOM) { out.push({ pin: a.p }); continue; }
      const group = [a];
      for (const b of pts) if (!b.taken && (b.x - a.x) ** 2 + (b.y - a.y) ** 2 <= r2) { b.taken = true; group.push(b); }
      if (group.length === 1) { out.push({ pin: a.p }); continue; }
      let n = 0, sx = 0, sy = 0;
      for (const g of group) { n += g.p.n; sx += g.x * g.p.n; sy += g.y * g.p.n; }
      out.push({ members: group.map(g => g.p), n, at: [unx(sx / n / scale), uny(sy / n / scale)], key: `c${a.p.pid}:${group.length}:${n}` });
    }
    byZoom.set(z, out);
    return out;
  }

  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
  function pinEl(p) {
    const wrap = document.createElement('div');
    wrap.className = 'mk';
    wrap.innerHTML = `<button class="mpin j-${p.color}${p.n > 1 ? ' many' : ''}${p.pid === selected ? ' sel' : ''}" data-pid="${esc(p.pid)}"
      aria-label="${esc(p.label || 'A place')}, ${p.n} ${p.n === 1 ? 'entry' : 'entries'}"><span class="disc">${p.n > 1 ? p.n : ''}</span>${SAIL}</button>`;
    wrap.firstElementChild.addEventListener('click', (ev) => { ev.stopPropagation(); onPlace?.(p.pid); });
    return wrap;
  }
  // a cluster opens onto exactly the places inside it
  function clusterEl(c) {
    const wrap = document.createElement('div');
    wrap.className = 'mk';
    const d = Math.round(34 + Math.min(22, Math.log2(c.n) * 4));
    wrap.innerHTML = `<button class="mclus" style="--d:${d}px" aria-label="${c.n} entries here; zoom in">${c.n}</button>`;
    wrap.firstElementChild.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const cam = map.cameraForBounds(boundsOf(c.members), { padding: PAD, maxZoom: CLUSTER_MAX_ZOOM + 1 });
      map.easeTo({ center: cam?.center || c.at, zoom: Math.max(cam?.zoom ?? 0, map.getZoom() + 1), duration: reduced() ? 0 : 450 });
    });
    return wrap;
  }
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Only markers in and around the view are on the map (MapLibre moves every marker on every frame of a
  // pan); the set is redone when the zoom level changes or a move ends.
  function sync() {
    const z = Math.floor(map.getZoom());
    const bb = map.getBounds(), padLon = (bb.getEast() - bb.getWest()) * .5, padLat = (bb.getNorth() - bb.getSouth()) * .5;
    const W = bb.getWest() - padLon, E = bb.getEast() + padLon, S = bb.getSouth() - padLat, N = bb.getNorth() + padLat;
    const wide = E - W >= 360;
    const inView = ([lon, lat]) => lat >= S && lat <= N && (wide || (lon >= W && lon <= E) || (lon + 360 >= W && lon + 360 <= E) || (lon - 360 >= W && lon - 360 <= E));
    const next = new Map();
    let staggered = 0;
    for (const c of clustersAt(z)) {
      const at = c.pin ? [c.pin.lon, c.pin.lat] : c.at;
      if (!inView(at)) continue;
      const id = c.pin ? `p${c.pin.pid}:${c.pin.n}:${c.pin.color}` : c.key;
      let mk = shown.get(id);
      if (!mk) {
        const elm = c.pin ? pinEl(c.pin) : clusterEl(c);
        // a new marker rises out of the paper; the first ones after new data follow each other (capped)
        const btn = elm.firstElementChild;
        btn.classList.add('rise');
        if (performance.now() < entrance) btn.style.animationDelay = `${Math.min(staggered++ * 45, 315)}ms`;
        btn.addEventListener('animationend', () => { btn.classList.remove('rise'); btn.style.animationDelay = ''; }, { once: true });
        mk = new ml.Marker({ element: elm, anchor: 'center' }).setLngLat(at).addTo(map);
      }
      next.set(id, mk);
    }
    for (const [id, mk] of shown) if (!next.has(id)) mk.remove();
    shown = next;
  }
  let syncedZoom = null;
  map.on('zoom', () => { const z = Math.floor(map.getZoom()); if (z !== syncedZoom) { syncedZoom = z; sync(); } });
  map.on('moveend', sync);

  const ready = new Promise((r) => map.isStyleLoaded() ? r() : map.once('style.load', r));
  return {
    map, ready,
    setPlaces(list) {
      places = list;
      entrance = performance.now() + 1200;   // pins that arrive with new data rise in one after another
      byZoom = new Map();
      sync();   // markers showing the same thing as before stay up; only new ones rise
    },
    fit(list = places, { animate = false, padding } = {}) {
      if (!list.length) return;
      const pad = padding || PAD;   // room for the bar and a pin's own size
      if (list.length === 1) { map.jumpTo({ center: [list[0].lon, list[0].lat], zoom: 12 }); return; }
      map.fitBounds(boundsOf(list), { padding: pad, maxZoom: 12, duration: animate ? 600 : 0 });
    },
    focus(lat, lon, z = 13) { map.jumpTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), z) }); },
    select(pid) {
      selected = pid;
      for (const b of el.querySelectorAll('.mpin')) b.classList.toggle('sel', b.dataset.pid === pid);
    },
    setDark(d) { map.setStyle(mapStyle(d)); },
    resize() { map.resize(); },
  };
}
