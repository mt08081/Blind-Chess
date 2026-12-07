import { PushToTalkRecorder } from './audioRecorder.js';
import { renderBoardSvg } from './boardSvg.js';

const CIRCUMFERENCE = 2 * Math.PI * 82;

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

const appState = {
  game: null,
  viewMode: 'full', // 'blindfold' | 'grid' | 'full'
  triggerMode: 'hold', // 'hold' | 'tap'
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
        void submitCandidate(candidate.uci);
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

  els.modelBadge.textContent = g.modelReady ? 'Offline model ready' : 'Loading model…';
  els.modelBadge.classList.toggle('is-ready', g.modelReady);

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

const SESSION_STORAGE_KEY = 'blind-chess-session-id';

function getSessionId() {
  try {
    let id = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!id) {
      id =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `sess-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      window.localStorage.setItem(SESSION_STORAGE_KEY, id);
    }
    return id;
  } catch {
    return 'default';
  }
}

const CLIENT_SESSION_ID = getSessionId();

async function apiJson(url, options = {}) {
  const headers = {
    'X-Session-Id': CLIENT_SESSION_ID,
    ...(options.headers || {}),
  };
  const res = await fetch(url, { ...options, headers });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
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
        ? `${clipPrefix}Microphone signal was near zero. Check your Windows input device or mic mute switch, or click Play Last Clip.`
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

  // Cancel any spoken announcement before capturing audio so TTS does not bleed into the mic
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
    if (!capture || !capture.blob || capture.blob.size <= 44) {
      setFeedback('error', 'Recording was too short', 'Hold the microphone button slightly longer while speaking.');
      return;
    }

    setLastClip(capture.blob, capture);

    const res = await fetch('/api/move/audio', {
      method: 'POST',
      headers: {
        'Content-Type': 'audio/wav',
        'X-Session-Id': CLIENT_SESSION_ID,
      },
      body: capture.blob,
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Audio processing failed');
    }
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

async function submitTextMove(transcript) {
  if (!transcript.trim() || appState.busy) return;
  appState.busy = true;
  updatePttUi();
  try {
    const data = await apiJson('/api/move/text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcript }),
    });
    handleMovePayload(data);
    if (data.resolution && data.resolution.status === 'matched') {
      els.moveInput.value = '';
    }
  } catch (err) {
    setFeedback('error', 'Could not submit move', err instanceof Error ? err.message : 'Request failed');
  } finally {
    appState.busy = false;
    updatePttUi();
    renderView();
  }
}

async function submitCandidate(uci) {
  if (appState.busy) return;
  appState.busy = true;
  updatePttUi();
  try {
    const data = await apiJson('/api/move/candidate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uci }),
    });
    handleMovePayload(data);
  } catch (err) {
    setFeedback('error', 'Could not apply move', err instanceof Error ? err.message : 'Request failed');
  } finally {
    appState.busy = false;
    updatePttUi();
    renderView();
  }
}

async function startNewGame(settings = {}) {
  appState.busy = true;
  els.newGameConfirm.hidden = true;
  updatePttUi();
  try {
    const oppValue = settings.opponent ?? els.opponentSelect.value;
    const mode = oppValue === 'solo' ? 'solo' : 'ai';
    const difficulty = mode === 'ai' ? oppValue : undefined;
    const playerColor = settings.playerColor ?? els.colorSelect.value;

    const data = await apiJson('/api/game/new', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode, difficulty, playerColor }),
    });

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
  } catch (err) {
    setFeedback('error', 'Could not start game', err instanceof Error ? err.message : 'Request failed');
  } finally {
    appState.busy = false;
    updatePttUi();
    renderView();
  }
}

async function undoLastMove() {
  if (appState.busy) return;
  appState.busy = true;
  updatePttUi();
  try {
    const data = await apiJson('/api/game/undo', { method: 'POST' });
    appState.game = data.state;
    setFeedback('neutral', 'Move undone', `${data.state.statusText}.`);
    speakText(`Move undone. ${data.state.statusText}`);
  } catch (err) {
    setFeedback('error', 'Could not undo move', err instanceof Error ? err.message : 'Request failed');
  } finally {
    appState.busy = false;
    updatePttUi();
    renderView();
  }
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

  // Pointer & click handling for Hold-to-Talk vs Tap-to-Talk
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

  // Keyboard shortcuts: Space for Push-to-Talk (anywhere outside text inputs/selects),
  // P to Peek, R to Repeat announcement.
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
    if (appState.lastClipUrl) {
      URL.revokeObjectURL(appState.lastClipUrl);
    }
  });

  // Hold-to-Peek button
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

  els.undoBtn.addEventListener('click', () => {
    void undoLastMove();
  });

  els.repeatBtn.addEventListener('click', () => {
    speakText(appState.lastAnnouncement);
  });

  els.newGameBtn.addEventListener('click', () => {
    if (appState.game && appState.game.history.length > 0) {
      els.newGameConfirm.hidden = false;
    } else {
      void startNewGame();
    }
  });

  els.confirmNewGameBtn.addEventListener('click', () => {
    void startNewGame();
  });

  els.cancelNewGameBtn.addEventListener('click', () => {
    els.newGameConfirm.hidden = true;
  });

  els.textMoveForm.addEventListener('submit', (e) => {
    e.preventDefault();
    void submitTextMove(els.moveInput.value);
  });

  els.opponentSelect.addEventListener('change', () => {
    void startNewGame({ opponent: els.opponentSelect.value });
  });

  els.colorSelect.addEventListener('change', () => {
    void startNewGame({ playerColor: els.colorSelect.value });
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

async function init() {
  wireEvents();
  updatePttUi();

  try {
    const state = await apiJson('/api/state');
    appState.game = state;
    renderView();

    // Poll briefly until offline whisper-chess-tiny finishes warming up
    if (!state.modelReady) {
      const timer = setInterval(async () => {
        try {
          const fresh = await apiJson('/api/state');
          appState.game = fresh;
          renderView();
          if (fresh.modelReady) {
            clearInterval(timer);
          }
        } catch {
          clearInterval(timer);
        }
      }, 1000);
    }
  } catch (err) {
    setFeedback('error', 'Could not connect to server', err instanceof Error ? err.message : 'Check that the server is running.');
  }
}

void init();
