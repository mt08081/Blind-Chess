import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import { chooseOpponentMove, formatMoveForSpeech } from '../src/index.js';

describe('chooseOpponentMove', () => {
  it('finds an immediate mate-in-1 across difficulties', () => {
    // White to move: Qxf7# or Qh7#? Put Black king on h8, Black pawns on g7/h7, White queen on f3 and rook on f1?
    // Simple mate-in-1: White Queen on d1, Bishop on c4, Black King on e8? Wait: Scholar's mate position!
    const scholarsFen = 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
    for (const diff of ['casual', 'club', 'tactician'] as const) {
      const move = chooseOpponentMove(scholarsFen, diff);
      expect(move).not.toBeNull();
      expect(move?.san).toBe('Qxf7#');
    }
  });

  it('captures an undefended hanging queen', () => {
    // Black queen hanging on d5, White rook on d1 can capture Rxd5 cleanly
    const hangingQueenFen = '4k3/8/8/3q4/8/8/8/3RK3 w - - 0 1';
    const move = chooseOpponentMove(hangingQueenFen, 'club');
    expect(move).not.toBeNull();
    expect(move?.san).toBe('Rxd5');
  });

  it('returns legal moves from the starting position for all difficulty levels', () => {
    const startFen = new Chess().fen();
    for (const diff of ['casual', 'club', 'tactician'] as const) {
      const move = chooseOpponentMove(startFen, diff);
      expect(move).not.toBeNull();
      const chess = new Chess(startFen);
      const played = chess.move({ from: move!.from, to: move!.to, promotion: move!.promotion });
      expect(played.san).toBe(move!.san);
    }
  });

  it('returns null when the game is already over', () => {
    const checkmateFen = 'r1bqkb1r/pppp1Qpp/2n2n2/4p3/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 0 4';
    expect(chooseOpponentMove(checkmateFen, 'club')).toBeNull();
  });
});

describe('formatMoveForSpeech', () => {
  it('formats standard moves, captures, castling, promotions, and mate cleanly', () => {
    expect(formatMoveForSpeech('e4', 'w')).toBe('White plays e 4');
    expect(formatMoveForSpeech('Nf3', 'w')).toBe('White plays Knight to f 3');
    expect(formatMoveForSpeech('Bxc6', 'b')).toBe('Black plays Bishop takes c 6');
    expect(formatMoveForSpeech('exd5', 'w')).toBe('White plays e takes d 5');
    expect(formatMoveForSpeech('O-O', 'w')).toBe('White castles kingside');
    expect(formatMoveForSpeech('O-O-O+', 'b')).toBe('Black castles queenside, check');
    expect(formatMoveForSpeech('e8=Q+', 'w')).toBe('White plays e 8, promotes to Queen, check');
    expect(formatMoveForSpeech('Qxf7#', 'w')).toBe('White plays Queen takes f 7, checkmate');
  });
});
