import { describe, expect, it } from 'vitest';
import {
  computeRms,
  decodeWav,
  encodeWav,
  highPassAndRemoveDc,
  normalizePeak,
  normalizeRms,
  preprocessAudio,
  resampleTo16k,
  trimSilence,
} from '../src/index.js';

function makeSineWave(freqHz: number, durationSec: number, sampleRate: number, amplitude = 0.5): Float32Array {
  const len = Math.round(durationSec * sampleRate);
  const samples = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    samples[i] = amplitude * Math.sin((2 * Math.PI * freqHz * i) / sampleRate);
  }
  return samples;
}

function buildCustomWav(opts: {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  audioFormat: number;
  dataBytes: Buffer;
  includeExtraJunkChunk?: boolean;
}): Buffer {
  const { sampleRate, channels, bitsPerSample, audioFormat, dataBytes, includeExtraJunkChunk } = opts;
  const blockAlign = (channels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;

  const fmtChunk = Buffer.alloc(24);
  fmtChunk.write('fmt ', 0, 'ascii');
  fmtChunk.writeUInt32LE(16, 4);
  fmtChunk.writeUInt16LE(audioFormat, 8);
  fmtChunk.writeUInt16LE(channels, 10);
  fmtChunk.writeUInt32LE(sampleRate, 12);
  fmtChunk.writeUInt32LE(byteRate, 16);
  fmtChunk.writeUInt16LE(blockAlign, 20);
  fmtChunk.writeUInt16LE(bitsPerSample, 22);

  const junkPayload = Buffer.from('extra-meta', 'ascii');
  const junkChunk = includeExtraJunkChunk
    ? Buffer.concat([
        Buffer.from('JUNK', 'ascii'),
        (() => {
          const b = Buffer.alloc(4);
          b.writeUInt32LE(junkPayload.length, 0);
          return b;
        })(),
        junkPayload,
      ])
    : Buffer.alloc(0);

  const dataHeader = Buffer.alloc(8);
  dataHeader.write('data', 0, 'ascii');
  dataHeader.writeUInt32LE(dataBytes.length, 4);

  const body = Buffer.concat([fmtChunk, junkChunk, dataHeader, dataBytes]);
  const riffHeader = Buffer.alloc(12);
  riffHeader.write('RIFF', 0, 'ascii');
  riffHeader.writeUInt32LE(4 + body.length, 4);
  riffHeader.write('WAVE', 8, 'ascii');

  return Buffer.concat([riffHeader, body]);
}

describe('WAV codec (encodeWav / decodeWav)', () => {
  it('round-trips 16-bit PCM mono WAV accurately', () => {
    const original = makeSineWave(440, 0.25, 16000, 0.7);
    const wav = encodeWav(original, 16000);
    const decoded = decodeWav(wav);

    expect(decoded.sampleRate).toBe(16000);
    expect(decoded.channels).toBe(1);
    expect(decoded.bitsPerSample).toBe(16);
    expect(decoded.samples.length).toBe(original.length);

    let maxErr = 0;
    for (let i = 0; i < original.length; i++) {
      maxErr = Math.max(maxErr, Math.abs(original[i] - decoded.samples[i]));
    }
    expect(maxErr).toBeLessThan(0.001);
  });

  it('decodes 8-bit unsigned PCM WAV', () => {
    const data = Buffer.from([128, 255, 0, 192]);
    const wav = buildCustomWav({
      sampleRate: 8000,
      channels: 1,
      bitsPerSample: 8,
      audioFormat: 1,
      dataBytes: data,
    });
    const decoded = decodeWav(wav);
    expect(decoded.samples[0]).toBeCloseTo(0, 2);
    expect(decoded.samples[1]).toBeCloseTo(127 / 128, 2);
    expect(decoded.samples[2]).toBeCloseTo(-1, 2);
    expect(decoded.samples[3]).toBeCloseTo(0.5, 2);
  });

  it('decodes 24-bit signed PCM WAV and skips extra RIFF chunks', () => {
    const data = Buffer.from([0x00, 0x00, 0x40, 0x00, 0x00, 0xc0]);
    const wav = buildCustomWav({
      sampleRate: 16000,
      channels: 1,
      bitsPerSample: 24,
      audioFormat: 1,
      dataBytes: data,
      includeExtraJunkChunk: true,
    });
    const decoded = decodeWav(wav);
    expect(decoded.samples.length).toBe(2);
    expect(decoded.samples[0]).toBeCloseTo(0.5, 3);
    expect(decoded.samples[1]).toBeCloseTo(-0.5, 3);
  });

  it('decodes 32-bit PCM and 32-bit IEEE float stereo WAV with mono downmix', () => {
    const pcm32 = Buffer.alloc(8);
    pcm32.writeInt32LE(1073741824, 0);
    pcm32.writeInt32LE(-1073741824, 4);
    const wavPcm32 = buildCustomWav({
      sampleRate: 16000,
      channels: 2,
      bitsPerSample: 32,
      audioFormat: 1,
      dataBytes: pcm32,
    });
    const decodedPcm = decodeWav(wavPcm32);
    expect(decodedPcm.channels).toBe(2);
    expect(decodedPcm.samples.length).toBe(1);
    expect(decodedPcm.samples[0]).toBeCloseTo(0, 5);

    const float32 = Buffer.alloc(8);
    float32.writeFloatLE(0.8, 0);
    float32.writeFloatLE(0.2, 4);
    const wavFloat = buildCustomWav({
      sampleRate: 48000,
      channels: 2,
      bitsPerSample: 32,
      audioFormat: 3,
      dataBytes: float32,
    });
    const decodedFloat = decodeWav(wavFloat);
    expect(decodedFloat.sampleRate).toBe(48000);
    expect(decodedFloat.samples[0]).toBeCloseTo(0.5, 5);
  });

  it('rejects malformed or truncated WAV buffers', () => {
    expect(() => decodeWav(Buffer.from('not a wav'))).toThrow(/Invalid WAV/);
    const badHeader = Buffer.alloc(44);
    badHeader.write('XXXX', 0, 'ascii');
    expect(() => decodeWav(badHeader)).toThrow(/Invalid WAV header/);
  });
});

describe('Audio preprocessing', () => {
  it('resamples 48kHz, 44.1kHz, and 8kHz audio accurately to 16kHz', () => {
    const s48 = makeSineWave(400, 0.5, 48000);
    const r48 = resampleTo16k(s48, 48000);
    expect(r48.length).toBe(8000);

    const s44 = makeSineWave(400, 0.5, 44100);
    const r44 = resampleTo16k(s44, 44100);
    expect(Math.abs(r44.length - 8000)).toBeLessThanOrEqual(2);

    const s8 = makeSineWave(400, 0.5, 8000);
    const r8 = resampleTo16k(s8, 8000);
    expect(r8.length).toBe(8000);
  });

  it('trims leading and trailing silence while preserving safety padding', () => {
    const sr = 16000;
    const silence = new Float32Array(sr * 1);
    const speech = makeSineWave(300, 0.3, sr, 0.6);
    const combined = new Float32Array(silence.length + speech.length + silence.length);
    combined.set(speech, silence.length);

    const trimmed = trimSilence(combined, sr, { paddingMs: 100 });
    const trimmedMs = (trimmed.length / sr) * 1000;

    expect(trimmedMs).toBeGreaterThanOrEqual(350);
    expect(trimmedMs).toBeLessThan(700);
    expect(computeRms(trimmed)).toBeGreaterThan(computeRms(combined));
  });

  it('peak-normalizes quiet audio without clipping', () => {
    const quiet = makeSineWave(440, 0.2, 16000, 0.05);
    const norm = normalizePeak(quiet, 0.95);
    let peak = 0;
    for (let i = 0; i < norm.length; i++) {
      peak = Math.max(peak, Math.abs(norm[i]));
    }
    expect(peak).toBeCloseTo(0.95, 2);
  });

  it('detects silent and empty audio inputs cleanly', async () => {
    const silentSamples = new Float32Array(16000);
    const silentWav = encodeWav(silentSamples, 16000);
    const result = await preprocessAudio(silentWav);

    expect(result.isSilent).toBe(true);
    expect(result.samples.length).toBe(0);

    const tooShort = makeSineWave(440, 0.02, 16000, 0.5);
    const shortRes = await preprocessAudio(tooShort, { sampleRate: 16000 });
    expect(shortRes.isSilent).toBe(true);
  });

  it('preprocesses non-silent 48kHz WAV buffer into normalized 16kHz Float32Array', async () => {
    const tone48 = makeSineWave(500, 0.3, 48000, 0.2);
    const wav = encodeWav(tone48, 48000);
    const result = await preprocessAudio(wav);

    expect(result.isSilent).toBe(false);
    expect(result.sampleRate).toBe(16000);
    expect(result.durationMs).toBeGreaterThan(200);
    expect(result.rms).toBeGreaterThan(0.2);
  });

  it('removes DC offset and boosts quiet speech even with a loud keyboard click transient', async () => {
    const sr = 16000;
    const speech = makeSineWave(320, 0.45, sr, 0.025);
    const buf = new Float32Array(sr * 0.8);
    // Add DC bias across entire recording
    buf.fill(0.03);
    // Inject 10ms loud click spike (0.9) at start
    for (let i = 0; i < 160; i++) {
      buf[i + 400] += 0.9 * Math.sin(i * 0.8);
    }
    // Place quiet speech after click
    for (let i = 0; i < speech.length; i++) {
      buf[i + 2000] += speech[i];
    }

    const filtered = highPassAndRemoveDc(buf, sr);
    let mean = 0;
    for (let i = 0; i < filtered.length; i++) mean += filtered[i];
    expect(Math.abs(mean / filtered.length)).toBeLessThan(0.002);

    const rmsNorm = normalizeRms(filtered, 0.22);
    expect(computeRms(rmsNorm)).toBeGreaterThan(0.15);

    const preprocessed = await preprocessAudio(encodeWav(buf, sr));
    expect(preprocessed.isSilent).toBe(false);
    expect(preprocessed.rms).toBeGreaterThan(0.15);
  });
});
