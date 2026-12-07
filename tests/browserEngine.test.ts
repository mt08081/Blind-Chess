import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeWav } from '../src/index.js';
import { BrowserGameEngine, type StorageLike } from '../src/web/browserGameEngine.js';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

describe('BrowserGameEngine (static browser mode)', () => {
  it('handles text moves, AI replies, undo, and Black opening', () => {
    const engine = new BrowserGameEngine();
    expect(engine.getState(true).turn).toBe('w');

    const res = engine.submitText('e four', true);
    expect(res.resolution.status).toBe('matched');
    expect(res.resolution.move?.san).toBe('e4');
    expect(res.aiMove).toBeDefined();
    expect(res.state.history).toHaveLength(2);
    expect(res.state.turn).toBe('w');

    const undone = engine.undo(true);
    expect(undone.state.history).toHaveLength(0);
    expect(undone.state.turn).toBe('w');

    const asBlack = engine.newGame({ mode: 'ai', difficulty: 'casual', playerColor: 'b' }, true);
    expect(asBlack.aiMove).toBeDefined();
    expect(asBlack.state.history).toHaveLength(1);
    expect(asBlack.state.turn).toBe('b');
  });

  it('supports ambiguity candidate selection in solo mode', () => {
    const engine = new BrowserGameEngine();
    engine.newGame({ mode: 'solo' }, true);

    for (const san of ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'd3', 'd6', 'Nc3', 'Nf6', 'Be3', 'Be6', 'Qd2', 'Qd7']) {
      engine.submitText(san, true);
    }

    const ambig = engine.submitText('castle', true);
    expect(ambig.resolution.status).toBe('ambiguous');
    expect(ambig.resolution.candidates?.map((c) => c.san)).toEqual(['O-O', 'O-O-O']);

    const resolved = engine.submitCandidate('e1g1', true);
    expect(resolved.resolution.status).toBe('matched');
    expect(resolved.resolution.move?.san).toBe('O-O');
  });

  it('short-circuits silent audio without invoking ASR', async () => {
    const engine = new BrowserGameEngine();
    let called = false;
    const res = await engine.submitAudioSamples(new Float32Array(16000), 16000, async () => {
      called = true;
      return { text: 'e4', engine: 'mock', durationMs: 1 };
    });

    expect(called).toBe(false);
    expect(res.resolution.status).toBe('silent');
  });

  it('preprocesses real WAV samples and applies ASR result + AI reply', async () => {
    const engine = new BrowserGameEngine();
    const rawWav = await fs.readFile(path.resolve(process.cwd(), 'tests/fixtures/audio/nf3.wav'));
    const decoded = decodeWav(rawWav);

    const res = await engine.submitAudioSamples(
      decoded.samples,
      decoded.sampleRate,
      async (samples16k) => {
        expect(samples16k.length).toBeGreaterThan(1000);
        return { text: 'knight F. three', engine: 'mock-worker', durationMs: 42 };
      },
    );

    expect(res.resolution.status).toBe('matched');
    expect(res.resolution.move?.san).toBe('Nf3');
    expect(res.aiMove).toBeDefined();
    expect(res.state.history).toHaveLength(2);
  });

  it('persists and restores game state from storage', () => {
    const storage = createMemoryStorage();
    const engine1 = new BrowserGameEngine({ storage });
    engine1.newGame({ mode: 'solo' }, true);
    engine1.submitText('d4', true);
    engine1.submitText('d5', true);

    const engine2 = new BrowserGameEngine({ storage });
    const restored = engine2.getState(true);
    expect(restored.history).toHaveLength(2);
    expect(restored.history.map((h) => h.san)).toEqual(['d4', 'd5']);
    expect(restored.mode).toBe('solo');
  });
});
