const TARGET_SAMPLE_RATE = 16000;
const PRE_ROLL_SECONDS = 0.3;
const POST_ROLL_MS = 180;

const WORKLET_CODE = `
class PttCaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input && input[0] && input[0].length > 0) {
      this.port.postMessage(new Float32Array(input[0]));
    }
    return true;
  }
}
registerProcessor('ptt-capture-processor', PttCaptureProcessor);
`;

function resampleTo16k(samples, sourceRate) {
  if (sourceRate === TARGET_SAMPLE_RATE || samples.length === 0) {
    return new Float32Array(samples);
  }
  const ratio = sourceRate / TARGET_SAMPLE_RATE;
  const outLength = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(outLength);

  if (ratio > 1) {
    for (let i = 0; i < outLength; i++) {
      const startIdx = Math.floor(i * ratio);
      const endIdx = Math.min(samples.length - 1, Math.floor((i + 1) * ratio));
      if (startIdx >= endIdx) {
        out[i] = samples[Math.min(startIdx, samples.length - 1)];
      } else {
        let sum = 0;
        let count = 0;
        for (let j = startIdx; j <= endIdx; j++) {
          sum += samples[j];
          count++;
        }
        out[i] = count > 0 ? sum / count : 0;
      }
    }
  } else {
    for (let i = 0; i < outLength; i++) {
      const pos = i * ratio;
      const i0 = Math.floor(pos);
      const i1 = Math.min(i0 + 1, samples.length - 1);
      const frac = pos - i0;
      out[i] = samples[i0] * (1 - frac) + samples[i1] * frac;
    }
  }
  return out;
}

function encodeWavBlob(samples, sampleRate = TARGET_SAMPLE_RATE) {
  const dataSize = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset, str) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i] || 0));
    const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    view.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, int16)), true);
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

function computeStats(samples) {
  if (samples.length === 0) return { rms: 0, peak: 0 };
  let sumSq = 0;
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    sumSq += v * v;
    const abs = Math.abs(v);
    if (abs > peak) peak = abs;
  }
  return {
    rms: Math.sqrt(sumSq / samples.length),
    peak,
  };
}

export class PushToTalkRecorder {
  constructor({ onLevel, onStateChange } = {}) {
    this.onLevel = onLevel;
    this.onStateChange = onStateChange;
    this.audioContext = null;
    this.stream = null;
    this.source = null;
    this.captureNode = null;
    this.analyser = null;
    this.silenceGain = null;
    this.preRollChunks = [];
    this.preRollLength = 0;
    this.maxPreRollSamples = 14400;
    this.activeChunks = [];
    this.rafId = 0;
    this.recording = false;
    this.stopping = false;
    this.startingPromise = null;
    this.readyPromise = null;
    this.cancelledStart = false;
  }

  get isRecording() {
    return this.recording;
  }

  get isStarting() {
    return Boolean(this.startingPromise);
  }

  get isWarm() {
    if (!this.stream || !this.audioContext || this.audioContext.state === 'closed') {
      return false;
    }
    return this.stream.getAudioTracks().some((t) => t.readyState === 'live');
  }

  emitState() {
    if (this.onStateChange) {
      this.onStateChange({
        warm: this.isWarm,
        recording: this.recording,
      });
    }
  }

  async ensureReady() {
    if (this.isWarm) {
      if (this.audioContext.state === 'suspended') {
        await this.audioContext.resume();
      }
      return;
    }
    if (this.readyPromise) {
      return this.readyPromise;
    }

    this.readyPromise = (async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error(
          'Microphone capture is not supported in this browser. Open localhost in Chrome, Edge, or Firefox.',
        );
      }

      let stream;
      try {
        // Disable WebRTC echoCancellation/noiseSuppression so short openings like "E4"
        // are not gated out at the start of capture.
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: true,
          },
        });
      } catch (err) {
        const name = err && err.name ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          throw new Error(
            'Microphone access was blocked. Allow microphone permission in site settings, or type your move below.',
          );
        }
        if (name === 'NotFoundError') {
          throw new Error(
            'No microphone was found on this device. Connect a microphone or type your move below.',
          );
        }
        throw new Error(
          'Could not open the microphone. Check your audio input device or type your move below.',
        );
      }

      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const audioContext = new AudioCtx();
      if (audioContext.state === 'suspended') {
        await audioContext.resume();
      }

      this.stream = stream;
      this.audioContext = audioContext;
      this.maxPreRollSamples = Math.round(audioContext.sampleRate * PRE_ROLL_SECONDS);
      this.preRollChunks = [];
      this.preRollLength = 0;

      this.source = audioContext.createMediaStreamSource(stream);
      this.analyser = audioContext.createAnalyser();
      this.analyser.fftSize = 512;
      this.silenceGain = audioContext.createGain();
      this.silenceGain.gain.value = 0;

      const handleAudioChunk = (chunk) => {
        if (this.recording) {
          this.activeChunks.push(chunk);
        } else {
          this.pushPreRoll(chunk);
        }
      };

      let usedWorklet = false;
      if (audioContext.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
        try {
          const blobUrl = URL.createObjectURL(
            new Blob([WORKLET_CODE], { type: 'application/javascript' }),
          );
          try {
            await audioContext.audioWorklet.addModule(blobUrl);
          } finally {
            URL.revokeObjectURL(blobUrl);
          }
          const workletNode = new AudioWorkletNode(audioContext, 'ptt-capture-processor');
          workletNode.port.onmessage = (event) => {
            if (event.data instanceof Float32Array) {
              handleAudioChunk(event.data);
            }
          };
          this.captureNode = workletNode;
          usedWorklet = true;
        } catch {
          usedWorklet = false;
        }
      }

      if (!usedWorklet) {
        const scriptNode = audioContext.createScriptProcessor(2048, 1, 1);
        scriptNode.onaudioprocess = (event) => {
          const input = event.inputBuffer.getChannelData(0);
          handleAudioChunk(new Float32Array(input));
        };
        this.captureNode = scriptNode;
      }

      this.source.connect(this.analyser);
      this.analyser.connect(this.captureNode);
      this.captureNode.connect(this.silenceGain);
      this.silenceGain.connect(audioContext.destination);

      for (const track of stream.getAudioTracks()) {
        track.addEventListener('ended', () => {
          this.release();
        });
      }

      this.emitState();
    })();

    try {
      await this.readyPromise;
    } finally {
      this.readyPromise = null;
    }
  }

  pushPreRoll(chunk) {
    this.preRollChunks.push(chunk);
    this.preRollLength += chunk.length;
    while (this.preRollLength > this.maxPreRollSamples && this.preRollChunks.length > 1) {
      const removed = this.preRollChunks.shift();
      this.preRollLength -= removed.length;
    }
  }

  cancelPendingStart() {
    if (this.startingPromise) {
      this.cancelledStart = true;
    }
  }

  async start() {
    if (this.recording || this.stopping) return false;
    if (this.startingPromise) return this.startingPromise;

    this.cancelledStart = false;
    this.startingPromise = (async () => {
      await this.ensureReady();
      if (this.cancelledStart) {
        return false;
      }
      this.activeChunks = [...this.preRollChunks];
      this.preRollChunks = [];
      this.preRollLength = 0;
      this.recording = true;
      this.emitState();
      this.pumpLevel();
      return true;
    })();

    try {
      return await this.startingPromise;
    } finally {
      this.startingPromise = null;
    }
  }

  pumpLevel() {
    if (!this.recording || !this.analyser) return;
    const data = new Uint8Array(this.analyser.fftSize);
    this.analyser.getByteTimeDomainData(data);
    let sumSq = 0;
    for (let i = 0; i < data.length; i++) {
      const norm = (data[i] - 128) / 128;
      sumSq += norm * norm;
    }
    const rms = Math.sqrt(sumSq / data.length);
    const level = Math.min(1, rms * 6);
    if (this.onLevel) {
      this.onLevel(level);
    }
    this.rafId = requestAnimationFrame(() => this.pumpLevel());
  }

  async stop() {
    if (this.startingPromise) {
      this.cancelledStart = true;
      try {
        await this.startingPromise;
      } catch {
        return null;
      }
    }

    if (!this.recording || this.stopping) return null;
    this.stopping = true;

    try {
      // Capture a short post-roll tail so releasing Space on the final consonant does not clip
      await new Promise((resolve) => setTimeout(resolve, POST_ROLL_MS));

      this.recording = false;
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = 0;
      }
      if (this.onLevel) {
        this.onLevel(0);
      }

      const sampleRate = this.audioContext ? this.audioContext.sampleRate : TARGET_SAMPLE_RATE;
      const chunks = this.activeChunks;
      this.activeChunks = [];

      const totalLength = chunks.reduce((acc, c) => acc + c.length, 0);
      const merged = new Float32Array(totalLength);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.length;
      }

      const resampled = resampleTo16k(merged, sampleRate);
      const stats = computeStats(resampled);
      const blob = encodeWavBlob(resampled, TARGET_SAMPLE_RATE);
      const durationMs = Math.round((resampled.length / TARGET_SAMPLE_RATE) * 1000);

      this.emitState();
      return {
        blob,
        samples: resampled,
        durationMs,
        rms: stats.rms,
        peak: stats.peak,
      };
    } finally {
      this.stopping = false;
    }
  }

  release() {
    this.recording = false;
    this.cancelledStart = true;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (this.onLevel) {
      this.onLevel(0);
    }

    try {
      if (this.captureNode) {
        if ('port' in this.captureNode && this.captureNode.port) {
          this.captureNode.port.onmessage = null;
        }
        if ('onaudioprocess' in this.captureNode) {
          this.captureNode.onaudioprocess = null;
        }
        this.captureNode.disconnect();
      }
      if (this.analyser) this.analyser.disconnect();
      if (this.source) this.source.disconnect();
      if (this.silenceGain) this.silenceGain.disconnect();
      if (this.stream) {
        for (const track of this.stream.getTracks()) {
          track.stop();
        }
      }
      if (this.audioContext && this.audioContext.state !== 'closed') {
        void this.audioContext.close();
      }
    } catch {
      // Best-effort cleanup
    } finally {
      this.captureNode = null;
      this.analyser = null;
      this.source = null;
      this.silenceGain = null;
      this.stream = null;
      this.audioContext = null;
      this.preRollChunks = [];
      this.preRollLength = 0;
      this.activeChunks = [];
      this.emitState();
    }
  }
}
