// Voice memos: recording (MediaRecorder; iOS records AAC in audio/mp4), a live level for the waveform,
// decoding a recording for its duration and waveform peaks, 16 kHz mono samples for Whisper, the memo
// waveform drawing, and one shared player. No DOM here beyond the waveform's SVG string.

export const canRecord = () => !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
export const MAX_SECONDS = 20 * 60;   // long enough for a voice diary, short enough to decode on a phone
const MIMES = ['audio/mp4', 'audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];

// ------------------------------------------------------------------ recording
export class Recorder {
  state = 'idle';   // idle → recording ⇄ paused → stopped
  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    const mime = MIMES.find(m => MediaRecorder.isTypeSupported?.(m));
    this.rec = new MediaRecorder(this.stream, mime ? { mimeType: mime, audioBitsPerSecond: 64000 } : undefined);
    this.mime = this.rec.mimeType || mime || 'audio/mp4';
    this.chunks = [];
    this.rec.ondataavailable = (e) => { if (e.data?.size) this.chunks.push(e.data); };
    // no timeslice: Safari's fragmented MP4 chunks have been unreliable; one blob arrives on stop
    this.rec.start();
    this.before = 0; this.since = performance.now(); this.state = 'recording';
    // iOS ends the microphone track when a call comes in or the app is put away: keep what was recorded
    this.stream.getAudioTracks()[0]?.addEventListener('ended', () => this.onInterrupt?.());
    this.awake();
    // the level meter. iOS starts an AudioContext suspended until a tap; resume() is tried again on the
    // next touch (see unlock()), and the recording itself never depends on it
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      const src = this.ctx.createMediaStreamSource(this.stream);
      this.an = this.ctx.createAnalyser(); this.an.fftSize = 1024; this.an.smoothingTimeConstant = 0;
      const mute = this.ctx.createGain(); mute.gain.value = 0;   // WebKit only runs a graph that reaches the speakers
      src.connect(this.an); this.an.connect(mute); mute.connect(this.ctx.destination);
      this.buf = new Float32Array(this.an.fftSize);
      this.unlock();
    } catch { this.an = null; }
  }
  unlock() { if (this.ctx?.state === 'suspended') this.ctx.resume().catch(() => {}); }
  // Keep the screen on while the recorder is open: iOS gives a web app no microphone in the background or
  // with the screen locked, so auto-lock would cut the memo short. iOS drops the lock whenever the app is
  // put away, so it's asked for again on the way back (awake() is called then too).
  async awake() {
    if (this.state === 'stopped' || this.wake || !navigator.wakeLock || document.visibilityState !== 'visible') return;
    try {
      this.wake = await navigator.wakeLock.request('screen');
      this.wake.addEventListener('release', () => { this.wake = null; }, { once: true });
      if (this.state === 'stopped') this.wake.release().catch(() => {});
    } catch { this.wake = null; }
  }
  // the microphone is still there to carry on with (false once iOS has taken it away)
  live() { return this.stream?.getAudioTracks()[0]?.readyState === 'live'; }
  // loudness right now, 0..1 (speech sits around .3–.8)
  level() {
    if (!this.an || this.state !== 'recording') return 0;
    this.an.getFloatTimeDomainData(this.buf);
    let s = 0; for (let i = 0; i < this.buf.length; i++) s += this.buf[i] * this.buf[i];
    return Math.min(1, Math.sqrt(Math.sqrt(s / this.buf.length)) * 1.6);
  }
  elapsed() { return (this.before + (this.state === 'recording' ? performance.now() - this.since : 0)) / 1000; }
  pause() { if (this.state !== 'recording') return; this.rec.pause(); this.before += performance.now() - this.since; this.state = 'paused'; }
  resume() { if (this.state !== 'paused') return; this.rec.resume(); this.since = performance.now(); this.state = 'recording'; this.unlock(); this.awake(); }
  // finish and hand back the recording
  stop() {
    return new Promise((resolve) => {
      const seconds = this.elapsed();
      const finish = () => { this.release(); resolve({ blob: new Blob(this.chunks, { type: this.mime }), mime: this.mime.split(';')[0], seconds }); };
      if (!this.rec || this.rec.state === 'inactive') return finish();
      this.rec.addEventListener('stop', finish, { once: true });
      this.state = 'stopped';
      this.rec.stop();
    });
  }
  cancel() { try { if (this.rec?.state !== 'inactive') this.rec.stop(); } catch {} this.release(); }
  release() {
    this.state = 'stopped';
    this.wake?.release().catch(() => {}); this.wake = null;
    this.stream?.getTracks().forEach(t => t.stop());   // the orange microphone dot goes away
    this.ctx?.close().catch(() => {});
    this.ctx = this.an = null;
  }
}

// ------------------------------------------------------------------ decoding
// Decode at 16 kHz where the browser allows it (the decoder resamples, and a 20-minute memo stays small);
// otherwise at 44.1 kHz and resample here.
async function decode(arrayBuffer) {
  let ctx;
  try { ctx = new OfflineAudioContext(1, 1, 16000); } catch { ctx = new OfflineAudioContext(1, 1, 44100); }
  const copy = arrayBuffer.slice(0);   // decodeAudioData takes the buffer away
  return new Promise((resolve, reject) => {
    const p = ctx.decodeAudioData(copy, resolve, (e) => reject(e || new Error('This recording could not be read.')));
    p?.then?.(resolve, reject);
  });
}
function mono(buf) {
  if (buf.numberOfChannels === 1) return buf.getChannelData(0);
  const out = new Float32Array(buf.length);
  for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) out[i] += d[i] / buf.numberOfChannels; }
  return out;
}
// box-filter resample (an average over each output sample's span keeps speech clean enough for Whisper)
function resample(x, from, to) {
  if (from === to) return x;
  const r = from / to, n = Math.floor(x.length / r), out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * r), b = Math.max(a + 1, Math.floor((i + 1) * r));
    let s = 0; for (let k = a; k < b; k++) s += x[k];
    out[i] = s / (b - a);
  }
  return out;
}
export const PEAKS = 96;
// duration and a waveform (loudness per slice, scaled so the loudest slice fills the height)
export async function analyse(arrayBuffer) {
  const buf = await decode(arrayBuffer);
  const x = mono(buf), step = x.length / PEAKS, peaks = [];
  for (let i = 0; i < PEAKS; i++) {
    const a = Math.floor(i * step), b = Math.max(a + 1, Math.floor((i + 1) * step));
    let s = 0; for (let k = a; k < b && k < x.length; k++) s += x[k] * x[k];
    peaks.push(Math.sqrt(s / (b - a)));
  }
  const top = Math.max(...peaks, 1e-4);
  return { duration: buf.duration, peaks: peaks.map(p => Math.round(Math.min(1, (p / top) ** .75) * 100) / 100) };
}
export async function pcm16k(arrayBuffer) { const buf = await decode(arrayBuffer); return resample(mono(buf), buf.sampleRate, 16000); }

// ------------------------------------------------------------------ drawing
export const clock = (s) => { s = Math.max(0, Math.round(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
// the memo's waveform as banded teal lines, drawn at the width it has on screen (one bar every 5 px); the
// player draws it twice, quiet underneath and full over the part that has played
export function waveSVG(peaks, width) {
  const src = peaks?.length ? peaks : new Array(PEAKS).fill(.06);
  const W = Math.max(60, Math.round(width || 240)), bars = Math.floor(W / 5), H = 40;
  let d = '';
  for (let i = 0; i < bars; i++) {
    const a = Math.floor(i * src.length / bars), b = Math.max(a + 1, Math.floor((i + 1) * src.length / bars));
    let p = 0; for (let k = a; k < b; k++) p = Math.max(p, src[k] || 0);
    const hgt = Math.max(2, p * (H - 6)), x = i * 5 + 2.5 + (W - bars * 5) / 2;
    d += `M${x.toFixed(1)} ${(H / 2 - hgt / 2).toFixed(1)}V${(H / 2 + hgt / 2).toFixed(1)}`;
  }
  return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true"><path d="${d}"/></svg>`;
}

// ------------------------------------------------------------------ the recorder's live waveform
// A ribbon of rounded bars that glides left at an even speed, the newest bar growing at the leading edge.
// The level is smoothed like a meter's needle (quick to rise, slow to fall), and each bar keeps the
// loudest moment of its slice, so syllables read as peaks rather than flicker. Ahead of the first bar the
// track is a row of faint dots for the voice to fill; older bars fade out to the left (a mask in CSS).
// frame(now, level, live) draws one frame and hands back the smoothed level, for the button's halo.
export function liveWave(cv) {
  const PITCH = 5, BAR = 2.5, SLICE = 80;   // px from bar to bar, bar width, ms of sound per bar (~62 px/s)
  const bars = [];
  let cur = 0, sum = 0, cnt = 0, sliceT = 0, env = 0, last = 0, n = 0, color = '', W = 0, H = 0;
  const g = cv.getContext('2d');
  // loud speech reaches about four fifths of the height, so the bars keep their shape and never flatten
  const height = (v) => BAR + (H - BAR - 2) * Math.min(1, v * .86) ** 1.35;
  function frame(now, level, live) {
    const dt = last ? Math.min(64, now - last) : 16; last = now;
    const target = live ? level : 0;
    env += (target - env) * (1 - Math.exp(-dt / (target > env ? 20 : 70)));
    if (live) {
      // a bar is mostly its slice's loudest moment, tempered by its average, so the gaps between words show
      cur = Math.max(cur, env); sum += env; cnt++;
      sliceT += dt;
      while (sliceT >= SLICE) { sliceT -= SLICE; bars.push(cur * .6 + (sum / cnt) * .4); cur = env; sum = env; cnt = 1; }
      if (bars.length > 400) bars.splice(0, bars.length - 200);
    }
    draw();
    return env;
  }
  function draw() {
    const dpr = Math.min(devicePixelRatio || 1, 3), w = cv.clientWidth, h = cv.clientHeight;
    if (!w || !h) return;
    if (w !== W || h !== H || !color) { W = w; H = h; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); color = ''; }
    if (!color || ++n % 30 === 0) color = getComputedStyle(cv).color;   // follows a switch to dark mode
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    g.strokeStyle = g.fillStyle = color; g.lineWidth = BAR; g.lineCap = 'round';
    const mid = H / 2, frac = sliceT / SLICE, right = W - BAR;
    const line = (x, v) => { const r = (height(v) - BAR) / 2 + .01; g.moveTo(x, mid - r); g.lineTo(x, mid + r); };
    // the bar being filled slides in from the edge; the finished ones follow it at the same speed
    g.beginPath();
    let x = right - frac * PITCH;
    line(x, cnt ? cur * .6 + (sum / cnt) * .4 : cur);
    for (let i = bars.length - 1; i >= 0 && x > -PITCH; i--) { x -= PITCH; line(x, bars[i]); }
    g.globalAlpha = 1; g.stroke();
    // the empty track ahead, as faint dots
    if (x > 0) {
      g.beginPath();
      for (x -= PITCH; x > -PITCH; x -= PITCH) { g.moveTo(x + BAR / 2, mid); g.arc(x, mid, BAR / 2, 0, Math.PI * 2); }
      g.globalAlpha = .28; g.fill(); g.globalAlpha = 1;
    }
  }
  return { frame };
}

// ------------------------------------------------------------------ one player for the whole app
// The audio element is made before the tap (prepare), because iOS only lets play() start inside the tap.
export const player = {
  id: null, audio: null, url: null, tick: null, raf: 0,
  prepare(id, data, mime) {
    if (this.pool.has(id)) return;
    const url = URL.createObjectURL(new Blob([data], { type: mime }));
    const a = new Audio(); a.preload = 'auto'; a.src = url;
    // played to the end: back to the start, ready to play again
    a.addEventListener('ended', () => { try { a.currentTime = 0; } catch {} if (this.id === id) this.tick?.(); });
    this.pool.set(id, { a, url });
  },
  pool: new Map(),
  has(id) { return this.pool.has(id); },
  toggle(id, onTick) {
    const p = this.pool.get(id); if (!p) return;
    if (this.id !== id) { this.pause(); this.id = id; this.audio = p.a; }
    this.tick = onTick;
    if (this.audio.paused) {
      const pl = this.audio.play();
      pl?.catch?.(() => { this.tick?.(); });
      this.loop();
    } else this.pause();
  },
  pause() { if (this.audio && !this.audio.paused) this.audio.pause(); cancelAnimationFrame(this.raf); this.tick?.(); },
  loop() {
    cancelAnimationFrame(this.raf);
    const step = () => { this.tick?.(); if (this.audio && !this.audio.paused && !this.audio.ended) this.raf = requestAnimationFrame(step); else this.tick?.(); };
    this.raf = requestAnimationFrame(step);
  },
  seek(id, t, onTick) {
    const p = this.pool.get(id); if (!p) return;
    if (this.id !== id) { this.pause(); this.id = id; this.audio = p.a; }
    this.tick = onTick;
    try { p.a.currentTime = Math.max(0, t); } catch {}
    this.tick?.();
  },
  time(id) { return this.id === id && this.audio ? this.audio.currentTime : 0; },
  playing(id) { return this.id === id && this.audio && !this.audio.paused && !this.audio.ended; },
  forget(id) { const p = this.pool.get(id); if (!p) return; if (this.id === id) { this.pause(); this.id = this.audio = null; } p.a.removeAttribute('src'); p.a.load?.(); URL.revokeObjectURL(p.url); this.pool.delete(id); },
  clear() { [...this.pool.keys()].forEach(id => this.forget(id)); this.tick = null; },
};
