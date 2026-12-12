// Photos: each one is resized to 2048 px on its long side (JPEG) and given a small thumbnail for lists and
// the calendar, both kept as bytes in the media store (the thumbnail under '<id>.t'). The date it was taken
// and where come from its EXIF when the photo carries them (iOS keeps them unless "Location" is turned off
// in the photo picker's options).
import * as db from './db.js';

const MAX = 2048, THUMB = 400;   // thumbnail: 400 px on its short side, so square crops stay sharp

async function decode(file) {
  try { const img = await createImageBitmap(file, { imageOrientation: 'from-image' }); return { img, done: () => img.close?.() }; }
  catch {
    const url = URL.createObjectURL(file);
    const img = new Image(); img.src = url;
    await img.decode();
    return { img, done: () => URL.revokeObjectURL(url) };
  }
}
function draw(img, w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, w, h);
  return c;
}
const jpeg = (canvas, q) => new Promise((res, rej) => canvas.toBlob((b) => b ? b.arrayBuffer().then(res, rej) : rej(new Error('This photo couldn\'t be saved.')), 'image/jpeg', q));

// File → { photo (the entry's light record), data, thumb }
export async function process(file) {
  const [{ img, done }, exif] = await Promise.all([decode(file), readExif(file).catch(() => ({}))]);
  try {
    const W = img.width, H = img.height;
    if (!W || !H) throw new Error('This photo couldn\'t be read.');
    const s = Math.min(1, MAX / Math.max(W, H)), w = Math.round(W * s), h = Math.round(H * s);
    const big = draw(img, w, h);
    const ts = Math.min(1, THUMB / Math.min(w, h));
    // the thumbnail is drawn from the resized photo (a smaller step looks smoother than 4000 → 400 at once)
    const small = draw(big, Math.max(1, Math.round(w * ts)), Math.max(1, Math.round(h * ts)));
    const [data, thumb] = await Promise.all([jpeg(big, .86), jpeg(small, .8)]);
    big.width = big.height = small.width = small.height = 0;   // let iOS have the canvas memory back now
    return { photo: { id: db.uid(), kind: 'photo', at: Date.now(), w, h, taken: exif.taken || null, gps: exif.gps || null }, data, thumb };
  } finally { done(); }
}
export async function store(entryId, p) {
  await db.putMedia({ id: p.photo.id, entryId, kind: 'photo', mime: 'image/jpeg', data: p.data, created: Date.now() });
  await db.putMedia({ id: p.photo.id + '.t', entryId, kind: 'thumb', mime: 'image/jpeg', data: p.thumb, created: Date.now() });
}
export async function remove(id) { forget(id); await db.deleteMedia(id); await db.deleteMedia(id + '.t'); }

// ---- object URLs for thumbnails, kept for the session (a list redrawn is instant)
const urls = new Map();
export function thumbURL(id) {
  if (!urls.has(id)) urls.set(id, db.getMedia(id + '.t').then(r => r ? URL.createObjectURL(new Blob([r.data], { type: r.mime })) : null).catch(() => null));
  return urls.get(id);
}
export async function fullURL(id) { const r = await db.getMedia(id); return r ? URL.createObjectURL(new Blob([r.data], { type: r.mime })) : null; }
export function forget(id) { urls.get(id)?.then(u => u && URL.revokeObjectURL(u)); urls.delete(id); }
// fill in every <img data-thumb> (or data-full) under root that has no picture yet
export function hydrate(root) {
  for (const img of root.querySelectorAll('img[data-thumb]:not([src])')) {
    thumbURL(img.dataset.thumb).then(u => { if (u) { img.src = u; img.decode?.().then(() => img.classList.add('in'), () => {}); } });
  }
  for (const img of root.querySelectorAll('img[data-full]:not([src])')) {
    img.src = '';   // claimed
    fullURL(img.dataset.full).then(u => {
      if (!u) return;
      img.addEventListener('load', () => { img.classList.add('in'); }, { once: true });
      img.src = u;
      live.add([img, u]);
    });
  }
}
// a full picture's URL lives as long as its <img>: let go of the ones that have left the page
const live = new Set();
export function sweep() { for (const x of live) if (!x[0].isConnected) { URL.revokeObjectURL(x[1]); live.delete(x); } }

// ---- EXIF: DateTimeOriginal (with its time-zone offset when present) and GPS, from a JPEG's APP1 segment
export async function readExif(file) {
  const buf = await file.slice(0, 256 * 1024).arrayBuffer();
  const v = new DataView(buf);
  if (v.byteLength < 4 || v.getUint16(0) !== 0xFFD8) return {};
  let p = 2;
  while (p + 4 < v.byteLength) {
    const marker = v.getUint16(p), len = v.getUint16(p + 2);
    if (marker === 0xFFE1 && v.getUint32(p + 4) === 0x45786966) return parseTiff(v, p + 10);   // 'Exif'
    if ((marker & 0xFF00) !== 0xFF00 || marker === 0xFFDA) break;
    p += 2 + len;
  }
  return {};
}
function parseTiff(v, t) {
  const le = v.getUint16(t) === 0x4949;
  const u16 = (o) => v.getUint16(t + o, le), u32 = (o) => v.getUint32(t + o, le);
  const ascii = (o, n) => { let s = ''; for (let i = 0; i < n - 1; i++) { const c = v.getUint8(t + o + i); if (!c) break; s += String.fromCharCode(c); } return s; };
  function ifd(o) {
    const tags = new Map(), n = u16(o);
    for (let i = 0; i < n; i++) {
      const e = o + 2 + i * 12, tag = u16(e), type = u16(e + 2), count = u32(e + 4);
      const size = ({ 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 })[type] || 1;
      const at = size * count > 4 ? u32(e + 8) : e + 8;
      let val;
      if (type === 2) val = ascii(at, count);
      else if (type === 3) val = u16(at);
      else if (type === 4) val = u32(at);
      else if (type === 5) val = Array.from({ length: count }, (_, k) => u32(at + k * 8) / (u32(at + k * 8 + 4) || 1));
      else val = v.getUint8(t + at);
      tags.set(tag, val);
    }
    return tags;
  }
  const out = {};
  const root = ifd(u32(4));
  if (root.has(0x8769)) {
    const ex = ifd(root.get(0x8769));
    const d = ex.get(0x9003) || root.get(0x0132), off = ex.get(0x9011);
    const m = typeof d === 'string' && d.match(/^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/);
    if (m) {
      const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`;
      const ms = typeof off === 'string' && /^[+-]\d\d:\d\d$/.test(off) ? Date.parse(iso + off) : new Date(iso).getTime();
      if (Number.isFinite(ms) && ms > 0) out.taken = ms;
    }
  }
  if (root.has(0x8825)) {
    const g = ifd(root.get(0x8825));
    const deg = (a) => Array.isArray(a) && a.length === 3 ? a[0] + a[1] / 60 + a[2] / 3600 : null;
    const lat = deg(g.get(2)), lon = deg(g.get(4));
    if (lat != null && lon != null && (lat || lon)) {
      out.gps = { lat: Math.round((g.get(1) === 'S' ? -lat : lat) * 1e5) / 1e5, lon: Math.round((g.get(3) === 'W' ? -lon : lon) * 1e5) / 1e5 };
    }
  }
  return out;
}
