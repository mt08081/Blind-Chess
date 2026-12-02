import { describe, expect, it } from 'vitest';
import {
  SpokenChessPipeline,
  VoiceChessSession,
  encodeWav,
  type SpeechRecognizer,
} from '../src/index.js';

function createMockRecognizer(transcripts: string[]): SpeechRecognizer {
  let idx = 0;
  return {
    name: 'mock-asr',
    async transcribe() {
      const text = transcripts[idx++] ?? '';
      return { text, engine: 'mock-asr', durationMs: 5 };
    },
  };
}

describe('VoiceChessSession - multi-move games & state safety', () => {
  it('plays Scholar’s Mate end-to-end via spoken transcripts', () => {
    const pipeline = new SpokenChessPipeline({ recognizer: createMockRecognizer([]) });
    const session = new VoiceChessSession(pipeline);

    const moves = [
      { spoken: 'e 4', expectedSan: 'e4' },
      { spoken: 'echo five', expectedSan: 'e5' },
      { spoken: 'bishop to c4', expectedSan: 'Bc4' },
      { spoken: 'knight to c6', expectedSan: 'Nc6' },
      { spoken: 'queen to h5', expectedSan: 'Qh5' },
      { spoken: 'knight f6', expectedSan: 'Nf6' },
      { spoken: 'queen takes f7 checkmate', expectedSan: 'Qxf7#' },
    ];

    for (const step of moves) {
      const res = session.submitTranscript(step.spoken);
      expect(res.status).toBe('matched');
      expect(res.move?.san).toBe(step.expectedSan);
    }

    expect(session.isCheckmate).toBe(true);
    expect(session.isGameOver).toBe(true);
    expect(session.history).toHaveLength(7);
  });

  it('plays an Italian opening sequence including kingside castling and captures', () => {
    const pipeline = new SpokenChessPipeline({ recognizer: createMockRecognizer([]) });
    const session = new VoiceChessSession(pipeline);

    const sequence = [
      ['e4', 'e4'],
      ['e5', 'e5'],
      ['knight f three', 'Nf3'],
      ['knight c six', 'Nc6'],
      ['bishop c4', 'Bc4'],
      ['bishop c5', 'Bc5'],
      ['castle kingside', 'O-O'],
      ['knight f6', 'Nf6'],
      ['d4', 'd4'],
      ['e takes d4', 'exd4'],
    ] as const;

    for (const [spoken, expectedSan] of sequence) {
      const res = session.submitTranscript(spoken);
      expect(res.status).toBe('matched');
      expect(res.move?.san).toBe(expectedSan);
    }

    expect(session.history).toHaveLength(10);
    expect(session.turn).toBe('w');
  });

  it('plays audio inputs sequentially through SpokenChessPipeline and handles undo/reset', async () => {
    const recognizer = createMockRecognizer(['e 4', 'knight f 6', 'e 5']);
    const pipeline = new SpokenChessPipeline({ recognizer });
    const session = new VoiceChessSession(pipeline);

    // Non-silent dummy tone WAV (recognizer is mocked)
    const tone = new Float32Array(4000);
    for (let i = 0; i < tone.length; i++) {
      tone[i] = 0.4 * Math.sin((2 * Math.PI * 300 * i) / 16000);
    }
    const wav = encodeWav(tone, 16000);

    const r1 = await session.submitAudio(wav);
    expect(r1.status).toBe('matched');
    expect(r1.move?.san).toBe('e4');

    const fenAfterE4 = session.fen;

    // Submit silent audio -> should return silent and NOT advance turn or call recognizer
    const silentWav = encodeWav(new Float32Array(8000), 16000);
    const rSilent = await session.submitAudio(silentWav);
    expect(rSilent.status).toBe('silent');
    expect(session.fen).toBe(fenAfterE4);

    // Illegal/unparseable transcript must not mutate board
    const rIllegal = session.submitTranscript('castle kingside');
    expect(rIllegal.status).toBe('illegal');
    expect(session.fen).toBe(fenAfterE4);

    // Undo and reset
    const undone = session.undo();
    expect(undone?.san).toBe('e4');
    expect(session.history).toHaveLength(0);
    session.reset();
    expect(session.turn).toBe('w');
  });

  it('plays en passant and pawn promotion moves inside a voice session', () => {
    const pipeline = new SpokenChessPipeline({ recognizer: createMockRecognizer([]) });
    // White pawn on e5, Black pawn on d7; White also has pawn on a7 ready to promote
    const session = new VoiceChessSession(pipeline, '7k/P2p4/8/4P3/8/8/8/4K3 w - - 0 1');

    // Move 1: a8 queen (promotion)
    const rPromo = session.submitTranscript('a 8 queen');
    expect(rPromo.status).toBe('matched');
    expect(rPromo.move?.san).toBe('a8=Q+');

    // Black forced king move: Kg7
    const rKing = session.submitTranscript('king g7');
    expect(rKing.status).toBe('matched');
    expect(rKing.move?.san).toBe('Kg7');

    // Verify undo restores turn properly, then test en passant on a fresh FEN
    session.reset('rnbqkbnr/pppppppp/8/4P3/8/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2');
    const rBlack = session.submitTranscript('d5');
    expect(rBlack.status).toBe('matched');
    const rEp = session.submitTranscript('e takes d6');
    expect(rEp.status).toBe('matched');
    expect(rEp.move?.san).toBe('exd6');
    expect(rEp.move?.flags).toContain('e');
  });
});
