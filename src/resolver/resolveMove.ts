import { Chess, type Move } from 'chess.js';
import { parseSpokenMove } from '../parser/parseMove.js';
import type {
  ParsedMoveIntent,
  PieceType,
  PromotionPiece,
  ResolutionResult,
  ResolvedMove,
  ResolveOptions,
} from '../types.js';
import { findFuzzyLegalMatch, stripSanAnnotations } from './fuzzy.js';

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

function isCaptureMove(move: ResolvedMove): boolean {
  return Boolean(move.captured) || move.flags.includes('c') || move.flags.includes('e');
}

function applyMoveForFen(fen: string, move: ResolvedMove): string {
  const chess = new Chess(fen);
  chess.move({
    from: move.from,
    to: move.to,
    promotion: move.promotion,
  });
  return chess.fen();
}

function tryExactSanMatch(
  rawText: string,
  legalMoves: ResolvedMove[],
): ResolvedMove | undefined {
  const rawCompact = rawText
    .trim()
    .replace(/[+#!?.,;:"'()[\]{}]+$/g, '')
    .replace(/\s+/g, '');

  if (!rawCompact) return undefined;

  const exact = legalMoves.find((m) => stripSanAnnotations(m.san) === rawCompact);
  if (exact) return exact;

  // Also treat Whisper's single-letter capitalized pawn moves (e.g. "E4" -> "e4", "B4" -> "b4")
  // and numeric castling ("0-0" -> "O-O", "0-0-0" -> "O-O-O") as exact SAN.
  if (/^[A-H][1-8](?:=[QRBN])?$/.test(rawCompact)) {
    const normalizedPawn = rawCompact[0].toLowerCase() + rawCompact.slice(1);
    return legalMoves.find((m) => stripSanAnnotations(m.san) === normalizedPawn);
  }
  if (/^0-0-0$/i.test(rawCompact)) {
    return legalMoves.find((m) => stripSanAnnotations(m.san) === 'O-O-O');
  }
  if (/^0-0$/i.test(rawCompact)) {
    return legalMoves.find((m) => stripSanAnnotations(m.san) === 'O-O');
  }

  return undefined;
}

function matchByIntent(
  parsed: ParsedMoveIntent,
  legalMoves: ResolvedMove[],
): { kind: 'matched'; move: ResolvedMove } | { kind: 'ambiguous'; candidates: ResolvedMove[] } | { kind: 'none' } {
  if (parsed.kind === 'castle-kingside') {
    const m = legalMoves.find((move) => stripSanAnnotations(move.san) === 'O-O');
    return m ? { kind: 'matched', move: m } : { kind: 'none' };
  }

  if (parsed.kind === 'castle-queenside') {
    const m = legalMoves.find((move) => stripSanAnnotations(move.san) === 'O-O-O');
    return m ? { kind: 'matched', move: m } : { kind: 'none' };
  }

  if (parsed.kind === 'castle-unspecified') {
    const castles = legalMoves.filter((move) => {
      const clean = stripSanAnnotations(move.san);
      return clean === 'O-O' || clean === 'O-O-O';
    });
    if (castles.length === 1) return { kind: 'matched', move: castles[0] };
    if (castles.length > 1) return { kind: 'ambiguous', candidates: castles };
    return { kind: 'none' };
  }

  if (parsed.kind === 'uci') {
    const matches = legalMoves.filter(
      (m) =>
        m.from === parsed.fromSquare &&
        m.to === parsed.toSquare &&
        (parsed.promotion ? m.promotion === parsed.promotion : true),
    );
    if (matches.length === 1) return { kind: 'matched', move: matches[0] };
    if (matches.length > 1) return { kind: 'ambiguous', candidates: matches };
    return { kind: 'none' };
  }

  if (parsed.kind !== 'move' || !parsed.toSquare) {
    return { kind: 'none' };
  }

  let matches = legalMoves.filter((m) => {
    if (m.to !== parsed.toSquare) return false;
    if (parsed.piece && m.piece !== parsed.piece) return false;
    if (parsed.fromSquare && m.from !== parsed.fromSquare) return false;
    if (parsed.fromFile && m.from[0] !== parsed.fromFile) return false;
    if (parsed.fromRank && m.from[1] !== parsed.fromRank) return false;
    if (parsed.promotion && m.promotion !== parsed.promotion) return false;
    return true;
  });

  if (matches.length === 0) {
    return { kind: 'none' };
  }

  // If the speaker explicitly said "takes", prefer capture moves
  if (parsed.isCapture) {
    const captureMatches = matches.filter(isCaptureMove);
    if (captureMatches.length === 0) {
      return { kind: 'none' };
    }
    matches = captureMatches;
  }

  if (matches.length === 1) {
    return { kind: 'matched', move: matches[0] };
  }

  return { kind: 'ambiguous', candidates: matches };
}

/**
 * Resolve a raw spoken or typed chess transcript against a board FEN.
 */
export function resolveSpokenMove(
  rawTranscript: string,
  fen = new Chess().fen(),
  options: ResolveOptions = {},
): ResolutionResult {
  const chess = new Chess(fen);
  const fenBefore = chess.fen();
  const legalMoves = chess.moves({ verbose: true }).map(toResolvedMove);
  const parsed = parseSpokenMove(rawTranscript);

  if (!rawTranscript.trim() || parsed.kind === 'unknown') {
    return {
      status: 'unparseable',
      confidence: 0,
      parsed,
      rawTranscript,
      fenBefore,
      reason: 'Transcript could not be parsed as a chess move.',
    };
  }

  // Tier 1: Exact SAN match (only for literal SAN / Whisper-capitalized pawn / 0-0)
  const exactSan = tryExactSanMatch(rawTranscript, legalMoves);
  if (exactSan) {
    return {
      status: 'matched',
      matchType: 'exact-san',
      confidence: 1.0,
      move: exactSan,
      parsed,
      rawTranscript,
      fenBefore,
      fenAfter: applyMoveForFen(fenBefore, exactSan),
    };
  }

  // Tier 2 & 3: UCI and Structured Intent match
  const structured = matchByIntent(parsed, legalMoves);
  if (structured.kind === 'matched') {
    const matchType = parsed.kind === 'uci' ? 'uci' : 'structured';
    const confidence = matchType === 'uci' ? 0.98 : 0.95;
    return {
      status: 'matched',
      matchType,
      confidence,
      move: structured.move,
      parsed,
      rawTranscript,
      fenBefore,
      fenAfter: applyMoveForFen(fenBefore, structured.move),
    };
  }

  if (structured.kind === 'ambiguous') {
    return {
      status: 'ambiguous',
      confidence: 0.5,
      candidates: structured.candidates,
      parsed,
      rawTranscript,
      fenBefore,
      reason: `Multiple legal moves match "${rawTranscript}": ${structured.candidates.map((c) => c.san).join(', ')}.`,
    };
  }

  // Tier 4: Phonetic Fuzzy Fallback (only when structured match found nothing)
  const enableFuzzy = options.enableFuzzy ?? true;
  if (enableFuzzy && parsed.sanCandidate) {
    // If the user explicitly asked for a capture ("takes"), only fuzzy-match against legal captures
    const fuzzyPool = parsed.isCapture ? legalMoves.filter(isCaptureMove) : legalMoves;
    const fuzzy = findFuzzyLegalMatch(parsed.sanCandidate, fuzzyPool, {
      maxCost: options.maxFuzzyCost,
      minMargin: options.minFuzzyMargin,
    });

    if (fuzzy.kind === 'matched' && fuzzy.best) {
      const confidence = Math.max(0.55, Math.min(0.89, Number((0.9 - fuzzy.best.cost * 0.45).toFixed(2))));
      return {
        status: 'matched',
        matchType: 'fuzzy',
        confidence,
        move: fuzzy.best.move,
        parsed,
        rawTranscript,
        fenBefore,
        fenAfter: applyMoveForFen(fenBefore, fuzzy.best.move),
        reason: `Fuzzy-matched "${parsed.sanCandidate}" to legal move "${fuzzy.best.move.san}" (cost ${fuzzy.best.cost.toFixed(2)}).`,
      };
    }

    if (fuzzy.kind === 'ambiguous' && fuzzy.candidates) {
      return {
        status: 'ambiguous',
        confidence: 0.45,
        candidates: fuzzy.candidates.map((c) => c.move),
        parsed,
        rawTranscript,
        fenBefore,
        reason: `Multiple legal moves are phonetically close to "${parsed.sanCandidate}": ${fuzzy.candidates.map((c) => c.move.san).join(', ')}.`,
      };
    }
  }

  // Syntactically valid chess move, but not legal in the current position
  return {
    status: 'illegal',
    confidence: 0,
    parsed,
    rawTranscript,
    fenBefore,
    reason: `Parsed move "${parsed.sanCandidate ?? parsed.normalizedText}" is illegal in the current position.`,
  };
}
