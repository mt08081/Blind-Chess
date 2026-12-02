export interface DecodedWav {
  samples: Float32Array;
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  audioFormat: number;
}

const WAVE_FORMAT_PCM = 1;
const WAVE_FORMAT_IEEE_FLOAT = 3;
const WAVE_FORMAT_EXTENSIBLE = 0xfffe;

function toUint8Array(input: Buffer | Uint8Array): Uint8Array {
  return input instanceof Uint8Array
    ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
    : new Uint8Array(input);
}

function readAscii(view: DataView, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(view.getUint8(offset + i));
  }
  return out;
}

/**
 * Decode a RIFF/WAVE buffer into mono Float32Array samples normalized to [-1, 1].
 * Supports 8/16/24/32-bit PCM and 32-bit IEEE float, arbitrary extra RIFF chunks,
 * and multi-channel downmixing.
 */
export function decodeWav(input: Buffer | Uint8Array): DecodedWav {
  const bytes = toUint8Array(input);
  if (bytes.byteLength < 44) {
    throw new Error(`Invalid WAV data: expected at least 44 bytes, got ${bytes.byteLength}`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riff = readAscii(view, 0, 4);
  const wave = readAscii(view, 8, 4);
  if (riff !== 'RIFF' || wave !== 'WAVE') {
    throw new Error(`Invalid WAV header: expected RIFF/WAVE, got ${riff}/${wave}`);
  }

  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let foundFmt = false;
  let dataOffset = -1;
  let dataSize = 0;

  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const chunkId = readAscii(view, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const bodyOffset = offset + 8;

    if (bodyOffset + chunkSize > bytes.byteLength && chunkId !== 'data') {
      throw new Error(`Invalid WAV chunk "${chunkId}": size exceeds buffer bounds`);
    }

    if (chunkId === 'fmt ') {
      if (chunkSize < 16) {
        throw new Error(`Invalid WAV fmt chunk size: ${chunkSize}`);
      }
      audioFormat = view.getUint16(bodyOffset, true);
      channels = view.getUint16(bodyOffset + 2, true);
      sampleRate = view.getUint32(bodyOffset + 4, true);
      bitsPerSample = view.getUint16(bodyOffset + 14, true);

      if (audioFormat === WAVE_FORMAT_EXTENSIBLE && chunkSize >= 40) {
        const subFormat = view.getUint16(bodyOffset + 24, true);
        audioFormat = subFormat;
      }
      foundFmt = true;
    } else if (chunkId === 'data') {
      dataOffset = bodyOffset;
      dataSize = Math.min(chunkSize, bytes.byteLength - bodyOffset);
      break;
    }

    // Chunks are word-aligned (padded to even byte boundaries)
    const paddedSize = chunkSize + (chunkSize % 2);
    offset = bodyOffset + paddedSize;
  }

  if (!foundFmt) {
    throw new Error('Invalid WAV file: missing fmt chunk');
  }
  if (dataOffset < 0) {
    throw new Error('Invalid WAV file: missing data chunk');
  }
  if (channels <= 0 || sampleRate <= 0) {
    throw new Error(`Invalid WAV format metadata: channels=${channels}, sampleRate=${sampleRate}`);
  }
  if (audioFormat !== WAVE_FORMAT_PCM && audioFormat !== WAVE_FORMAT_IEEE_FLOAT) {
    throw new Error(`Unsupported WAV audio format code: ${audioFormat}`);
  }

  const bytesPerSample = bitsPerSample / 8;
  if (!Number.isInteger(bytesPerSample) || bytesPerSample <= 0) {
    throw new Error(`Unsupported bitsPerSample: ${bitsPerSample}`);
  }

  const frameSize = bytesPerSample * channels;
  const numFrames = Math.floor(dataSize / frameSize);
  const mono = new Float32Array(numFrames);

  for (let frame = 0; frame < numFrames; frame++) {
    let sum = 0;
    const frameBase = dataOffset + frame * frameSize;

    for (let ch = 0; ch < channels; ch++) {
      const pos = frameBase + ch * bytesPerSample;
      let sample = 0;

      if (audioFormat === WAVE_FORMAT_IEEE_FLOAT) {
        if (bitsPerSample === 32) {
          sample = view.getFloat32(pos, true);
        } else if (bitsPerSample === 64) {
          sample = view.getFloat64(pos, true);
        } else {
          throw new Error(`Unsupported IEEE float bit depth: ${bitsPerSample}`);
        }
      } else {
        switch (bitsPerSample) {
          case 8:
            // 8-bit PCM WAV is unsigned [0, 255]
            sample = (view.getUint8(pos) - 128) / 128;
            break;
          case 16:
            sample = view.getInt16(pos, true) / 32768;
            break;
          case 24: {
            const b0 = view.getUint8(pos);
            const b1 = view.getUint8(pos + 1);
            const b2 = view.getUint8(pos + 2);
            let val = b0 | (b1 << 8) | (b2 << 16);
            if (val & 0x800000) {
              val |= ~0xffffff;
            }
            sample = val / 8388608;
            break;
          }
          case 32:
            sample = view.getInt32(pos, true) / 2147483648;
            break;
          default:
            throw new Error(`Unsupported PCM bit depth: ${bitsPerSample}`);
        }
      }

      if (!Number.isFinite(sample)) {
        sample = 0;
      }
      sum += Math.max(-1, Math.min(1, sample));
    }

    mono[frame] = sum / channels;
  }

  return {
    samples: mono,
    sampleRate,
    channels,
    bitsPerSample,
    audioFormat,
  };
}

/**
 * Encode mono Float32Array samples into a 16-bit signed PCM RIFF/WAVE Buffer.
 */
export function encodeWav(samples: Float32Array, sampleRate = 16000): Buffer {
  const numChannels = 1;
  const bitsPerSample = 16;
  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = samples.length * bytesPerSample;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16); // PCM fmt chunk size
  buffer.writeUInt16LE(WAVE_FORMAT_PCM, 20);
  buffer.writeUInt16LE(numChannels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(byteRate, 28);
  buffer.writeUInt16LE(blockAlign, 32);
  buffer.writeUInt16LE(bitsPerSample, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i] ?? 0));
    const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    buffer.writeInt16LE(Math.max(-32768, Math.min(32767, int16)), 44 + i * 2);
  }

  return buffer;
}
