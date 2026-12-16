// Backups. Export makes one .zip:
//   entries.json         journals, entries and settings (everything needed to restore)
//   media/<id>.<ext>     voice memos and photos, as recorded; media/<id>.t.jpg are photo thumbnails
//   markdown/YYYY/…md    one readable Markdown file per entry, linking its photos and memos
// Import reads that .zip back. It adds what's missing and keeps whichever copy of an entry was edited
// last, so restoring an older backup over newer writing never loses the newer writing.
import * as db from './db.js';
import { zip, unzip } from './zip.js';
import { placeLine, describe } from './geo.js';
import { attribution } from './prompts.js';

const EXT = { 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'image/jpeg': 'jpg', 'image/png': 'png' };
const MIME = Object.fromEntries(Object.entries(EXT).map(([m, x]) => [x, m]));
MIME.m4a = 'audio/mp4';
const extOf = (mime) => EXT[(mime || '').split(';')[0]] || 'bin';
const pad = (n) => String(n).padStart(2, '0');
// a local time with its offset, the way people (and Day One's own exports) write it
function isoLocal(ms) {
  const d = new Date(ms), o = -d.getTimezoneOffset();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${o >= 0 ? '+' : '-'}${pad(Math.floor(Math.abs(o) / 60))}:${pad(Math.abs(o) % 60)}`;
}
const clock = (s) => { s = Math.round(s || 0); return `${Math.floor(s / 60)}:${pad(s % 60)}`; };
const yamlStr = (s) => /^[\w .,'()&-]*$/.test(s) && !/^\s|\s$/.test(s) ? s : JSON.stringify(s);

export function titleOf(e) {
  return e.title.trim() || (e.prompt && !e.prompt.by ? e.prompt.text.slice(0, 80) : '') || e.text.trim().split('\n')[0].trim().slice(0, 80) ||
    (e.media.some(m => m.kind === 'audio') ? 'Voice memo' : e.media.some(m => m.kind === 'photo') ? 'Photo' : 'Untitled');
}
function markdown(e, j, files) {
  const fm = [`date: ${isoLocal(e.at)}`, `journal: ${yamlStr(j?.name || '')}`];
  if (e.loc) {
    fm.push(`place: ${yamlStr([placeLine(e.loc), e.loc.country].filter((x, i, a) => x && a.indexOf(x) === i).join(', '))}`);
    fm.push(`coordinates: [${e.loc.lat}, ${e.loc.lon}]`);
  }
  const w = describe(e.weather);
  if (w) fm.push(`weather: ${yamlStr(`${w.temp.replace('−', '-')} ${w.label}`.trim())}`);
  if (e.tags?.length) fm.push(`tags: [${e.tags.map(yamlStr).join(', ')}]`);
  if (e.prompt) fm.push(`prompt: ${yamlStr(e.prompt.id)}`);
  let md = `---\n${fm.join('\n')}\n---\n\n`;
  if (e.title.trim()) md += `# ${e.title.trim()}\n\n`;
  // the prompt it was written from, as a quote (a Wisdom quote with its source under it)
  if (e.prompt) md += e.prompt.text.trim().split('\n').map(l => '> ' + l).join('\n') + (e.prompt.by ? `\n>\n> — ${attribution(e.prompt)}` : '') + '\n\n';
  for (const m of e.media) if (m.kind === 'photo' && files.has(m.id)) md += `![Photo](../../${files.get(m.id)})\n\n`;
  if (e.text.trim()) md += e.text.trim() + '\n\n';
  for (const m of e.media) {
    if (m.kind !== 'audio') continue;
    md += `**Voice memo, ${clock(m.duration)}**${files.has(m.id) ? ` ([listen](../../${files.get(m.id)}))` : ''}\n\n`;
    if (m.transcript) md += m.transcript.trim().split('\n').map(l => '> ' + l).join('\n') + '\n\n';
  }
  return md.trimEnd() + '\n';
}
const safeName = (s) => s.replace(/[\\/:*?"<>|#^[\]\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Untitled';

// → { blob, name, entries, memos, photos }
export async function exportAll(onProgress = () => {}) {
  const [journals, entries, settings] = await Promise.all([db.journals(), db.allEntries(), db.getMeta('settings', {})]);
  const byId = new Map(journals.map(j => [j.id, j]));
  const files = [], paths = new Map(), now = Date.now();
  // media one record at a time, so the phone never holds two copies of everything
  const keys = await db.mediaKeys();
  for (let i = 0; i < keys.length; i++) {
    const r = await db.getMedia(keys[i]);
    if (!r) continue;
    const path = r.kind === 'thumb' ? `media/${r.id}.jpg` : `media/${r.id}.${extOf(r.mime)}`;
    if (r.kind !== 'thumb') paths.set(r.id, path);
    files.push({ name: path, data: r.data, date: r.created });
    onProgress(.8 * (i + 1) / Math.max(1, keys.length));
  }
  const used = new Set();
  for (const e of entries) {
    const d = new Date(e.at);
    let name = `markdown/${d.getFullYear()}/${e.day} ${pad(d.getHours())}${pad(d.getMinutes())} ${safeName(titleOf(e))}`;
    while (used.has(name)) name += ' (2)';
    used.add(name);
    files.push({ name: name + '.md', data: markdown(e, byId.get(e.journalId), paths), date: e.updated });
  }
  const doc = { app: 'Day Two', format: 1, exported: isoLocal(now), journals, entries, settings,
    media: [...paths.keys()].length };
  files.unshift({ name: 'entries.json', data: JSON.stringify(doc, null, 1), date: now });
  const blob = zip(files, (p) => onProgress(.8 + .2 * p));
  await db.setMeta('lastBackup', now);
  const t = new Date(now);
  const count = (k) => entries.reduce((n, e) => n + e.media.filter(m => m.kind === k).length, 0);
  return { blob, name: `Day Two backup ${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}.zip`, entries: entries.length, memos: count('audio'), photos: count('photo') };
}

// File → what's in it (nothing is written yet)
export async function readBackup(file) {
  const all = await unzip(await file.arrayBuffer());
  const json = all.get('entries.json');
  if (!json) throw new Error('This .zip isn\'t a Day Two backup (it has no entries.json).');
  let doc;
  try { doc = JSON.parse(new TextDecoder().decode(json)); } catch { throw new Error('The backup\'s entries.json couldn\'t be read.'); }
  if (doc.app !== 'Day Two' || !Array.isArray(doc.entries) || !Array.isArray(doc.journals)) throw new Error('This .zip isn\'t a Day Two backup.');
  const media = new Map();
  for (const [name, bytes] of all) {
    const m = name.match(/^media\/([\w-]+?)(\.t)?\.(\w+)$/);
    if (m) media.set(m[1] + (m[2] || ''), { bytes, ext: m[3] });
  }
  const existing = new Map((await db.allEntries()).map(e => [e.id, e]));
  const fresh = doc.entries.filter(e => !existing.has(e.id)).length;
  const newer = doc.entries.filter(e => existing.has(e.id) && (e.updated || 0) > (existing.get(e.id).updated || 0)).length;
  return { doc, media, fresh, newer, total: doc.entries.length, exported: doc.exported };
}

export async function restore({ doc, media }) {
  const have = new Map((await db.journals()).map(j => [j.id, j]));
  for (const j of doc.journals) if (!have.has(j.id)) await db.saveJournal({ ...j, order: have.size + (j.order || 0) });
  const existing = new Map((await db.allEntries()).map(e => [e.id, e]));
  const entryOf = new Map();
  let added = 0, updated = 0;
  for (const e of doc.entries) {
    if (!e?.id || !Number.isFinite(e.at)) continue;
    const old = existing.get(e.id);
    if (old && (old.updated || 0) >= (e.updated || 0)) continue;
    const clean = { title: '', text: '', tags: [], media: [], loc: null, weather: null, ...e };
    // a memo waiting to be transcribed when the backup was made waits again here
    for (const m of clean.media) if (m.kind === 'audio' && m.tstate === 'queued') delete m.tstate;
    await db.saveEntry(clean, { touch: false });
    old ? updated++ : added++;
    for (const m of clean.media) entryOf.set(m.id, e.id);
  }
  for (const [id, { bytes, ext }] of media) {
    const base = id.replace(/\.t$/, ''), entryId = entryOf.get(base);
    if (!entryId) continue;   // belongs to an entry that was kept as it was
    const thumb = id.endsWith('.t');
    await db.putMedia({ id, entryId, kind: thumb ? 'thumb' : (MIME[ext] || '').startsWith('image') ? 'photo' : 'audio',
      mime: MIME[ext] || 'application/octet-stream', data: bytes.slice().buffer, created: Date.now() });
  }
  return { added, updated };
}
