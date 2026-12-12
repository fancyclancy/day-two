// The map: MapLibre GL JS (pinned jsDelivr URL, loaded only when the map is first opened; sw.js keeps a
// copy in its library cache) over OpenFreeMap vector tiles, in Day Two's own quiet paper style.
// Pins and clusters are DOM markers, so they take the journal colours, the typeface and dark mode from
// styles.css. Only tile and font requests go to OpenFreeMap (they show which part of the world is on
// screen); entries themselves never leave the phone.
const ML = 'https://cdn.jsdelivr.net/npm/maplibre-gl@6.22.0/dist/';
export const LIB_URLS = [ML + 'maplibre-gl.mjs', ML + 'maplibre-gl-worker.mjs', ML + 'maplibre-gl.css'];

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
    return lib;
  })().catch((e) => { libp = null; throw e; });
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
    sources: { ofm: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } },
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

export async function createMap(el, { dark, center, zoom, onPlace }) {
  const ml = await load();
  const map = new ml.Map({
    container: el, style: mapStyle(dark), center: center || [10, 30], zoom: zoom ?? 1.4,
    minZoom: 0, maxZoom: 18, attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false,
    fadeDuration: 120, cooperativeGestures: false,
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation?.();
  map.addControl(new ml.AttributionControl({ compact: true }), 'bottom-right');

  let places = [], selected = null;
  // the markers on the map, keyed by what they show: a cluster id means something else after new data,
  // so its count and place are part of the key, and old markers stay up until the new data is ready
  let shown = new Map();
  const data = () => ({ type: 'FeatureCollection', features: places.map(p => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
    properties: { pid: p.pid, n: p.n, color: p.color, label: p.label } })) });
  const addSource = () => {
    if (map.getSource('places')) return;
    map.addSource('places', { type: 'geojson', data: data(), cluster: true, clusterRadius: 44, clusterMaxZoom: 15, clusterProperties: { n: ['+', ['get', 'n']] } });
    // an invisible layer, so the source's tiles are made and can be read for the markers
    map.addLayer({ id: 'places-hit', type: 'circle', source: 'places', paint: { 'circle-radius': 0, 'circle-opacity': 0 } });
  };
  map.on('style.load', addSource);

  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
  function pinEl(p) {
    const wrap = document.createElement('div');
    wrap.className = 'mk';
    wrap.innerHTML = `<button class="mpin j-${p.color}${p.n > 1 ? ' many' : ''}${p.pid === selected ? ' sel' : ''}" data-pid="${esc(p.pid)}"
      aria-label="${esc(p.label || 'A place')}, ${p.n} ${p.n === 1 ? 'entry' : 'entries'}"><span class="disc">${p.n > 1 ? p.n : ''}</span>${SAIL}</button>`;
    wrap.firstElementChild.addEventListener('click', (ev) => { ev.stopPropagation(); onPlace?.(p.pid); });
    return wrap;
  }
  function clusterEl(p, id, coords) {
    const wrap = document.createElement('div');
    wrap.className = 'mk';
    const d = Math.round(34 + Math.min(22, Math.log2(p.n) * 4));
    wrap.innerHTML = `<button class="mclus" style="--d:${d}px" aria-label="${p.n} entries here; zoom in">${p.n}</button>`;
    wrap.firstElementChild.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      try {
        const z = await map.getSource('places').getClusterExpansionZoom(id);
        map.easeTo({ center: coords, zoom: Math.min(z + .3, 17), duration: 450 });
      } catch { map.easeTo({ center: coords, zoom: map.getZoom() + 2 }); }
    });
    return wrap;
  }
  function sync() {
    if (!map.getSource('places') || !map.isSourceLoaded('places')) return;
    const next = new Map();
    for (const f of map.querySourceFeatures('places')) {
      const p = f.properties, isCluster = !!p.cluster;
      const at = f.geometry.coordinates;
      const id = isCluster ? `c${p.cluster_id}:${p.n}:${at}` : `p${p.pid}:${p.n}:${p.color}`;
      if (next.has(id)) continue;   // a feature on a tile edge comes twice
      let mk = shown.get(id);
      if (!mk) mk = new ml.Marker({ element: isCluster ? clusterEl(p, p.cluster_id, at) : pinEl(p), anchor: 'center' }).setLngLat(at).addTo(map);
      next.set(id, mk);
    }
    for (const [id, mk] of shown) if (!next.has(id)) mk.remove();
    shown = next;
  }
  map.on('render', sync);
  map.on('sourcedata', (ev) => { if (ev.sourceId === 'places') sync(); });

  function boundsOf(list) {
    let w = 180, s = 90, e = -180, n = -90;
    for (const p of list) { w = Math.min(w, p.lon); e = Math.max(e, p.lon); s = Math.min(s, p.lat); n = Math.max(n, p.lat); }
    return [[w, s], [e, n]];
  }
  const ready = new Promise((r) => map.loaded() ? r() : map.once('load', r));
  return {
    map, ready,
    setPlaces(list) {
      places = list;
      map.getSource('places')?.setData(data());
      map.triggerRepaint();
    },
    fit(list = places, { animate = false, padding } = {}) {
      if (!list.length) return;
      const pad = padding || { top: 110, bottom: 80, left: 48, right: 48 };   // room for the bar and a pin's own size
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
