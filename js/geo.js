// Where you are and what the weather is, for new entries and the Today header.
// Only coordinates go out: to OpenStreetMap Nominatim for a place name and to Open-Meteo for the weather
// (both free, no key). Entry text never leaves the phone. Every step fails softly: no fix, no name or no
// weather just means the entry is saved without it.

const round = (v, n = 3) => Math.round(v * 10 ** n) / 10 ** n;
const CACHE_KEY = 'daytwo.places';

export function fix({ fresh = false } = {}) {
  return new Promise((resolve) => {
    if (!('geolocation' in navigator)) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: round(p.coords.latitude, 5), lon: round(p.coords.longitude, 5), acc: Math.round(p.coords.accuracy) }),
      (err) => resolve(err.code === 1 ? 'denied' : null),
      { enableHighAccuracy: false, timeout: 12000, maximumAge: fresh ? 0 : 5 * 60 * 1000 });
  });
}

// 'granted' | 'denied' | 'prompt' (or 'prompt' when the browser won't say)
export async function permission() {
  try { return (await navigator.permissions.query({ name: 'geolocation' })).state; } catch { return 'prompt'; }
}

async function getJSON(url, ms = 8000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { const r = await fetch(url, { signal: ctl.signal }); if (!r.ok) throw new Error(r.status); return await r.json(); }
  finally { clearTimeout(t); }
}

// Place names are cached by coordinates rounded to ~100 m, so walking around the same block doesn't
// ask Nominatim again (its policy is at most one request a second, and kindness beyond that).
function cached(k) { try { return JSON.parse(localStorage.getItem(CACHE_KEY) || '{}')[k] || null; } catch { return null; } }
function remember(k, v) {
  try {
    const all = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}');
    all[k] = v;
    const keys = Object.keys(all); if (keys.length > 200) delete all[keys[0]];
    localStorage.setItem(CACHE_KEY, JSON.stringify(all));
  } catch {}
}
export async function placeName(lat, lon) {
  const k = `${round(lat)},${round(lon)}`;
  const hit = cached(k); if (hit) return hit;
  try {
    const j = await getJSON(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=16&addressdetails=1&accept-language=en`);
    const a = j.address || {};
    const local = a.neighbourhood || a.suburb || a.quarter || a.city_district || a.village || a.hamlet || a.town || a.city || a.municipality || a.county || '';
    const town = a.city || a.town || a.village || a.municipality || a.county || '';
    const v = { place: local || town || j.name || '', area: town && town !== local ? town : '', country: a.country || '' };
    if (v.place) remember(k, v);
    return v;
  } catch { return null; }
}

export async function weatherAt(lat, lon) {
  try {
    const j = await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code,is_day&timezone=auto`);
    const c = j.current; if (!c) return null;
    return { temp: Math.round(c.temperature_2m), code: c.weather_code, day: c.is_day === 1 };
  } catch { return null; }
}

// Location and weather together. Returns { loc, weather } (either may be null), or 'denied'.
export async function here(opts) {
  const f = await fix(opts);
  if (f === 'denied') return 'denied';
  if (!f) return { loc: null, weather: null };
  const [name, weather] = await Promise.all([placeName(f.lat, f.lon), weatherAt(f.lat, f.lon)]);
  return { loc: { lat: f.lat, lon: f.lon, ...(name || { place: '', area: '', country: '' }) }, weather };
}

// WMO weather codes (Open-Meteo) in words, with the icon to draw
export function describe(w) {
  if (!w) return null;
  const c = w.code;
  const [label, icon] =
    c === 0 ? ['Clear', w.day ? 'sun' : 'moon'] :
    c === 1 ? ['Mostly clear', w.day ? 'sun' : 'moon'] :
    c === 2 ? ['Partly cloudy', w.day ? 'cloudSun' : 'cloudMoon'] :
    c === 3 ? ['Overcast', 'cloud'] :
    c === 45 || c === 48 ? ['Fog', 'fog'] :
    c >= 51 && c <= 57 ? ['Drizzle', 'rain'] :
    c === 66 || c === 67 ? ['Freezing rain', 'rain'] :
    c >= 61 && c <= 65 ? ['Rain', 'rain'] :
    c >= 71 && c <= 77 ? ['Snow', 'snow'] :
    c >= 80 && c <= 82 ? ['Showers', 'rain'] :
    c === 85 || c === 86 ? ['Snow showers', 'snow'] :
    c >= 95 ? ['Thunderstorm', 'storm'] : ['', 'cloud'];
  return { label, icon, temp: `${w.temp < 0 ? '\u2212' + Math.abs(w.temp) : w.temp}°` };   // a real minus sign
}

export const placeLine = (loc) => !loc ? '' : [loc.place, loc.area].filter(Boolean).join(', ') || loc.country || `${loc.lat.toFixed(3)}, ${loc.lon.toFixed(3)}`;
