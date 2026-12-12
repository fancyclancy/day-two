// The transcription queue. Memos wait in meta 'tqueue' (so a queue survives the app being closed) and are
// transcribed one at a time in a Web Worker (whisper-worker.js). Nothing runs until the owner has agreed
// to the one-time model download (meta 'whisper' {on: true}); after that, new memos transcribe by themselves.
import * as db from './db.js';
import { pcm16k } from './voice.js';

export const MODEL_MB = 80;   // q8 encoder 23 MB + decoder 54 MB + tokenizer 2 MB + WebAssembly runtime 3 MB (compressed)
const MODEL_BYTES = 77e6;     // what the progress events count (the model files)

// what the editor shows: the memo being worked on, and whether the model is still downloading
export const status = { current: null, phase: null, progress: 0, error: '' };   // phase: 'model' | 'text' | null
const subs = new Set();
export const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn); };
const emit = () => subs.forEach(fn => { try { fn(status); } catch (e) { console.error(e); } });

let onResult = null;   // (entryId, mediaId, patch) => Promise: app.js writes the transcript into the entry
export function setResultHandler(fn) { onResult = fn; }

export async function isOn() { return !!(await db.getMeta('whisper', null))?.on; }
export async function turnOn() { await db.setMeta('whisper', { on: true, since: Date.now() }); status.error = ''; pump(); }

export async function enqueue(entryId, mediaId) {
  const q = await db.getMeta('tqueue', []);
  if (!q.some(x => x.mediaId === mediaId)) q.push({ entryId, mediaId });
  await db.setMeta('tqueue', q);
  pump();
}
export async function dequeue(mediaId) { await db.setMeta('tqueue', (await db.getMeta('tqueue', [])).filter(x => x.mediaId !== mediaId)); }

// ------------------------------------------------------------------ the worker
let worker = null, seq = 0, idle = 0;
const calls = new Map();
function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./whisper-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => {
    const c = calls.get(data.id); if (!c) return;
    if (data.type === 'progress') { c.onProgress?.(data); return; }
    calls.delete(data.id);
    if (data.type === 'ok') c.resolve(data); else c.reject(Object.assign(new Error(data.message), { model: !!data.model }));
  };
  // a worker that dies (iOS reclaims memory, or the module can't load) fails what was waiting on it
  worker.onerror = (e) => { e.preventDefault?.(); const err = Object.assign(new Error(e.message || 'The speech model stopped.'), { model: true }); stopWorker(err); };
  return worker;
}
function stopWorker(err) {
  worker?.terminate(); worker = null;
  for (const c of calls.values()) c.reject(err || new Error('stopped'));
  calls.clear();
}
function call(msg, transfer = [], onProgress) {
  clearTimeout(idle);
  return new Promise((resolve, reject) => {
    const id = ++seq;
    calls.set(id, { resolve, reject, onProgress });
    getWorker().postMessage({ id, ...msg }, transfer);
  });
}
// the model takes a few hundred MB while loaded: let it go after a quiet minute
const rest = () => { clearTimeout(idle); idle = setTimeout(() => { if (!calls.size) stopWorker(); }, 60e3); };

// ------------------------------------------------------------------ the queue
let pumping = false;
export async function pump() {
  if (pumping || !(await isOn())) return;
  pumping = true;
  try {
    for (;;) {
      const q = await db.getMeta('tqueue', []);
      if (!q.length) break;
      const item = q[0];
      const m = await db.getMedia(item.mediaId);
      let patch = null;
      if (m) {
        status.current = item.mediaId; status.error = ''; status.phase = 'model'; status.progress = 0; emit();
        try {
          await call({ type: 'load' }, [], (p) => { status.progress = Math.min(.99, p.loaded / Math.max(p.total, MODEL_BYTES)); emit(); });
          status.phase = 'text'; emit();
          const pcm = await pcm16k(m.data);
          const r = await call({ type: 'transcribe', audio: pcm }, [pcm.buffer]);
          patch = { transcript: r.text, tstate: 'done' };
        } catch (e) {
          console.warn('transcription', e);
          if (e.model) {
            // the model couldn't load (offline during the first download, usually): keep the queue for later
            status.current = null; status.phase = null;
            status.error = navigator.onLine === false ? 'offline' : 'model';
            emit();
            return;
          }
          patch = { tstate: 'error' };
        }
      }
      await dequeue(item.mediaId);
      if (patch) await onResult?.(item.entryId, item.mediaId, patch);
      status.current = null; status.phase = null; emit();
    }
  } finally {
    pumping = false;
    if (status.current) { status.current = null; status.phase = null; emit(); }
    rest();
  }
}
// try again when the connection comes back or the app returns to the front (iOS may have stopped the worker)
addEventListener('online', () => pump());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pump(); });
