import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  SpokenChessPipeline,
  WhisperChessRecognizer,
  decodeWav,
  encodeWav,
} from '../src/index.js';

const AUDIO_DIR = path.resolve(process.cwd(), 'tests/fixtures/audio');

interface AudioTestCase {
  file: string;
  fen: string;
  expectedSan: string;
  expectedUci: string;
}

const CASES: AudioTestCase[] = [
  {
    file: 'e4.wav',
    fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    expectedSan: 'e4',
    expectedUci: 'e2e4',
  },
  {
    file: 'd4.wav',
    fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    expectedSan: 'd4',
    expectedUci: 'd2d4',
  },
  {
    file: 'nf3.wav',
    fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    expectedSan: 'Nf3',
    expectedUci: 'g1f3',
  },
  {
    file: 'nc6.wav',
    fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
    expectedSan: 'Nc6',
    expectedUci: 'b8c6',
  },
  {
    file: 'bb5.wav',
    fen: 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3',
    expectedSan: 'Bb5',
    expectedUci: 'f1b5',
  },
  {
    file: 'bxc6.wav',
    fen: 'r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4',
    expectedSan: 'Bxc6',
    expectedUci: 'b5c6',
  },
  {
    file: 'exd5.wav',
    fen: 'rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
    expectedSan: 'exd5',
    expectedUci: 'e4d5',
  },
  {
    file: 'castle-kingside.wav',
    fen: 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4',
    expectedSan: 'O-O',
    expectedUci: 'e1g1',
  },
  {
    file: 'castle-queenside.wav',
    fen: 'r3kbnr/pppqpppp/2n5/3p1b2/3P1B2/2N5/PPPQPPPP/R3KBNR w KQkq - 4 5',
    expectedSan: 'O-O-O',
    expectedUci: 'e1c1',
  },
  {
    file: 'e8-queen.wav',
    fen: '7k/4P3/8/8/8/8/8/4K3 w - - 0 1',
    expectedSan: 'e8=Q+',
    expectedUci: 'e7e8q',
  },
  {
    file: 'rad1.wav',
    fen: '4k3/8/8/8/8/8/8/R4R1K w - - 0 1',
    expectedSan: 'Rad1',
    expectedUci: 'a1d1',
  },
];

describe('SpokenChessPipeline - offline whisper-chess-tiny integration', () => {
  let recognizer: WhisperChessRecognizer;
  let pipeline: SpokenChessPipeline;

  beforeAll(async () => {
    recognizer = new WhisperChessRecognizer({
      offline: true,
      modelDir: path.resolve(process.cwd(), 'models'),
    });
    pipeline = new SpokenChessPipeline({ recognizer });
    await pipeline.warmup();
  });

  afterAll(async () => {
    await pipeline.dispose();
  });

  it.each(CASES)('recognizes and resolves $file -> $expectedSan', async ({ file, fen, expectedSan, expectedUci }) => {
    const wavPath = path.join(AUDIO_DIR, file);
    const result = await pipeline.processAudio(wavPath, fen);

    console.info(
      `[ASR] ${file} -> raw=${JSON.stringify(result.rawTranscript)} | status=${result.status} | match=${result.matchType ?? '-'} | san=${result.move?.san ?? '-'} | ${result.asr?.durationMs ?? 0}ms`,
    );

    expect(result.status).toBe('matched');
    expect(result.move?.san).toBe(expectedSan);
    expect(result.move?.uci).toBe(expectedUci);
  });

  it('short-circuits silent WAV audio without invoking ASR', async () => {
    const silentWav = encodeWav(new Float32Array(16000), 16000);
    const result = await pipeline.processAudio(silentWav);

    expect(result.status).toBe('silent');
    expect(result.rawTranscript).toBe('');
    expect(result.asr).toBeUndefined();
  });

  it('recognizes quiet e4.wav degraded with DC offset and a loud keyboard click spike', async () => {
    const rawWav = await fs.readFile(path.join(AUDIO_DIR, 'e4.wav'));
    const decoded = decodeWav(rawWav);

    // Simulate real laptop mic: 350ms pre-pad with click spike, quiet 0.06x speech, +0.025 DC offset
    const prePad = Math.round(16000 * 0.35);
    const postPad = Math.round(16000 * 0.25);
    const degraded = new Float32Array(prePad + decoded.samples.length + postPad);
    degraded.fill(0.025);

    // 10ms click spike near start
    for (let i = 0; i < 160; i++) {
      degraded[600 + i] += 0.85 * Math.sin(i * 0.9);
    }

    // Quiet speech
    for (let i = 0; i < decoded.samples.length; i++) {
      degraded[prePad + i] += decoded.samples[i] * 0.06;
    }

    const result = await pipeline.processAudio(encodeWav(degraded, 16000));
    console.info(
      `[ASR degraded e4] raw=${JSON.stringify(result.rawTranscript)} | status=${result.status} | san=${result.move?.san ?? '-'}`,
    );

    expect(result.status).toBe('matched');
    expect(result.move?.san).toBe('e4');
  });
});
