import { Chess, type Move, type PieceSymbol } from 'chess.js';
import type { PieceType, PromotionPiece, ResolvedMove } from '../types.js';

export type Difficulty = 'casual' | 'club' | 'tactician';

const PIECE_VALUES: Record<PieceSymbol, number> = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 20000,
};

// Piece-square tables from White's perspective (rank 8 at index 0 .. rank 1 at index 7)
const PAWN_PST = [
  0, 0, 0, 0, 0, 0, 0, 0,
  50, 50, 50, 50, 50, 50, 50, 50,
  10, 10, 20, 30, 30, 20, 10, 10,
  5, 5, 10, 25, 25, 10, 5, 5,
  0, 0, 0, 20, 20, 0, 0, 0,
  5, -5, -10, 0, 0, -10, -5, 5,
  5, 10, 10, -20, -20, 10, 10, 5,
  0, 0, 0, 0, 0, 0, 0, 0,
];

const KNIGHT_PST = [
  -50, -40, -30, -30, -30, -30, -40, -50,
  -40, -20, 0, 0, 0, 0, -20, -40,
  -30, 0, 10, 15, 15, 10, 0, -30,
  -30, 5, 15, 20, 20, 15, 5, -30,
  -30, 0, 15, 20, 20, 15, 0, -30,
  -30, 5, 10, 15, 15, 10, 5, -30,
  -40, -20, 0, 5, 5, 0, -20, -40,
  -50, -40, -30, -30, -30, -30, -40, -50,
];

const BISHOP_PST = [
  -20, -10, -10, -10, -10, -10, -10, -20,
  -10, 0, 0, 0, 0, 0, 0, -10,
  -10, 0, 5, 10, 10, 5, 0, -10,
  -10, 5, 5, 10, 10, 5, 5, -10,
  -10, 0, 10, 10, 10, 10, 0, -10,
  -10, 10, 10, 10, 10, 10, 10, -10,
  -10, 5, 0, 0, 0, 0, 5, -10,
  -20, -10, -10, -10, -10, -10, -10, -20,
];

const ROOK_PST = [
  0, 0, 0, 0, 0, 0, 0, 0,
  5, 10, 10, 10, 10, 10, 10, 5,
  -5, 0, 0, 0, 0, 0, 0, -5,
  -5, 0, 0, 0, 0, 0, 0, -5,
  -5, 0, 0, 0, 0, 0, 0, -5,
  -5, 0, 0, 0, 0, 0, 0, -5,
  -5, 0, 0, 0, 0, 0, 0, -5,
  0, 0, 0, 5, 5, 0, 0, 0,
];

const QUEEN_PST = [
  -20, -10, -10, -5, -5, -10, -10, -20,
  -10, 0, 0, 0, 0, 0, 0, -10,
  -10, 0, 5, 5, 5, 5, 0, -10,
  -5, 0, 5, 5, 5, 5, 0, -5,
  0, 0, 5, 5, 5, 5, 0, -5,
  -10, 5, 5, 5, 5, 5, 0, -10,
  -10, 0, 5, 0, 0, 0, 0, -10,
  -20, -10, -10, -5, -5, -10, -10, -20,
];

const KING_MID_PST = [
  -30, -40, -40, -50, -50, -40, -40, -30,
  -30, -40, -40, -50, -50, -40, -40, -30,
  -30, -40, -40, -50, -50, -40, -40, -30,
  -30, -40, -40, -50, -50, -40, -40, -30,
  -20, -30, -30, -40, -40, -30, -30, -20,
  -10, -20, -20, -20, -20, -20, -20, -10,
  20, 20, 0, 0, 0, 0, 20, 20,
  20, 30, 10, 0, 0, 10, 30, 20,
];

const PST_BY_PIECE: Record<PieceSymbol, number[]> = {
  p: PAWN_PST,
  n: KNIGHT_PST,
  b: BISHOP_PST,
  r: ROOK_PST,
  q: QUEEN_PST,
  k: KING_MID_PST,
};

function toResolvedMove(move: Move): ResolvedMove {
  return {
    san: move.san,
    uci: `${move.from}${move.to}${move.promotion ?? ''}`,
    from: move.from,
    to: move.to,
    piece: move.piece as PieceType,
    captured: move.captured ? (move.captured as PieceType) : undefined,
    promotion: move.promotion ? (move.promotion as PromotionPiece) : undefined,
    flags: move.flags,
  };
}

/**
 * Evaluate board from the perspective of `chess.turn()` (side to move).
 */
function evaluateBoard(chess: Chess): number {
  const board = chess.board();
  let whiteScore = 0;

  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const sq = board[row][col];
      if (!sq) continue;
      const pst = PST_BY_PIECE[sq.type];
      const idx = sq.color === 'w' ? row * 8 + col : (7 - row) * 8 + col;
      const value = PIECE_VALUES[sq.type] + pst[idx];
      whiteScore += sq.color === 'w' ? value : -value;
    }
  }

  return chess.turn() === 'w' ? whiteScore : -whiteScore;
}

function scoreMoveOrder(move: Move): number {
  let score = 0;
  if (move.captured) {
    score += 10 * PIECE_VALUES[move.captured] - PIECE_VALUES[move.piece];
  }
  if (move.promotion) {
    score += PIECE_VALUES[move.promotion];
  }
  if (move.san.includes('+')) {
    score += 45;
  }
  if (move.san.includes('#')) {
    score += 100000;
  }
  return score;
}

function orderedMoves(chess: Chess): Move[] {
  return chess.moves({ verbose: true }).sort((a, b) => scoreMoveOrder(b) - scoreMoveOrder(a));
}

const MATE_SCORE = 1_000_000;

function negamax(
  chess: Chess,
  depth: number,
  alpha: number,
  beta: number,
  ply: number,
): number {
  if (chess.isCheckmate()) {
    return -MATE_SCORE + ply;
  }
  if (chess.isDraw() || chess.isStalemate() || chess.isThreefoldRepetition() || chess.isInsufficientMaterial()) {
    return 0;
  }
  if (depth <= 0) {
    return evaluateBoard(chess);
  }

  const moves = orderedMoves(chess);
  if (moves.length === 0) {
    return evaluateBoard(chess);
  }

  let best = -Infinity;
  for (const move of moves) {
    chess.move(move);
    const score = -negamax(chess, depth - 1, -beta, -alpha, ply + 1);
    chess.undo();

    if (score > best) {
      best = score;
    }
    if (best > alpha) {
      alpha = best;
    }
    if (alpha >= beta) {
      break;
    }
  }

  return best;
}

/**
 * Choose a legal move for the side to move at the given difficulty.
 * Returns null if the game is already over.
 */
export function chooseOpponentMove(fen: string, difficulty: Difficulty = 'club'): ResolvedMove | null {
  const chess = new Chess(fen);
  if (chess.isGameOver()) {
    return null;
  }

  const moves = orderedMoves(chess);
  if (moves.length === 0) {
    return null;
  }

  const searchDepth = difficulty === 'casual' ? 1 : difficulty === 'club' ? 2 : 3;

  const scored = moves.map((move) => {
    chess.move(move);
    let score: number;
    if (chess.isCheckmate()) {
      score = MATE_SCORE;
    } else if (chess.isDraw()) {
      score = 0;
    } else {
      score = -negamax(chess, searchDepth - 1, -Infinity, Infinity, 1);
    }
    chess.undo();
    return { move, score };
  });

  scored.sort((a, b) => b.score - a.score);

  if (difficulty === 'casual') {
    const topScore = scored[0].score;
    // Allow small variety among top 3 non-blunder moves unless there is a forced mate
    if (topScore < MATE_SCORE - 1000) {
      const pool = scored.slice(0, Math.min(3, scored.length)).filter((m) => topScore - m.score <= 80);
      if (pool.length > 1) {
        const pick = pool[Math.floor(Math.random() * pool.length)];
        return toResolvedMove(pick.move);
      }
    }
  }

  return toResolvedMove(scored[0].move);
}

const PIECE_SPEECH_NAME: Record<string, string> = {
  N: 'Knight',
  B: 'Bishop',
  R: 'Rook',
  Q: 'Queen',
  K: 'King',
};

/**
 * Format a SAN move into natural spoken English for Web Speech synthesis / accessibility announcements.
 */
export function formatMoveForSpeech(san: string, color: 'w' | 'b'): string {
  const side = color === 'w' ? 'White' : 'Black';
  const isMate = san.includes('#');
  const isCheck = !isMate && san.includes('+');
  const clean = san.replace(/[+#!?]+$/g, '');

  const suffix = isMate ? ', checkmate' : isCheck ? ', check' : '';

  if (clean === 'O-O') {
    return `${side} castles kingside${suffix}`;
  }
  if (clean === 'O-O-O') {
    return `${side} castles queenside${suffix}`;
  }

  let working = clean;
  let promoPhrase = '';
  const promoMatch = /=([QRBN])$/.exec(working);
  if (promoMatch) {
    promoPhrase = `, promotes to ${PIECE_SPEECH_NAME[promoMatch[1]]}`;
    working = working.slice(0, -2);
  }

  const isCapture = working.includes('x');
  working = working.replace('x', '');

  let lead = '';
  if (/^[NBRQK]/.test(working)) {
    lead = `${PIECE_SPEECH_NAME[working[0]]} `;
    working = working.slice(1);
  }

  const target = working.slice(-2);
  const disambig = working.slice(0, -2);
  const spacedTarget = `${target[0]} ${target[1]}`;
  const disambigSpoken = disambig ? `${disambig.split('').join(' ')} ` : '';
  const action = isCapture ? 'takes ' : lead || disambig ? 'to ' : '';

  return `${side} plays ${lead}${disambigSpoken}${action}${spacedTarget}${promoPhrase}${suffix}`;
}
