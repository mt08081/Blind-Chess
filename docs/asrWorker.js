import { env, pipeline } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js';

const MODEL_ID = 'atamano/whisper-chess-tiny';

env.allowLocalModels = false;
env.allowRemoteModels = true;
if (env.backends && env.backends.onnx && env.backends.onnx.wasm) {
  // Single-threaded WASM avoids SharedArrayBuffer / COOP-COEP requirements on static hosts
  env.backends.onnx.wasm.numThreads = 1;
}

let pipelinePromise = null;
const fileProgress = new Map();

async function detectBrowserCacheSupport() {
  try {
    if (typeof caches !== 'undefined' && typeof caches.open === 'function') {
      await caches.open('transformers-cache');
      return true;
    }
  } catch {
    // Cache Storage may be blocked inside cross-origin iframes
  }
  return false;
}

function reportOverallProgress(info) {
  if (!info || !info.file) return;
  if (info.status === 'progress' && typeof info.progress === 'number') {
    fileProgress.set(info.file, info.progress);
  } else if (info.status === 'done') {
    fileProgress.set(info.file, 100);
  }

  let total = 0;
  for (const pct of fileProgress.values()) {
    total += pct;
  }
  const avg = fileProgress.size > 0 ? Math.round(total / fileProgress.size) : 0;
  self.postMessage({
    type: 'progress',
    progress: avg,
    file: info.file,
    status: info.status || 'progress',
  });
}

async function getTranscriber() {
  if (!pipelinePromise) {
    pipelinePromise = (async () => {
      env.useBrowserCache = await detectBrowserCacheSupport();
      return pipeline('automatic-speech-recognition', MODEL_ID, {
        dtype: {
          encoder_model: 'int8',
          decoder_model_merged: 'int8',
        },
        progress_callback: reportOverallProgress,
      });
    })();
  }
  return pipelinePromise;
}

self.addEventListener('message', async (event) => {
  const msg = event.data;
  if (!msg || !msg.type) return;

  if (msg.type === 'ping') {
    self.postMessage({ type: 'pong' });
    return;
  }

  if (msg.type === 'warmup') {
    self.postMessage({ type: 'status', message: 'Downloading model…' });
    try {
      await getTranscriber();
      self.postMessage({ type: 'ready' });
    } catch (err) {
      pipelinePromise = null;
      self.postMessage({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to load speech model.',
      });
    }
    return;
  }

  if (msg.type === 'transcribe') {
    const start = performance.now();
    try {
      const transcriber = await getTranscriber();
      const output = await transcriber(msg.samples, {
        language: msg.language || 'en',
        task: 'transcribe',
      });
      const text = Array.isArray(output)
        ? output.map((item) => item.text).join(' ').trim()
        : (output && output.text ? output.text : '').trim();

      self.postMessage({
        type: 'result',
        id: msg.id,
        text,
        durationMs: Math.round(performance.now() - start),
      });
    } catch (err) {
      self.postMessage({
        type: 'error',
        id: msg.id,
        message: err instanceof Error ? err.message : 'Speech transcription failed.',
      });
    }
  }
});
