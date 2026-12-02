import { describe, expect, it } from 'vitest';
import { resolveSpokenMove } from '../src/index.js';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('resolveSpokenMove - openings, captures, en passant, castling', () => {
  it('resolves exact SAN and Whisper-capitalized opening moves', () => {
    const r1 = resolveSpokenMove('e4', START_FEN);
    expect(r1.status).toBe('matched');
    expect(r1.matchType).toBe('exact-san');
    expect(r1.confidence).toBe(1);
    expect(r1.move?.san).toBe('e4');
    expect(r1.move?.uci).toBe('e2e4');

    const r2 = resolveSpokenMove('E4.', START_FEN);
    expect(r2.status).toBe('matched');
    expect(r2.matchType).toBe('exact-san');
    expect(r2.move?.san).toBe('e4');

    const r3 = resolveSpokenMove('B4', START_FEN);
    expect(r3.status).toBe('matched');
    expect(r3.matchType).toBe('exact-san');
    expect(r3.move?.san).toBe('b4');
  });

  it('resolves spoken English opening moves as structured matches', () => {
    const r1 = resolveSpokenMove('knight F. three', START_FEN);
    expect(r1.status).toBe('matched');
    expect(r1.matchType).toBe('structured');
    expect(r1.confidence).toBe(0.95);
    expect(r1.move?.san).toBe('Nf3');
    expect(r1.move?.uci).toBe('g1f3');

    const r2 = resolveSpokenMove('pawn to delta four', START_FEN);
    expect(r2.status).toBe('matched');
    expect(r2.move?.san).toBe('d4');
  });

  it('resolves captures even when speaker omits "takes" (e.g. "bishop c6")', () => {
    // Ruy Lopez after 1.e4 e5 2.Nf3 Nc6 3.Bb5 a6
    const ruyFen = 'r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4';
    const rTakes = resolveSpokenMove('bishop takes c6', ruyFen);
    expect(rTakes.status).toBe('matched');
    expect(rTakes.move?.san).toBe('Bxc6');

    const rOmitted = resolveSpokenMove('bishop c6', ruyFen);
    expect(rOmitted.status).toBe('matched');
    expect(rOmitted.move?.san).toBe('Bxc6');
  });

  it('rejects "takes" when target square move is not a capture', () => {
    const r = resolveSpokenMove('knight takes f3', START_FEN);
    expect(r.status).toBe('illegal');
  });

  it('resolves en passant captures accurately', () => {
    // White pawn on e5, Black just played d7-d5 (en passant target d6)
    const epFen = 'rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 3';
    const r = resolveSpokenMove('e takes d6', epFen);
    expect(r.status).toBe('matched');
    expect(r.move?.san).toBe('exd6');
    expect(r.move?.uci).toBe('e5d6');
    expect(r.move?.flags).toContain('e');
  });

  it('handles kingside, queenside, and unspecified castling', () => {
    // Both castling sides legal for White
    const bothCastleFen = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
    expect(resolveSpokenMove('castle kingside', bothCastleFen).move?.san).toBe('O-O');
    expect(resolveSpokenMove('castle queenside', bothCastleFen).move?.san).toBe('O-O-O');

    const ambig = resolveSpokenMove('castle', bothCastleFen);
    expect(ambig.status).toBe('ambiguous');
    expect(ambig.candidates?.map((c) => c.san)).toEqual(['O-O', 'O-O-O']);

    // Only kingside legal for White
    const onlyKingsideFen = 'r3k2r/8/8/8/8/8/8/R3K2R w Kkq - 0 1';
    const onlyK = resolveSpokenMove('castle', onlyKingsideFen);
    expect(onlyK.status).toBe('matched');
    expect(onlyK.move?.san).toBe('O-O');

    // Castling illegal on starting board
    expect(resolveSpokenMove('castle kingside', START_FEN).status).toBe('illegal');
    expect(resolveSpokenMove('castle', START_FEN).status).toBe('illegal');
  });
});

describe('resolveSpokenMove - disambiguation, pins, promotions, and UCI', () => {
  it('resolves file and rank disambiguation and reports ambiguity when omitted', () => {
    // Two white rooks on a1 and f1, both can reach d1
    const twoRooksSameRank = '4k3/8/8/8/8/8/8/R4R1K w - - 0 1';
    const ambig = resolveSpokenMove('rook d1', twoRooksSameRank);
    expect(ambig.status).toBe('ambiguous');
    expect(ambig.candidates?.map((c) => c.san).sort()).toEqual(['Rad1', 'Rfd1']);

    const rad1 = resolveSpokenMove('rook a d 1', twoRooksSameRank);
    expect(rad1.status).toBe('matched');
    expect(rad1.move?.san).toBe('Rad1');

    // Two white rooks on e1 and e6, both can reach e3 (Black king safely on a8)
    const twoRooksSameFile = 'k7/8/4R3/8/8/8/8/4R2K w - - 0 1';
    const r1e3 = resolveSpokenMove('rook 1 to e3', twoRooksSameFile);
    expect(r1e3.status).toBe('matched');
    expect(r1e3.move?.san).toBe('R1e3');
  });

  it('auto-resolves when one of two knights is pinned to the king', () => {
    // White king on e1, white knight on e2 (pinned by Black rook on e8), second white knight on g1; both "look" at f3, only Ng1-f3 is legal!
    const pinnedFen = '4r2k/8/8/8/8/8/4N3/4K1N1 w - - 0 1';
    const r = resolveSpokenMove('knight f3', pinnedFen);
    expect(r.status).toBe('matched');
    expect(r.move?.san).toBe('Nf3');
    expect(r.move?.from).toBe('g1');
  });

  it('handles promotions, underpromotions, and missing promotion piece ambiguity', () => {
    const promoFen = '7k/4P3/8/8/8/8/8/4K3 w - - 0 1';
    const q = resolveSpokenMove('e 8 queen', promoFen);
    expect(q.status).toBe('matched');
    expect(q.move?.san).toBe('e8=Q+');
    expect(q.move?.promotion).toBe('q');

    const n = resolveSpokenMove('e8 promotes to knight', promoFen);
    expect(n.status).toBe('matched');
    expect(n.move?.san).toBe('e8=N');
    expect(n.move?.promotion).toBe('n');

    const missingPromo = resolveSpokenMove('e8', promoFen);
    expect(missingPromo.status).toBe('ambiguous');
    expect(missingPromo.candidates?.length).toBe(4);
    expect(missingPromo.candidates?.map((c) => c.promotion).sort()).toEqual(['b', 'n', 'q', 'r']);
  });

  it('resolves UCI / from-to coordinate moves', () => {
    const r1 = resolveSpokenMove('e2 to e4', START_FEN);
    expect(r1.status).toBe('matched');
    expect(r1.matchType).toBe('uci');
    expect(r1.move?.san).toBe('e4');

    const r2 = resolveSpokenMove('g1 f3', START_FEN);
    expect(r2.status).toBe('matched');
    expect(r2.matchType).toBe('uci');
    expect(r2.move?.san).toBe('Nf3');
  });
});

describe('resolveSpokenMove - phonetic fuzzy fallback & guardrails', () => {
  it('recovers Bishop "Bxc6" vs b-pawn "bxc6" case confusion when only one is legal', () => {
    // Position where only b-pawn bxc6 is legal (no bishop can take c6)
    const pawnCaptureFen = 'rnbqkbnr/pp1ppppp/2p5/1P6/8/8/P1PPPPPP/RNBQKBNR w KQkq - 0 2';
    const r = resolveSpokenMove('Bxc6', pawnCaptureFen);
    expect(r.status).toBe('matched');
    expect(r.matchType).toBe('fuzzy');
    expect(r.move?.san).toBe('bxc6');
  });

  it('recovers single unique phonetic confusion when margin is clear', () => {
    // White knight on g1, White pawn on e4 blocking e-file; only Nf3? Wait: in start pos, g1 knight can go to f3 or h3.
    // Use position where only Bh5 is legal on the h/a axis, e.g. bishop on d1 can go to h5 while a5 is blocked.
    const fen = '4k3/8/8/p7/8/8/2P1P3/3B2K1 w - - 0 1';
    // Suppose ASR heard "bishop a5" instead of "bishop h5" (Wait: d1->a4 is legal, d1->h5 is legal).
    // Instead test rank confusion 2 vs 3 where only one rank is legal: White rook on a1, pawns on a3/b2 -> Ra2 is legal, Ra3 is illegal.
    const rankFen = '4k3/8/8/8/8/P7/1P6/R3K3 w - - 0 1';
    const r = resolveSpokenMove('rook a3', rankFen);
    expect(r.status).toBe('matched');
    expect(r.matchType).toBe('fuzzy');
    expect(r.move?.san).toBe('Ra2');
  });

  it('refuses to guess when multiple legal moves are phonetically tied (ambiguous guardrail)', () => {
    // Start position: e4, d4, c4, b4, g4 are ALL legal pawn moves in rhyming cluster {b,c,d,e,g}.
    // If ASR outputs something in the cluster that isn't legal (Wait: those ARE legal, so test a position where c4 is blocked and b4/d4/e4 are all legal!).
    // White pawns on b2, d2, e2; c2 pawn already on c4 so "c4" is illegal while b4, d4, e4 are tied at distance 0.35!
    const tieFen = 'rnbqkbnr/pppppppp/8/8/2P5/8/PP1PPPPP/RNBQKBNR w KQkq - 0 1';
    const r = resolveSpokenMove('c4', tieFen);
    expect(r.status).toBe('ambiguous');
    expect(r.candidates?.map((c) => c.san)).toEqual(expect.arrayContaining(['b4', 'd4', 'e4']));
  });

  it('separates illegal moves from unparseable speech', () => {
    const illegal = resolveSpokenMove('knight f6', START_FEN);
    expect(illegal.status).toBe('illegal');

    const unparseable = resolveSpokenMove('hello computer', START_FEN);
    expect(unparseable.status).toBe('unparseable');

    const empty = resolveSpokenMove('   ', START_FEN);
    expect(empty.status).toBe('unparseable');
  });
});
