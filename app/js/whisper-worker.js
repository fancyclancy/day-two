// Whisper base.en, on this phone. transformers.js (Apache-2.0, pinned) runs the quantised ONNX model on
// the WebAssembly runtime. The library comes from jsDelivr and sw.js keeps a copy (it isn't kept in the
// repo: GitHub's secret scanning mistakes one of its model names for an API key). The model
// (huggingface.co) and runtime (jsDelivr) download once and are kept in the Cache API
// ('transformers-cache'); only those downloads touch the network, never the audio.
import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js';

const MODEL = 'Xenova/whisper-base.en';
env.allowLocalModels = false;
// The plain WebAssembly build (14 MB, 3 MB compressed). transformers.js picks the larger "asyncify" build on Safari 26,
// which only the GPU path needs.
const ort = env.backends.onnx;
if (ort?.wasm && ort.versions?.web) {
  const base = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ort.versions.web}/dist/`;
  ort.wasm.wasmPaths = { mjs: base + 'ort-wasm-simd-threaded.mjs', wasm: base + 'ort-wasm-simd-threaded.wasm' };
}

let asr = null;
const files = new Map();
function load(id) {
  return asr ||= pipeline('automatic-speech-recognition', MODEL, {
    dtype: 'q8', device: 'wasm',
    progress_callback: (p) => {
      if (p.status !== 'progress' || !p.file) return;
      files.set(p.file, [p.loaded || 0, p.total || 0]);
      let l = 0, t = 0; for (const [a, b] of files.values()) { l += a; t += b; }
      postMessage({ id, type: 'progress', loaded: l, total: t });
    },
  }).catch((e) => { asr = null; throw e; });
}

// Whisper fills silence with stock phrases and tags like [BLANK_AUDIO]: drop the tags
const clean = (s) => String(s || '').replace(/\[[^\]]*\]|\((?:music|silence|blank[^)]*)\)/gi, ' ').replace(/\s+/g, ' ').trim();

self.onmessage = async ({ data: { id, type, audio } }) => {
  try {
    let p;
    try { p = await load(id); }
    catch (e) { postMessage({ id, type: 'err', model: true, message: e?.message || String(e) }); return; }
    if (type === 'load') { postMessage({ id, type: 'ok' }); return; }
    const out = await p(audio, { chunk_length_s: 30, stride_length_s: 5 });
    postMessage({ id, type: 'ok', text: clean((Array.isArray(out) ? out[0] : out)?.text) });
  } catch (e) {
    postMessage({ id, type: 'err', message: e?.message || String(e) });
  }
};
