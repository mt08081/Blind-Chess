import fs from 'node:fs/promises';
import type { AudioInput, PreprocessedAudio, PreprocessOptions } from '../types.js';
import { decodeWav } from './wav.js';

export const TARGET_SAMPLE_RATE = 16000 as const;

export function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    sumSq += v * v;
  }
  return Math.sqrt(sumSq / samples.length);
}

/**
 * Remove DC offset and attenuate sub-80 Hz rumble/hum via a 1st-order high-pass filter.
 */
export function highPassAndRemoveDc(
  samples: Float32Array,
  sampleRate = TARGET_SAMPLE_RATE,
  cutoffHz = 80,
): Float32Array {
  if (samples.length === 0) return new Float32Array(0);

  let mean = 0;
  for (let i = 0; i < samples.length; i++) {
    mean += samples[i];
  }
  mean /= samples.length;

  const rc = 1 / (2 * Math.PI * cutoffHz);
  const dt = 1 / sampleRate;
  const alpha = rc / (rc + dt);

  const out = new Float32Array(samples.length);
  let prevX = samples[0] - mean;
  let prevY = 0;
  out[0] = 0;

  for (let i = 1; i < samples.length; i++) {
    const x = samples[i] - mean;
    const y = alpha * (prevY + x - prevX);
    out[i] = y;
    prevX = x;
    prevY = y;
  }

  return out;
}

/**
 * Resample mono audio to 16 kHz.
 * Uses windowed anti-alias averaging when downsampling and linear interpolation when upsampling.
 */
export function resampleTo16k(samples: Float32Array, sourceSampleRate: number): Float32Array {
  if (sourceSampleRate <= 0) {
    throw new Error(`Invalid sample rate: ${sourceSampleRate}`);
  }
  if (sourceSampleRate === TARGET_SAMPLE_RATE || samples.length === 0) {
    return new Float32Array(samples);
  }

  const ratio = sourceSampleRate / TARGET_SAMPLE_RATE;
  const outputLength = Math.max(1, Math.round(samples.length / ratio));
  const output = new Float32Array(outputLength);

  if (ratio > 1) {
    // Downsampling: average samples inside each destination window to reduce aliasing
    for (let i = 0; i < outputLength; i++) {
      const start = i * ratio;
      const end = Math.min(samples.length, (i + 1) * ratio);
      const startIdx = Math.floor(start);
      const endIdx = Math.min(samples.length - 1, Math.floor(end));

      if (startIdx >= endIdx) {
        output[i] = samples[Math.min(startIdx, samples.length - 1)];
      } else {
        let sum = 0;
        let count = 0;
        for (let j = startIdx; j <= endIdx; j++) {
          sum += samples[j];
          count++;
        }
        output[i] = count > 0 ? sum / count : 0;
      }
    }
  } else {
    // Upsampling: linear interpolation
    for (let i = 0; i < outputLength; i++) {
      const srcPos = i * ratio;
      const idx0 = Math.floor(srcPos);
      const idx1 = Math.min(idx0 + 1, samples.length - 1);
      const frac = srcPos - idx0;
      output[i] = samples[idx0] * (1 - frac) + samples[idx1] * frac;
    }
  }

  return output;
}

export interface TrimSilenceOptions {
  frameMs?: number;
  thresholdRatio?: number;
  minThreshold?: number;
  paddingMs?: number;
}

/**
 * Trim leading and trailing low-energy frames using per-frame RMS and a
 * 95th-percentile reference level so brief keyboard/mouse clicks don't
 * hide quiet speech. Preserves generous padding around detected speech.
 */
export function trimSilence(
  samples: Float32Array,
  sampleRate = TARGET_SAMPLE_RATE,
  options: TrimSilenceOptions = {},
): Float32Array {
  if (samples.length === 0) return new Float32Array(0);

  const frameMs = options.frameMs ?? 15;
  const thresholdRatio = options.thresholdRatio ?? 0.08;
  const minThreshold = options.minThreshold ?? 0.0015;
  const paddingMs = options.paddingMs ?? 220;

  const frameSize = Math.max(1, Math.round((sampleRate * frameMs) / 1000));
  const numFrames = Math.ceil(samples.length / frameSize);
  const frameRms = new Float32Array(numFrames);

  for (let f = 0; f < numFrames; f++) {
    const start = f * frameSize;
    const end = Math.min(samples.length, start + frameSize);
    let sumSq = 0;
    for (let i = start; i < end; i++) {
      const v = samples[i];
      sumSq += v * v;
    }
    frameRms[f] = Math.sqrt(sumSq / Math.max(1, end - start));
  }

  const sorted = Array.from(frameRms).sort((a, b) => a - b);
  const p95Index = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
  const refRms = sorted[p95Index] ?? 0;

  if (refRms < minThreshold) {
    return new Float32Array(0);
  }

  const threshold = Math.max(minThreshold, refRms * thresholdRatio);

  let firstActiveFrame = -1;
  let lastActiveFrame = -1;

  for (let f = 0; f < numFrames; f++) {
    if (frameRms[f] >= threshold) {
      if (firstActiveFrame === -1) firstActiveFrame = f;
      lastActiveFrame = f;
    }
  }

  if (firstActiveFrame === -1) {
    return new Float32Array(0);
  }

  const padSamples = Math.round((sampleRate * paddingMs) / 1000);
  const startSample = Math.max(0, firstActiveFrame * frameSize - padSamples);
  const endSample = Math.min(samples.length, (lastActiveFrame + 1) * frameSize + padSamples);

  return samples.slice(startSample, endSample);
}

/**
 * Peak-normalize audio to targetPeak (default 0.95). Leaves near-silent audio untouched.
 */
export function normalizePeak(samples: Float32Array, targetPeak = 0.95): Float32Array {
  if (samples.length === 0) return new Float32Array(0);
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const abs = Math.abs(samples[i]);
    if (abs > peak) peak = abs;
  }
  if (peak < 1e-6) {
    return new Float32Array(samples);
  }
  const scale = targetPeak / peak;
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    out[i] = Math.max(-1, Math.min(1, samples[i] * scale));
  }
  return out;
}

/**
 * RMS-normalize audio using the 85th-percentile 15ms-frame RMS (ignoring brief
 * top-15% click transients) with soft-knee limiting above 0.92.
 */
export function normalizeRms(
  samples: Float32Array,
  targetRms = 0.22,
  maxGain = 25,
): Float32Array {
  if (samples.length === 0) return new Float32Array(0);

  const frameSize = Math.max(1, Math.round((TARGET_SAMPLE_RATE * 15) / 1000));
  const numFrames = Math.ceil(samples.length / frameSize);
  const frameRmsList: number[] = [];

  for (let f = 0; f < numFrames; f++) {
    const start = f * frameSize;
    const end = Math.min(samples.length, start + frameSize);
    let sumSq = 0;
    for (let i = start; i < end; i++) {
      const v = samples[i];
      sumSq += v * v;
    }
    const r = Math.sqrt(sumSq / Math.max(1, end - start));
    if (r > 1e-4) {
      frameRmsList.push(r);
    }
  }

  let refRms = computeRms(samples);
  if (frameRmsList.length > 0) {
    frameRmsList.sort((a, b) => a - b);
    const p85Idx = Math.min(frameRmsList.length - 1, Math.floor(frameRmsList.length * 0.85));
    refRms = frameRmsList[p85Idx];
  }

  if (refRms < 1e-6) {
    return new Float32Array(samples);
  }

  const gain = Math.min(maxGain, targetRms / refRms);
  const out = new Float32Array(samples.length);
  const knee = 0.92;
  const headroom = 1 - knee;

  for (let i = 0; i < samples.length; i++) {
    const scaled = samples[i] * gain;
    const abs = Math.abs(scaled);
    if (abs <= knee) {
      out[i] = scaled;
    } else {
      const sign = scaled < 0 ? -1 : 1;
      const excess = (abs - knee) / headroom;
      out[i] = sign * (knee + headroom * Math.tanh(excess));
    }
  }
  return out;
}

/**
 * Load, decode, resample to 16 kHz mono, remove DC/sub-80Hz rumble,
 * silence-check, trim, and RMS-normalize audio.
 */
export async function preprocessAudio(
  input: AudioInput,
  options: PreprocessOptions = {},
): Promise<PreprocessedAudio> {
  const silenceRmsThreshold = options.silenceRmsThreshold ?? 0.001;
  const minSpeechMs = options.minSpeechMs ?? 80;
  const trimPaddingMs = options.trimPaddingMs ?? 220;

  let rawSamples: Float32Array;
  let sourceSampleRate = options.sampleRate ?? TARGET_SAMPLE_RATE;

  if (typeof input === 'string') {
    const fileBuf = await fs.readFile(input);
    const decoded = decodeWav(fileBuf);
    rawSamples = decoded.samples;
    sourceSampleRate = decoded.sampleRate;
  } else if (input instanceof Float32Array) {
    rawSamples = input;
  } else {
    const decoded = decodeWav(input);
    rawSamples = decoded.samples;
    sourceSampleRate = decoded.sampleRate;
  }

  const resampled = resampleTo16k(rawSamples, sourceSampleRate);
  const filtered = highPassAndRemoveDc(resampled, TARGET_SAMPLE_RATE);
  const rawRms = computeRms(filtered);
  const rawDurationMs = (filtered.length / TARGET_SAMPLE_RATE) * 1000;

  if (filtered.length === 0 || rawRms < silenceRmsThreshold || rawDurationMs < minSpeechMs) {
    return {
      samples: new Float32Array(0),
      sampleRate: TARGET_SAMPLE_RATE,
      durationMs: rawDurationMs,
      rms: rawRms,
      isSilent: true,
    };
  }

  const trimmed = trimSilence(filtered, TARGET_SAMPLE_RATE, {
    paddingMs: trimPaddingMs,
    minThreshold: silenceRmsThreshold,
  });
  const trimmedDurationMs = (trimmed.length / TARGET_SAMPLE_RATE) * 1000;
  const trimmedRms = computeRms(trimmed);

  if (trimmed.length === 0 || trimmedRms < silenceRmsThreshold || trimmedDurationMs < minSpeechMs) {
    return {
      samples: new Float32Array(0),
      sampleRate: TARGET_SAMPLE_RATE,
      durationMs: rawDurationMs,
      rms: rawRms,
      isSilent: true,
    };
  }

  const normalized = normalizeRms(trimmed);
  return {
    samples: normalized,
    sampleRate: TARGET_SAMPLE_RATE,
    durationMs: (normalized.length / TARGET_SAMPLE_RATE) * 1000,
    rms: computeRms(normalized),
    isSilent: false,
  };
}
