import fs from 'node:fs/promises';
import type { AudioInput, PreprocessedAudio, PreprocessOptions } from '../types.js';
import {
  TARGET_SAMPLE_RATE,
  computeRms,
  highPassAndRemoveDc,
  normalizePeak,
  normalizeRms,
  preprocessSamples,
  resampleTo16k,
  trimSilence,
  type TrimSilenceOptions,
} from './dsp.js';
import { decodeWav } from './wav.js';

export {
  TARGET_SAMPLE_RATE,
  computeRms,
  highPassAndRemoveDc,
  normalizePeak,
  normalizeRms,
  preprocessSamples,
  resampleTo16k,
  trimSilence,
  type TrimSilenceOptions,
};

/**
 * Load, decode, resample to 16 kHz mono, remove DC/sub-80Hz rumble,
 * silence-check, trim, and RMS-normalize audio.
 */
export async function preprocessAudio(
  input: AudioInput,
  options: PreprocessOptions = {},
): Promise<PreprocessedAudio> {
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

  return preprocessSamples(rawSamples, sourceSampleRate, options);
}
