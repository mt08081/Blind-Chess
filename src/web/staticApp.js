import { PushToTalkRecorder } from '../../public/audioRecorder.js';
import { renderBoardSvg } from '../../public/boardSvg.js';
import { BrowserGameEngine } from './browserGameEngine.ts';

const CIRCUMFERENCE = 2 * Math.PI * 82;
const TRANSFORMERS_CDN =
  'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js';
const MODEL_ID = 'atamano/whisper-chess-tiny';

const INLINE_WORKER_CODE = `
import { env, pipeline } from '${TRANSFORMERS_CDN}';
const MODEL_ID = '${MODEL_ID}';
env.allowLocalModels = false;
env.allowRemoteModels = true;
if (env.backends && env.backends.onnx && env.backends.onnx.wasm) {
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
  } catch {}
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
  for (const pct of fileProgress.values()) total += pct;
  const avg = fileProgress.size > 0 ? Math.round(total / fileProgress.size) : 0;
  self.postMessage({ type: 'progress', progress: avg, file: info.file, status: info.status || 'progress' });
}
async function getTranscriber() {
  if (!pipelinePromise) {
    pipelinePromise = (async () => {
      env.useBrowserCache = await detectBrowserCacheSupport();
      return pipeline('automatic-speech-recognition', MODEL_ID, {
        dtype: { encoder_model: 'int8', decoder_model_merged: 'int8' },
        progress_callback: reportOverallProgress,
      });
    })();
  }
  return pipelinePromise;
}
self.addEventListener('message', async (event) => {
  const msg = event.data;
  if (!msg || !msg.type) return;
  if (msg.type === 'ping') { self.postMessage({ type: 'pong' }); return; }
  if (msg.type === 'warmup') {
    self.postMessage({ type: 'status', message: 'Downloading model…' });
    try {
      await getTranscriber();
      self.postMessage({ type: 'ready' });
    } catch (err) {
      pipelinePromise = null;
      self.postMessage({ type: 'error', message: err instanceof Error ? err.message : 'Failed to load speech model.' });
    }
    return;
  }
  if (msg.type === 'transcribe') {
    const start = performance.now();
    try {
      const transcriber = await getTranscriber();
      const output = await transcriber(msg.samples, { language: msg.language || 'en', task: 'transcribe' });
      const text = Array.isArray(output)
        ? output.map((item) => item.text).join(' ').trim()
        : (output && output.text ? output.text : '').trim();
      self.postMessage({ type: 'result', id: msg.id, text, durationMs: Math.round(performance.now() - start) });
    } catch (err) {
      self.postMessage({ type: 'error', id: msg.id, message: err instanceof Error ? err.message : 'Speech transcription failed.' });
    }
  }
});
`;

function getSafeStorage() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return undefined;
    const probeKey = '__blind_chess_probe__';
    window.localStorage.setItem(probeKey, '1');
    window.localStorage.removeItem(probeKey);
    return window.localStorage;
  } catch {
    return undefined;
  }
}

const els = {
  boardContainer: document.getElementById('board-container'),
  blindfoldVeil: document.getElementById('blindfold-veil'),
  veilLastMove: document.getElementById('veil-last-move'),
  veilSubtext: document.getElementById('veil-subtext'),
  peekBtn: document.getElementById('peek-btn'),
  flipBtn: document.getElementById('flip-btn'),
  undoBtn: document.getElementById('undo-btn'),
  repeatBtn: document.getElementById('repeat-btn'),
  newGameBtn: document.getElementById('new-game-btn'),
  newGameConfirm: document.getElementById('new-game-confirm'),
  confirmNewGameBtn: document.getElementById('confirm-new-game-btn'),
  cancelNewGameBtn: document.getElementById('cancel-new-game-btn'),
  viewButtons: Array.from(document.querySelectorAll('[data-view-mode]')),
  triggerButtons: Array.from(document.querySelectorAll('[data-trigger-mode]')),
  micArmBtn: document.getElementById('mic-arm-btn'),
  statusText: document.getElementById('status-text'),
  turnDot: document.getElementById('turn-dot'),
  modelBadge: document.getElementById('model-badge'),
  pttShell: document.querySelector('.ptt-shell'),
  pttButton: document.getElementById('ptt-button'),
  pttLabel: document.getElementById('ptt-label'),
  pttHint: document.getElementById('ptt-hint'),
  pttRingLevel: document.getElementById('ptt-ring-level'),
  feedbackPanel: document.getElementById('feedback-panel'),
  feedbackTitle: document.getElementById('feedback-title'),
  feedbackDetail: document.getElementById('feedback-detail'),
  playClipBtn: document.getElementById('play-clip-btn'),
  candidateTray: document.getElementById('candidate-tray'),
  textMoveForm: document.getElementById('text-move-form'),
  moveInput: document.getElementById('move-input'),
  movesTbody: document.getElementById('moves-tbody'),
  movesScroll: document.getElementById('moves-scroll'),
  moveCount: document.getElementById('move-count'),
  opponentSelect: document.getElementById('opponent-select'),
  colorSelect: document.getElementById('color-select'),
  ttsToggle: document.getElementById('tts-toggle'),
  sfxToggle: document.getElementById('sfx-toggle'),
};

const engine = new BrowserGameEngine({
  storage: getSafeStorage(),
});

const appState = {
  game: engine.getState(false),
  modelReady: false,
  modelProgress: 0,
  modelError: null,
  viewMode: 'full',
  triggerMode: 'hold',
  flipped: false,
  peeking: false,
  busy: false,
  ttsEnabled: true,
  sfxEnabled: true,
  lastAnnouncement: 'White to move.',
  spaceHeld: false,
  lastClipUrl: null,
  lastClipInfo: null,
};

let sfxCtx = null;
let clipAudioEl = null;

class AsrClient {
  constructor({ onProgress, onReady, onError }) {
    this.onProgress = onProgress;
    this.onReady = onReady;
    this.onError = onError;
    this.worker = null;
    this.blobUrl = null;
    this.mainThreadPipeline = null;
    this.initPromise = null;
    this.reqSeq = 0;
    this.pending = new Map();
  }

  probeWorker(workerFactory, timeoutMs = 2500) {
    return new Promise((resolve, reject) => {
      let worker;
      try {
        worker = workerFactory();
      } catch (err) {
        reject(err);
        return;
      }

      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          worker.terminate?.();
        } catch {}
        reject(new Error('Worker ping timeout'));
      }, timeoutMs);

      const onInitialMessage = (event) => {
        if (event.data && event.data.type === 'pong') {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          worker.removeEventListener('message', onInitialMessage);
          worker.removeEventListener('error', onInitialError);
          resolve(worker);
        }
      };

      const onInitialError = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          worker.terminate?.();
        } catch {}
        reject(new Error('Worker failed to load'));
      };

      worker.addEventListener('message', onInitialMessage);
      worker.addEventListener('error', onInitialError);
      worker.postMessage({ type: 'ping' });
    });
  }

  attachWorkerListeners(worker) {
    worker.addEventListener('message', (event) => {
      const msg = event.data;
      if (!msg || !msg.type) return;

      if (msg.type === 'progress') {
        this.onProgress(msg.progress || 0);
        return;
      }
      if (msg.type === 'ready') {
        this.onReady();
        return;
      }
      if (msg.type === 'result') {
        const entry = this.pending.get(msg.id);
        if (entry) {
          this.pending.delete(msg.id);
          entry.resolve({
            text: msg.text || '',
            engine: 'whisper-chess-tiny-browser',
            durationMs: msg.durationMs || 0,
          });
        }
        return;
      }
      if (msg.type === 'error') {
        if (msg.id && this.pending.has(msg.id)) {
          const entry = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          entry.reject(new Error(msg.message || 'Speech recognition failed.'));
        } else {
          this.onError(msg.message || 'Failed to load speech model.');
        }
      }
    });

    worker.addEventListener('error', () => {
      this.onError('Speech worker encountered an error. You can still type moves below.');
    });
  }

  async initMainThreadFallback() {
    const mod = await import(TRANSFORMERS_CDN);
    const { env, pipeline } = mod;
    env.allowLocalModels = false;
    env.allowRemoteModels = true;
    if (env.backends && env.backends.onnx && env.backends.onnx.wasm) {
      env.backends.onnx.wasm.numThreads = 1;
    }
    try {
      if (typeof caches !== 'undefined' && typeof caches.open === 'function') {
        await caches.open('transformers-cache');
        env.useBrowserCache = true;
      } else {
        env.useBrowserCache = false;
      }
    } catch {
      env.useBrowserCache = false;
    }

    const fileProgress = new Map();
    const transcriber = await pipeline('automatic-speech-recognition', MODEL_ID, {
      dtype: { encoder_model: 'int8', decoder_model_merged: 'int8' },
      progress_callback: (info) => {
        if (!info || !info.file) return;
        if (info.status === 'progress' && typeof info.progress === 'number') {
          fileProgress.set(info.file, info.progress);
        } else if (info.status === 'done') {
          fileProgress.set(info.file, 100);
        }
        let total = 0;
        for (const pct of fileProgress.values()) total += pct;
        const avg = fileProgress.size > 0 ? Math.round(total / fileProgress.size) : 0;
        this.onProgress(avg);
      },
    });
    this.mainThreadPipeline = transcriber;
    this.onReady();
  }

  async ensureStarted() {
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      if (typeof Worker !== 'undefined') {
        // Tier 1: external module worker (when docs/asrWorker.js is deployed alongside index.html)
        try {
          const workerUrl = new URL('./asrWorker.js', import.meta.url);
          const worker = await this.probeWorker(
            () => new Worker(workerUrl, { type: 'module' }),
          );
          this.worker = worker;
          this.attachWorkerListeners(worker);
          worker.postMessage({ type: 'warmup' });
          return;
        } catch {
          // Fall through to Tier 2
        }

        // Tier 2: inline Blob module worker (works when only single-file index.html was uploaded)
        try {
          this.blobUrl = URL.createObjectURL(
            new Blob([INLINE_WORKER_CODE], { type: 'application/javascript' }),
          );
          const blobUrl = this.blobUrl;
          const worker = await this.probeWorker(
            () => new Worker(blobUrl, { type: 'module' }),
          );
          this.worker = worker;
          this.attachWorkerListeners(worker);
          worker.postMessage({ type: 'warmup' });
          return;
        } catch {
          if (this.blobUrl) {
            URL.revokeObjectURL(this.blobUrl);
            this.blobUrl = null;
          }
        }
      }

      // Tier 3: direct main-thread fallback if Workers are restricted
      await this.initMainThreadFallback();
    })();

    try {
      await this.initPromise;
    } catch (err) {
      this.initPromise = null;
      this.onError(err instanceof Error ? err.message : 'Unable to initialize speech model.');
      throw err;
    }
  }

  async transcribe(samples16k) {
    await this.ensureStarted();

    if (this.mainThreadPipeline) {
      const start = performance.now();
      const output = await this.mainThreadPipeline(samples16k, {
        language: 'en',
        task: 'transcribe',
      });
      const text = Array.isArray(output)
        ? output.map((item) => item.text).join(' ').trim()
        : (output && output.text ? output.text : '').trim();
      return {
        text,
        engine: 'whisper-chess-tiny-browser',
        durationMs: Math.round(performance.now() - start),
      };
    }

    if (!this.worker) {
      throw new Error('Speech recognition worker is unavailable.');
    }

    return new Promise((resolve, reject) => {
      const id = ++this.reqSeq;
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({
        type: 'transcribe',
        id,
        samples: samples16k,
        language: 'en',
      });
    });
  }

  dispose() {
    try {
      this.worker?.terminate?.();
    } catch {}
    if (this.blobUrl) {
      URL.revokeObjectURL(this.blobUrl);
      this.blobUrl = null;
    }
  }
}

const asrClient = new AsrClient({
  onProgress: (pct) => {
    appState.modelProgress = Math.max(appState.modelProgress, pct);
    if (!appState.modelReady && !appState.modelError) {
      els.modelBadge.textContent = `Loading model… ${appState.modelProgress}%`;
    }
  },
  onReady: () => {
    appState.modelReady = true;
    appState.modelError = null;
    appState.game = engine.getState(true);
    renderView();
  },
  onError: (message) => {
    appState.modelError = message;
    els.modelBadge.textContent = 'Model load error';
    els.modelBadge.classList.remove('is-ready');
    setFeedback(
      'error',
      'Voice model failed to load',
      `${message} You can still type moves in the box below.`,
    );
  },
});

function playTone(freq, durationMs, type = 'sine', volume = 0.08) {
  if (!appState.sfxEnabled) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!sfxCtx) sfxCtx = new AudioCtx();
    if (sfxCtx.state === 'suspended') {
      void sfxCtx.resume();
    }
    const osc = sfxCtx.createOscillator();
    const gain = sfxCtx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(volume, sfxCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, sfxCtx.currentTime + durationMs / 1000);
    osc.connect(gain);
    gain.connect(sfxCtx.destination);
    osc.start();
    osc.stop(sfxCtx.currentTime + durationMs / 1000);
  } catch {
    // Ignore audio context restrictions
  }
}

function speakText(text) {
  if (!text) return;
  appState.lastAnnouncement = text;
  if (!appState.ttsEnabled || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 1.02;
    window.speechSynthesis.speak(utter);
  } catch {
    // Ignore TTS failures
  }
}

function updateRingLevel(level) {
  const clamped = Math.max(0, Math.min(1, level));
  const offset = CIRCUMFERENCE * (1 - clamped);
  els.pttRingLevel.style.strokeDashoffset = String(offset);
}

function updateMicArmUi({ warm }) {
  els.micArmBtn.classList.toggle('is-active', warm);
  els.micArmBtn.setAttribute('aria-pressed', String(warm));
  els.micArmBtn.textContent = warm ? 'Mic Ready (Release)' : 'Arm Mic';
}

const recorder = new PushToTalkRecorder({
  onLevel: updateRingLevel,
  onStateChange: updateMicArmUi,
});

function setLastClip(blob, stats) {
  if (appState.lastClipUrl) {
    URL.revokeObjectURL(appState.lastClipUrl);
    appState.lastClipUrl = null;
  }
  if (blob) {
    appState.lastClipUrl = URL.createObjectURL(blob);
    appState.lastClipInfo = stats;
    els.playClipBtn.hidden = false;
  } else {
    appState.lastClipInfo = null;
    els.playClipBtn.hidden = true;
  }
}

function setFeedback(tone, title, detail, candidates = []) {
  els.feedbackPanel.classList.remove('is-error', 'is-ambiguous', 'is-matched');
  if (tone === 'error') els.feedbackPanel.classList.add('is-error');
  if (tone === 'ambiguous') els.feedbackPanel.classList.add('is-ambiguous');
  if (tone === 'matched') els.feedbackPanel.classList.add('is-matched');

  els.feedbackTitle.textContent = title;
  els.feedbackDetail.textContent = detail;
  els.candidateTray.innerHTML = '';

  if (candidates.length > 0) {
    els.candidateTray.hidden = false;
    for (const candidate of candidates) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'candidate-btn';
      btn.textContent = candidate.san;
      btn.addEventListener('click', () => {
        submitCandidate(candidate.uci);
      });
      els.candidateTray.appendChild(btn);
    }
  } else {
    els.candidateTray.hidden = true;
  }
}

function renderMoveSheet(history) {
  els.moveCount.textContent = `${history.length} ${history.length === 1 ? 'ply' : 'plies'}`;
  if (history.length === 0) {
    els.movesTbody.innerHTML = `
      <tr class="moves-empty-row">
        <td colspan="3">No moves played yet.</td>
      </tr>
    `;
    return;
  }

  const rows = [];
  for (let i = 0; i < history.length; i += 2) {
    const white = history[i];
    const black = history[i + 1];
    rows.push(`
      <tr>
        <td>${white.moveNumber}.</td>
        <td translate="no">${white.san}</td>
        <td translate="no">${black ? black.san : ''}</td>
      </tr>
    `);
  }
  els.movesTbody.innerHTML = rows.join('');
  els.movesScroll.scrollTop = els.movesScroll.scrollHeight;
}

function renderView() {
  const g = appState.game;
  if (!g) return;

  els.statusText.textContent = g.statusText;
  els.turnDot.classList.toggle('is-white', g.turn === 'w');
  els.turnDot.classList.toggle('is-black', g.turn === 'b');

  if (appState.modelReady) {
    els.modelBadge.textContent = 'Model ready (in browser)';
    els.modelBadge.classList.add('is-ready');
  } else if (appState.modelError) {
    els.modelBadge.textContent = 'Model load error';
    els.modelBadge.classList.remove('is-ready');
  } else if (appState.modelProgress > 0) {
    els.modelBadge.textContent = `Loading model… ${appState.modelProgress}%`;
    els.modelBadge.classList.remove('is-ready');
  } else {
    els.modelBadge.textContent = 'Loading model…';
    els.modelBadge.classList.remove('is-ready');
  }

  els.opponentSelect.value = g.mode === 'solo' ? 'solo' : g.difficulty;
  els.colorSelect.value = g.playerColor;
  els.colorSelect.disabled = g.mode === 'solo';
  els.undoBtn.disabled = g.history.length === 0 || appState.busy;

  const showBlindfoldVeil = appState.viewMode === 'blindfold' && !appState.peeking;
  const showPieces = appState.viewMode === 'full' || appState.peeking;

  els.blindfoldVeil.hidden = !showBlindfoldVeil;
  els.peekBtn.hidden = appState.viewMode === 'full';

  if (g.lastMove) {
    const side = g.lastMove.turn === 'w' ? 'White' : 'Black';
    els.veilLastMove.textContent = g.lastMove.san;
    els.veilSubtext.textContent = `${side} played ${g.lastMove.san}. Hold Peek or press P to check the board.`;
  } else {
    els.veilLastMove.textContent = 'Start Position';
    els.veilSubtext.textContent = 'Hold Peek or press P to inspect the board';
  }

  renderBoardSvg(els.boardContainer, {
    fen: g.fen,
    flipped: appState.flipped,
    lastMove: g.lastMove,
    isCheck: g.isCheck,
    showPieces,
  });

  renderMoveSheet(g.history);
}

function updatePttUi() {
  const isRec = recorder.isRecording;
  const isBusy = appState.busy;

  els.pttButton.classList.toggle('is-recording', isRec);
  els.pttButton.classList.toggle('is-busy', isBusy && !isRec);
  els.pttShell.classList.toggle('is-recording', isRec);
  els.pttButton.setAttribute('aria-pressed', String(isRec));
  els.pttButton.disabled = isBusy && !isRec;

  if (isRec) {
    els.pttLabel.textContent = appState.triggerMode === 'tap' ? 'Listening… Tap to Stop' : 'Listening… Release to Send';
  } else if (isBusy) {
    els.pttLabel.textContent = 'Transcribing…';
  } else {
    els.pttLabel.textContent = appState.triggerMode === 'tap' ? 'Tap to Speak' : 'Hold to Speak';
  }

  els.pttHint.textContent =
    appState.triggerMode === 'tap'
      ? 'Press Space or click the microphone once to start, then press again when done.'
      : 'Hold Space or press and hold the microphone, then release after speaking a move.';
}

function formatClipPrefix(clipInfo) {
  if (!clipInfo) return '';
  const sec = (clipInfo.durationMs / 1000).toFixed(2);
  const peakPct = Math.round(clipInfo.peak * 100);
  return `Captured ${sec}s (peak ${peakPct}%) · `;
}

function handleMovePayload(data, clipInfo = null) {
  appState.game = data.state;
  renderView();

  const res = data.resolution;
  const spokenParts = [];
  const clipPrefix = formatClipPrefix(clipInfo);

  if (res.status === 'matched' && res.move) {
    playTone(520, 75, 'triangle', 0.09);
    const asrMs = res.asr ? ` in ${res.asr.durationMs} ms` : '';
    const rawInfo = res.rawTranscript ? `Heard “${res.rawTranscript}” → ` : '';
    let detail = `${clipPrefix}${rawInfo}Played ${res.move.san} (${res.matchType}, ${Math.round(res.confidence * 100)}% confidence${asrMs}).`;

    if (data.spokenSummary) spokenParts.push(data.spokenSummary);

    if (data.aiMove) {
      detail += ` Opponent replied ${data.aiMove.san}.`;
      if (data.aiSpokenSummary) spokenParts.push(data.aiSpokenSummary);
    }

    if (data.state.isGameOver) {
      spokenParts.push(data.state.statusText);
    }

    setFeedback('matched', `Move played: ${res.move.san}`, detail);
    if (spokenParts.length > 0) {
      speakText(spokenParts.join('. '));
    }
    return;
  }

  if (res.status === 'ambiguous') {
    playTone(360, 120, 'sine', 0.08);
    const list = (res.candidates || []).map((c) => c.san).join(', ');
    setFeedback(
      'ambiguous',
      'More than one legal move matches',
      `${clipPrefix}Heard “${res.rawTranscript}”. Choose a move below or speak again: ${list}.`,
      res.candidates || [],
    );
    speakText(`Ambiguous move. Choose between ${list}`);
    return;
  }

  playTone(190, 160, 'sawtooth', 0.06);
  if (res.status === 'silent') {
    const lowMicTip =
      clipInfo && clipInfo.peak < 0.01
        ? `${clipPrefix}Microphone signal was near zero. Check your input device or mic mute switch, or click Play Last Clip.`
        : `${clipPrefix}Hold the button slightly longer and speak clearly, or type your move below.`;
    setFeedback('error', 'No speech detected', lowMicTip);
    return;
  }
  if (res.status === 'illegal') {
    setFeedback(
      'error',
      'Illegal move in this position',
      `${clipPrefix}${res.reason || `“${res.rawTranscript}” is not legal right now. Try another move.`}`,
    );
    speakText('Illegal move');
    return;
  }

  setFeedback(
    'error',
    'Could not recognize a chess move',
    `${clipPrefix}Heard “${res.rawTranscript || 'nothing'}”. Try speaking clearly (e.g. “e four” or “knight f three”), or click Play Last Clip to hear your mic.`,
  );
  speakText('Could not recognize move');
}

async function beginRecording() {
  if (appState.busy || recorder.isRecording || recorder.isStarting) return;

  if ('speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore
    }
  }

  try {
    els.pttLabel.textContent = 'Opening mic…';
    const started = await recorder.start();
    if (started) {
      updatePttUi();
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to start microphone.';
    setFeedback('error', 'Microphone unavailable', msg);
    updatePttUi();
  }
}

async function finishRecordingAndSubmit() {
  if (recorder.isStarting && !recorder.isRecording) {
    recorder.cancelPendingStart();
    updatePttUi();
    return;
  }
  if (!recorder.isRecording) return;

  appState.busy = true;
  updatePttUi();

  try {
    const capture = await recorder.stop();
    if (!capture || !capture.samples || capture.samples.length === 0) {
      setFeedback('error', 'Recording was too short', 'Hold the microphone button slightly longer while speaking.');
      return;
    }

    setLastClip(capture.blob, capture);

    const data = await engine.submitAudioSamples(
      capture.samples,
      16000,
      (samples16k) => asrClient.transcribe(samples16k),
      appState.modelReady,
    );
    appState.modelReady = true;
    handleMovePayload(data, capture);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to process audio.';
    setFeedback('error', 'Voice move failed', msg);
  } finally {
    appState.busy = false;
    updatePttUi();
    renderView();
  }
}

function submitTextMove(transcript) {
  if (!transcript.trim() || appState.busy) return;
  const data = engine.submitText(transcript, appState.modelReady);
  handleMovePayload(data);
  if (data.resolution && data.resolution.status === 'matched') {
    els.moveInput.value = '';
  }
}

function submitCandidate(uci) {
  if (appState.busy) return;
  const data = engine.submitCandidate(uci, appState.modelReady);
  handleMovePayload(data);
}

function startNewGame(settings = {}) {
  els.newGameConfirm.hidden = true;
  const oppValue = settings.opponent ?? els.opponentSelect.value;
  const mode = oppValue === 'solo' ? 'solo' : 'ai';
  const difficulty = mode === 'ai' ? oppValue : undefined;
  const playerColor = settings.playerColor ?? els.colorSelect.value;

  const data = engine.newGame({ mode, difficulty, playerColor }, appState.modelReady);
  appState.game = data.state;
  appState.flipped = mode === 'ai' && playerColor === 'b';
  renderView();

  if (data.aiMove && data.aiSpokenSummary) {
    setFeedback('matched', `Opponent opened with ${data.aiMove.san}`, `${data.aiSpokenSummary}. Your turn as Black.`);
    speakText(`${data.aiSpokenSummary}. Your move`);
  } else {
    setFeedback('neutral', 'New game started', 'White to move. Speak or type your opening move.');
    speakText('New game started. White to move');
  }
}

function undoLastMove() {
  if (appState.busy) return;
  const data = engine.undo(appState.modelReady);
  appState.game = data.state;
  renderView();
  setFeedback('neutral', 'Move undone', `${data.state.statusText}.`);
  speakText(`Move undone. ${data.state.statusText}`);
}

function wireEvents() {
  for (const btn of els.viewButtons) {
    btn.addEventListener('click', () => {
      appState.viewMode = btn.dataset.viewMode;
      for (const b of els.viewButtons) {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', String(active));
      }
      renderView();
    });
  }

  for (const btn of els.triggerButtons) {
    btn.addEventListener('click', () => {
      appState.triggerMode = btn.dataset.triggerMode;
      for (const b of els.triggerButtons) {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', String(active));
      }
      updatePttUi();
    });
  }

  els.micArmBtn.addEventListener('click', async () => {
    if (recorder.isWarm) {
      recorder.release();
      setFeedback('neutral', 'Microphone released', 'Hold Space or press Hold to Speak when you are ready to talk again.');
      return;
    }
    try {
      await recorder.ensureReady();
      setFeedback('matched', 'Microphone armed and ready', 'Hold Space or Hold to Speak for instant zero-clipping capture.');
    } catch (err) {
      setFeedback('error', 'Microphone unavailable', err instanceof Error ? err.message : 'Unable to open mic.');
    }
  });

  els.playClipBtn.addEventListener('click', () => {
    if (!appState.lastClipUrl) return;
    if (clipAudioEl) {
      clipAudioEl.pause();
    }
    clipAudioEl = new Audio(appState.lastClipUrl);
    void clipAudioEl.play().catch(() => {});
  });

  els.pttButton.addEventListener('pointerdown', (e) => {
    if (appState.triggerMode !== 'hold' || e.button !== 0) return;
    e.preventDefault();
    els.pttButton.setPointerCapture(e.pointerId);
    void beginRecording();
  });

  els.pttButton.addEventListener('pointerup', () => {
    if (appState.triggerMode !== 'hold') return;
    void finishRecordingAndSubmit();
  });

  els.pttButton.addEventListener('pointercancel', () => {
    if (appState.triggerMode !== 'hold') return;
    void finishRecordingAndSubmit();
  });

  els.pttButton.addEventListener('click', () => {
    if (appState.triggerMode !== 'tap') return;
    if (recorder.isRecording) {
      void finishRecordingAndSubmit();
    } else {
      void beginRecording();
    }
  });

  document.addEventListener('keydown', (e) => {
    const tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
    const isTyping = tag === 'input' || tag === 'textarea' || tag === 'select';
    if (isTyping) return;

    if (e.code === 'Space') {
      e.preventDefault();
      if (e.repeat) return;

      if (appState.triggerMode === 'tap') {
        if (recorder.isRecording) void finishRecordingAndSubmit();
        else void beginRecording();
      } else if (!appState.spaceHeld) {
        appState.spaceHeld = true;
        void beginRecording();
      }
    } else if (e.key.toLowerCase() === 'p' && !e.repeat && appState.viewMode !== 'full') {
      appState.peeking = true;
      renderView();
    } else if (e.key.toLowerCase() === 'r' && !e.repeat) {
      speakText(appState.lastAnnouncement);
    }
  });

  document.addEventListener('keyup', (e) => {
    if (e.code === 'Space' && appState.triggerMode === 'hold' && appState.spaceHeld) {
      e.preventDefault();
      appState.spaceHeld = false;
      void finishRecordingAndSubmit();
    } else if (e.key.toLowerCase() === 'p' && appState.peeking) {
      appState.peeking = false;
      renderView();
    }
  });

  window.addEventListener('pagehide', () => {
    recorder.release();
    asrClient.dispose();
    if (appState.lastClipUrl) {
      URL.revokeObjectURL(appState.lastClipUrl);
    }
  });

  els.peekBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    appState.peeking = true;
    renderView();
  });
  for (const evt of ['pointerup', 'pointercancel', 'pointerleave']) {
    els.peekBtn.addEventListener(evt, () => {
      if (appState.peeking) {
        appState.peeking = false;
        renderView();
      }
    });
  }

  els.flipBtn.addEventListener('click', () => {
    appState.flipped = !appState.flipped;
    els.flipBtn.setAttribute('aria-pressed', String(appState.flipped));
    renderView();
  });

  els.undoBtn.addEventListener('click', undoLastMove);
  els.repeatBtn.addEventListener('click', () => speakText(appState.lastAnnouncement));

  els.newGameBtn.addEventListener('click', () => {
    if (appState.game && appState.game.history.length > 0) {
      els.newGameConfirm.hidden = false;
    } else {
      startNewGame();
    }
  });

  els.confirmNewGameBtn.addEventListener('click', () => startNewGame());
  els.cancelNewGameBtn.addEventListener('click', () => {
    els.newGameConfirm.hidden = true;
  });

  els.textMoveForm.addEventListener('submit', (e) => {
    e.preventDefault();
    submitTextMove(els.moveInput.value);
  });

  els.opponentSelect.addEventListener('change', () => {
    startNewGame({ opponent: els.opponentSelect.value });
  });

  els.colorSelect.addEventListener('change', () => {
    startNewGame({ playerColor: els.colorSelect.value });
  });

  els.ttsToggle.addEventListener('click', () => {
    appState.ttsEnabled = !appState.ttsEnabled;
    els.ttsToggle.classList.toggle('is-on', appState.ttsEnabled);
    els.ttsToggle.setAttribute('aria-pressed', String(appState.ttsEnabled));
    els.ttsToggle.textContent = `Voice Announcer: ${appState.ttsEnabled ? 'On' : 'Off'}`;
    if (!appState.ttsEnabled && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  });

  els.sfxToggle.addEventListener('click', () => {
    appState.sfxEnabled = !appState.sfxEnabled;
    els.sfxToggle.classList.toggle('is-on', appState.sfxEnabled);
    els.sfxToggle.setAttribute('aria-pressed', String(appState.sfxEnabled));
    els.sfxToggle.textContent = `Sound Effects: ${appState.sfxEnabled ? 'On' : 'Off'}`;
  });
}

function init() {
  try {
    appState.flipped = appState.game.mode === 'ai' && appState.game.playerColor === 'b';
    wireEvents();
    updatePttUi();
    renderView();
  } catch (err) {
    setFeedback(
      'error',
      'UI initialization error',
      err instanceof Error ? err.message : 'Unable to initialize chessboard.',
    );
  }

  void asrClient.ensureStarted().catch(() => {
    // Error is already surfaced via AsrClient onError
  });
}

init();
