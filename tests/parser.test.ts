import { describe, expect, it } from 'vitest';
import { parseSpokenMove } from '../src/index.js';

describe('parseSpokenMove - SAN & direct notation', () => {
  const sanCases: Array<[string, Partial<ReturnType<typeof parseSpokenMove>>]> = [
    ['e4', { kind: 'move', piece: 'p', toSquare: 'e4', sanCandidate: 'e4' }],
    ['d5', { kind: 'move', piece: 'p', toSquare: 'd5', sanCandidate: 'd5' }],
    ['Nf3', { kind: 'move', piece: 'n', toSquare: 'f3', sanCandidate: 'Nf3' }],
    ['Nc6', { kind: 'move', piece: 'n', toSquare: 'c6', sanCandidate: 'Nc6' }],
    ['Bb5', { kind: 'move', piece: 'b', toSquare: 'b5', sanCandidate: 'Bb5' }],
    ['Bxc6', { kind: 'move', piece: 'b', toSquare: 'c6', isCapture: true, sanCandidate: 'Bxc6' }],
    ['exd5', { kind: 'move', piece: 'p', fromFile: 'e', toSquare: 'd5', isCapture: true, sanCandidate: 'exd5' }],
    ['bxc6', { kind: 'move', piece: 'p', fromFile: 'b', toSquare: 'c6', isCapture: true, sanCandidate: 'bxc6' }],
    ['b4', { kind: 'move', piece: 'p', toSquare: 'b4', sanCandidate: 'b4' }],
    ['Nbd2', { kind: 'move', piece: 'n', fromFile: 'b', toSquare: 'd2', sanCandidate: 'Nbd2' }],
    ['R1e2', { kind: 'move', piece: 'r', fromRank: '1', toSquare: 'e2', sanCandidate: 'R1e2' }],
    ['Rae1', { kind: 'move', piece: 'r', fromFile: 'a', toSquare: 'e1', sanCandidate: 'Rae1' }],
    ['Qh4e1#', { kind: 'move', piece: 'q', fromSquare: 'h4', toSquare: 'e1', isMateMentioned: true }],
    ['e8=Q+', { kind: 'move', piece: 'p', toSquare: 'e8', promotion: 'q', isCheckMentioned: true, sanCandidate: 'e8=Q' }],
    ['exd8=N', { kind: 'move', piece: 'p', fromFile: 'e', toSquare: 'd8', isCapture: true, promotion: 'n', sanCandidate: 'exd8=N' }],
    ['O-O', { kind: 'castle-kingside', sanCandidate: 'O-O' }],
    ['O-O-O', { kind: 'castle-queenside', sanCandidate: 'O-O-O' }],
    ['0-0', { kind: 'castle-kingside', sanCandidate: 'O-O' }],
    ['0-0-0', { kind: 'castle-queenside', sanCandidate: 'O-O-O' }],
  ];

  it.each(sanCases)('parses SAN "%s"', (input, expected) => {
    const parsed = parseSpokenMove(input);
    expect(parsed).toMatchObject(expected);
  });

  it('handles Whisper leading-capital pawn moves and trailing punctuation', () => {
    expect(parseSpokenMove('E4.')).toMatchObject({ kind: 'move', piece: 'p', toSquare: 'e4', sanCandidate: 'e4' });
    expect(parseSpokenMove('B4.')).toMatchObject({ kind: 'move', piece: 'p', toSquare: 'b4', sanCandidate: 'b4' });
    expect(parseSpokenMove('Nf3.')).toMatchObject({ kind: 'move', piece: 'n', toSquare: 'f3', sanCandidate: 'Nf3' });
    expect(parseSpokenMove('knight F. three')).toMatchObject({ kind: 'move', piece: 'n', toSquare: 'f3', sanCandidate: 'Nf3' });
    expect(parseSpokenMove('Be4!')).toMatchObject({ kind: 'move', piece: 'b', toSquare: 'e4', sanCandidate: 'Be4' });
    expect(parseSpokenMove('Bxc6?')).toMatchObject({ kind: 'move', piece: 'b', toSquare: 'c6', isCapture: true });
    expect(parseSpokenMove('bxc6')).toMatchObject({ kind: 'move', piece: 'p', fromFile: 'b', toSquare: 'c6', isCapture: true });
  });
});

describe('parseSpokenMove - natural spoken English, NATO phonetic, and ASR homophones', () => {
  const spokenCases: Array<[string, Partial<ReturnType<typeof parseSpokenMove>>]> = [
    ['e 4', { kind: 'move', piece: 'p', toSquare: 'e4', sanCandidate: 'e4' }],
    ['pawn to e4', { kind: 'move', piece: 'p', toSquare: 'e4', sanCandidate: 'e4' }],
    ['pawn e four', { kind: 'move', piece: 'p', toSquare: 'e4', sanCandidate: 'e4' }],
    ['knight f 3', { kind: 'move', piece: 'n', toSquare: 'f3', sanCandidate: 'Nf3' }],
    ['knight to f3', { kind: 'move', piece: 'n', toSquare: 'f3', sanCandidate: 'Nf3' }],
    ['night to f free', { kind: 'move', piece: 'n', toSquare: 'f3', sanCandidate: 'Nf3' }],
    ['horse f tree', { kind: 'move', piece: 'n', toSquare: 'f3', sanCandidate: 'Nf3' }],
    ['bishop takes c 6', { kind: 'move', piece: 'b', toSquare: 'c6', isCapture: true, sanCandidate: 'Bxc6' }],
    ['bishop captures charlie six', { kind: 'move', piece: 'b', toSquare: 'c6', isCapture: true, sanCandidate: 'Bxc6' }],
    ['e takes d 5', { kind: 'move', piece: 'p', fromFile: 'e', toSquare: 'd5', isCapture: true, sanCandidate: 'exd5' }],
    ['echo four', { kind: 'move', piece: 'p', toSquare: 'e4', sanCandidate: 'e4' }],
    ['knight foxtrot three', { kind: 'move', piece: 'n', toSquare: 'f3', sanCandidate: 'Nf3' }],
    ['bravo takes charlie six', { kind: 'move', piece: 'p', fromFile: 'b', toSquare: 'c6', isCapture: true, sanCandidate: 'bxc6' }],
    ['see five', { kind: 'move', piece: 'p', toSquare: 'c5', sanCandidate: 'c5' }],
    ['e for', { kind: 'move', piece: 'p', toSquare: 'e4', sanCandidate: 'e4' }],
    ['rook takes a ate', { kind: 'move', piece: 'r', toSquare: 'a8', isCapture: true, sanCandidate: 'Rxa8' }],
    ['queen takes f7 checkmate', { kind: 'move', piece: 'q', toSquare: 'f7', isCapture: true, isMateMentioned: true, sanCandidate: 'Qxf7' }],
    ['bishop b5 check', { kind: 'move', piece: 'b', toSquare: 'b5', isCheckMentioned: true, sanCandidate: 'Bb5' }],
    // Contextual "to" vs rank "2"
    ['e to', { kind: 'move', piece: 'p', toSquare: 'e2', sanCandidate: 'e2' }],
    ['pawn to e to', { kind: 'move', piece: 'p', toSquare: 'e2', sanCandidate: 'e2' }],
    ['knight to c2', { kind: 'move', piece: 'n', toSquare: 'c2', sanCandidate: 'Nc2' }],
    ['knight to c to', { kind: 'move', piece: 'n', toSquare: 'c2', sanCandidate: 'Nc2' }],
    ['e2 to e4', { kind: 'uci', fromSquare: 'e2', toSquare: 'e4' }],
    ['e 2 to e 4', { kind: 'uci', fromSquare: 'e2', toSquare: 'e4' }],
    ['g1 f3', { kind: 'uci', fromSquare: 'g1', toSquare: 'f3' }],
    // Castling
    ['castle kingside', { kind: 'castle-kingside', sanCandidate: 'O-O' }],
    ['king side castle', { kind: 'castle-kingside', sanCandidate: 'O-O' }],
    ['castle short', { kind: 'castle-kingside', sanCandidate: 'O-O' }],
    ['short castle', { kind: 'castle-kingside', sanCandidate: 'O-O' }],
    ['oh oh', { kind: 'castle-kingside', sanCandidate: 'O-O' }],
    ['castle queenside', { kind: 'castle-queenside', sanCandidate: 'O-O-O' }],
    ['queen side castle', { kind: 'castle-queenside', sanCandidate: 'O-O-O' }],
    ['long castle', { kind: 'castle-queenside', sanCandidate: 'O-O-O' }],
    ['oh oh oh', { kind: 'castle-queenside', sanCandidate: 'O-O-O' }],
    ['castle', { kind: 'castle-unspecified' }],
    ['castles', { kind: 'castle-unspecified' }],
    // Promotions
    ['e8 queen', { kind: 'move', piece: 'p', toSquare: 'e8', promotion: 'q', sanCandidate: 'e8=Q' }],
    ['e 8 equals queen', { kind: 'move', piece: 'p', toSquare: 'e8', promotion: 'q', sanCandidate: 'e8=Q' }],
    ['e8 promotes to knight', { kind: 'move', piece: 'p', toSquare: 'e8', promotion: 'n', sanCandidate: 'e8=N' }],
    ['pawn to a1 becomes rook', { kind: 'move', piece: 'p', toSquare: 'a1', promotion: 'r', sanCandidate: 'a1=R' }],
    ['e takes d 8 promotes to bishop', { kind: 'move', piece: 'p', fromFile: 'e', toSquare: 'd8', isCapture: true, promotion: 'b', sanCandidate: 'exd8=B' }],
    ['e7 to e8 queen', { kind: 'uci', fromSquare: 'e7', toSquare: 'e8', promotion: 'q' }],
    // Disambiguation
    ['rook a to d1', { kind: 'move', piece: 'r', fromFile: 'a', toSquare: 'd1', sanCandidate: 'Rad1' }],
    ['rook a d 1', { kind: 'move', piece: 'r', fromFile: 'a', toSquare: 'd1', sanCandidate: 'Rad1' }],
    ['rook 1 to e2', { kind: 'move', piece: 'r', fromRank: '1', toSquare: 'e2', sanCandidate: 'R1e2' }],
    ['knight b d 2', { kind: 'move', piece: 'n', fromFile: 'b', toSquare: 'd2', sanCandidate: 'Nbd2' }],
    ['knight from b to d 2', { kind: 'move', piece: 'n', fromFile: 'b', toSquare: 'd2', sanCandidate: 'Nbd2' }],
    ['knight b takes d 2', { kind: 'move', piece: 'n', fromFile: 'b', toSquare: 'd2', isCapture: true, sanCandidate: 'Nbxd2' }],
    ['queen h4 to e1', { kind: 'move', piece: 'q', fromSquare: 'h4', toSquare: 'e1', sanCandidate: 'Qh4e1' }],
    // Real-mic Whisper / ASR quirks
    ['E-4', { kind: 'move', piece: 'p', toSquare: 'e4', sanCandidate: 'e4' }],
    ['pawn to e-4', { kind: 'move', piece: 'p', toSquare: 'e4', sanCandidate: 'e4' }],
    ['knight f-3', { kind: 'move', piece: 'n', toSquare: 'f3', sanCandidate: 'Nf3' }],
    ['pawn two E. four', { kind: 'move', piece: 'p', toSquare: 'e4', sanCandidate: 'e4' }],
    ['upon e 4', { kind: 'move', piece: 'p', toSquare: 'e4', sanCandidate: 'e4' }],
    ['I play e 4', { kind: 'move', piece: 'p', toSquare: 'e4', sanCandidate: 'e4' }],
    ['before', { kind: 'move', piece: 'p', toSquare: 'b4', sanCandidate: 'b4' }],
    ['so knight to f3', { kind: 'move', piece: 'n', toSquare: 'f3', sanCandidate: 'Nf3' }],
  ];

  it.each(spokenCases)('parses spoken "%s"', (input, expected) => {
    const parsed = parseSpokenMove(input);
    expect(parsed).toMatchObject(expected);
  });

  it('returns unknown for empty, non-chess, or garbage inputs', () => {
    for (const garbage of ['', '   ', 'hello world', 'what time is it', 'z9', 'bishop z9', 'knight 99']) {
      expect(parseSpokenMove(garbage).kind).toBe('unknown');
    }
  });
});
