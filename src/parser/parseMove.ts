import type { ParsedMoveIntent, PieceType, PromotionPiece } from '../types.js';
import {
  isCaptureWord,
  isPromotionKeyword,
  mapFileWord,
  mapPieceWord,
  mapRankWord,
  normalizeUtterance,
} from './normalize.js';

const SAN_PIECE_MAP: Record<string, PieceType> = {
  N: 'n',
  B: 'b',
  R: 'r',
  Q: 'q',
  K: 'k',
};

const PROMOTION_MAP: Record<string, PromotionPiece> = {
  Q: 'q',
  R: 'r',
  B: 'b',
  N: 'n',
  q: 'q',
  r: 'r',
  b: 'b',
  n: 'n',
};

function buildSanCandidate(intent: {
  piece?: PieceType;
  fromFile?: string;
  fromRank?: string;
  fromSquare?: string;
  isCapture?: boolean;
  toSquare?: string;
  promotion?: PromotionPiece;
}): string | undefined {
  if (!intent.toSquare) return undefined;

  const piece = intent.piece ?? 'p';
  const capturePart = intent.isCapture ? 'x' : '';
  const promoPart = intent.promotion ? `=${intent.promotion.toUpperCase()}` : '';

  if (piece === 'p') {
    const disambig = intent.fromFile ?? (intent.isCapture && intent.fromSquare ? intent.fromSquare[0] : '');
    return `${disambig}${capturePart}${intent.toSquare}${promoPart}`;
  }

  const pieceChar = piece.toUpperCase();
  const disambig =
    intent.fromSquare ?? `${intent.fromFile ?? ''}${intent.fromRank ?? ''}`;
  return `${pieceChar}${disambig}${capturePart}${intent.toSquare}${promoPart}`;
}

function tryParseDirectCompactNotation(
  rawText: string,
  isCheckMentioned: boolean,
  isMateMentioned: boolean,
): ParsedMoveIntent | null {
  // Strip outer whitespace and trailing punctuation/check symbols, keep internal casing
  const compact = rawText
    .trim()
    .replace(/[+#!?.,;:"'()[\]{}]+$/g, '')
    .replace(/\s+/g, '');

  if (!compact) return null;

  // Castling in SAN or 0-0 notation
  if (/^(o-o-o|0-0-0)$/i.test(compact)) {
    return {
      kind: 'castle-queenside',
      rawText,
      normalizedText: 'O-O-O',
      sanCandidate: 'O-O-O',
      isCheckMentioned,
      isMateMentioned,
    };
  }
  if (/^(o-o|0-0)$/i.test(compact)) {
    return {
      kind: 'castle-kingside',
      rawText,
      normalizedText: 'O-O',
      sanCandidate: 'O-O',
      isCheckMentioned,
      isMateMentioned,
    };
  }

  // UCI notation: e2e4, e7e8q, g1f3
  const uciMatch = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/i.exec(compact);
  if (uciMatch) {
    const fromSquare = uciMatch[1].toLowerCase();
    const toSquare = uciMatch[2].toLowerCase();
    const promotion = uciMatch[3] ? PROMOTION_MAP[uciMatch[3].toLowerCase()] : undefined;
    return {
      kind: 'uci',
      rawText,
      normalizedText: `${fromSquare}${toSquare}${promotion ?? ''}`,
      fromSquare,
      toSquare,
      promotion,
      isCheckMentioned,
      isMateMentioned,
    };
  }

  // Handle Whisper leading-capital pawn moves like "E4", "D5", "B4"
  // A single uppercase letter followed immediately by rank [1-8] cannot be a piece move without a file.
  const leadingCapPawn = /^([A-H])([1-8])(?:=([QRBN]))?$/i.exec(compact);
  if (leadingCapPawn) {
    const toSquare = `${leadingCapPawn[1].toLowerCase()}${leadingCapPawn[2]}`;
    const promotion = leadingCapPawn[3]
      ? PROMOTION_MAP[leadingCapPawn[3].toUpperCase()]
      : undefined;
    return {
      kind: 'move',
      rawText,
      normalizedText: toSquare + (promotion ? `=${promotion.toUpperCase()}` : ''),
      piece: 'p',
      toSquare,
      promotion,
      sanCandidate: `${toSquare}${promotion ? `=${promotion.toUpperCase()}` : ''}`,
      isCheckMentioned,
      isMateMentioned,
    };
  }

  // Standard Piece SAN: e.g. Nf3, Bb5, Bxc6, Nbd2, R1e2, Qh4e1, Qd8=Q
  const pieceSan = /^([NBRQK])([a-h])?([1-8])?(x)?([a-h][1-8])(?:=([QRBN]))?$/i.exec(compact);
  if (pieceSan) {
    // Check raw casing for 'B' vs 'b':
    // - Uppercase 'B' is Bishop (e.g. Bb5, Bxc6, Bd2)
    // - Lowercase 'b' followed by 'x' or another file (e.g. bxc6) is b-file pawn!
    const rawFirst = pieceSan[1];
    const isLowerB = rawFirst === 'b';
    if (!isLowerB) {
      const piece = SAN_PIECE_MAP[rawFirst.toUpperCase()];
      const fromFile = pieceSan[2]?.toLowerCase();
      const fromRank = pieceSan[3];
      const isCapture = Boolean(pieceSan[4]);
      const toSquare = pieceSan[5].toLowerCase();
      const promotion = pieceSan[6] ? PROMOTION_MAP[pieceSan[6].toUpperCase()] : undefined;

      // Note: regex may place the target file into group 2 if it matches something like Ba4?
      // Because group 5 requires [a-h][1-8], group 2/3 only capture disambiguation!
      const sanCandidate = buildSanCandidate({
        piece,
        fromFile,
        fromRank,
        isCapture,
        toSquare,
        promotion,
      });

      return {
        kind: 'move',
        rawText,
        normalizedText: sanCandidate ?? compact,
        piece,
        fromFile,
        fromRank,
        fromSquare: fromFile && fromRank ? `${fromFile}${fromRank}` : undefined,
        isCapture,
        toSquare,
        promotion,
        sanCandidate,
        isCheckMentioned,
        isMateMentioned,
      };
    }
  }

  // Pawn SAN: e.g. e4, exd5, bxc6, e8=Q, exd8=N, e8Q
  const pawnSan = /^(?:([a-h])(x))?([a-h][1-8])(?:=?([QRBN]))?$/i.exec(compact);
  if (pawnSan) {
    const fromFile = pawnSan[1]?.toLowerCase();
    const isCapture = Boolean(pawnSan[2]);
    const toSquare = pawnSan[3].toLowerCase();
    const promotion = pawnSan[4] ? PROMOTION_MAP[pawnSan[4].toUpperCase()] : undefined;
    const sanCandidate = buildSanCandidate({
      piece: 'p',
      fromFile,
      isCapture,
      toSquare,
      promotion,
    });

    return {
      kind: 'move',
      rawText,
      normalizedText: sanCandidate ?? compact,
      piece: 'p',
      fromFile,
      isCapture,
      toSquare,
      promotion,
      sanCandidate,
      isCheckMentioned,
      isMateMentioned,
    };
  }

  return null;
}

function tryParseCastlingTokens(
  tokens: string[],
  rawText: string,
  normalizedText: string,
  isCheckMentioned: boolean,
  isMateMentioned: boolean,
): ParsedMoveIntent | null {
  const joined = tokens.join(' ');

  if (
    /^(o-o-o|0-0-0|o o o|0 0 0|oh oh oh|zero zero zero)$/i.test(joined) ||
    /\b(castle|castles|castling)\b/.test(joined) && /\b(long|queenside)\b/.test(joined) ||
    /^(long|queenside)\s+(castle|castles|castling)$/.test(joined)
  ) {
    return {
      kind: 'castle-queenside',
      rawText,
      normalizedText,
      sanCandidate: 'O-O-O',
      isCheckMentioned,
      isMateMentioned,
    };
  }

  if (
    /^(o-o|0-0|o o|0 0|oh oh|zero zero)$/i.test(joined) ||
    /\b(castle|castles|castling)\b/.test(joined) && /\b(short|kingside)\b/.test(joined) ||
    /^(short|kingside)\s+(castle|castles|castling)$/.test(joined)
  ) {
    return {
      kind: 'castle-kingside',
      rawText,
      normalizedText,
      sanCandidate: 'O-O',
      isCheckMentioned,
      isMateMentioned,
    };
  }

  if (/^(castle|castles|castling)$/.test(joined)) {
    return {
      kind: 'castle-unspecified',
      rawText,
      normalizedText,
      isCheckMentioned,
      isMateMentioned,
    };
  }

  return null;
}

type SymbolicToken =
  | { type: 'piece'; value: PieceType }
  | { type: 'file'; value: string }
  | { type: 'rank'; value: string }
  | { type: 'square'; value: string }
  | { type: 'capture' }
  | { type: 'promoMarker' }
  | { type: 'unknown'; value: string };

function tokenizeSpokenTokens(tokens: string[]): SymbolicToken[] {
  const out: SymbolicToken[] = [];
  for (const tok of tokens) {
    if (isPromotionKeyword(tok)) {
      out.push({ type: 'promoMarker' });
      continue;
    }
    if (isCaptureWord(tok)) {
      out.push({ type: 'capture' });
      continue;
    }

    const piece = mapPieceWord(tok);
    if (piece) {
      out.push({ type: 'piece', value: piece.toLowerCase() as PieceType });
      continue;
    }

    const sqMatch = /^([a-h])([1-8])$/i.exec(tok);
    if (sqMatch) {
      out.push({ type: 'square', value: `${sqMatch[1].toLowerCase()}${sqMatch[2]}` });
      continue;
    }

    // Handle combined spoken fragments like "f3" already handled above,
    // or "bxc6" / "exd5" / "nf3" inside multi-word utterances
    const file = mapFileWord(tok);
    if (file) {
      out.push({ type: 'file', value: file });
      continue;
    }

    const rank = mapRankWord(tok);
    if (rank) {
      out.push({ type: 'rank', value: rank });
      continue;
    }

    out.push({ type: 'unknown', value: tok });
  }

  // Merge adjacent (file, rank) into square
  const merged: SymbolicToken[] = [];
  for (let i = 0; i < out.length; i++) {
    const cur = out[i];
    const next = out[i + 1];
    if (cur.type === 'file' && next?.type === 'rank') {
      merged.push({ type: 'square', value: `${cur.value}${next.value}` });
      i++;
    } else {
      merged.push(cur);
    }
  }
  return merged;
}

/**
 * Parse a spoken or typed chess move transcript into a structured ParsedMoveIntent.
 */
export function parseSpokenMove(rawText: string): ParsedMoveIntent {
  const normalized = normalizeUtterance(rawText);
  const { isCheckMentioned, isMateMentioned, tokens, cleanedText } = normalized;

  if (tokens.length === 0) {
    return {
      kind: 'unknown',
      rawText,
      normalizedText: '',
      isCheckMentioned,
      isMateMentioned,
    };
  }

  // 1. Direct compact SAN / UCI fast-path (preserves raw casing for 'B' vs 'b')
  const direct = tryParseDirectCompactNotation(rawText, isCheckMentioned, isMateMentioned);
  if (direct) {
    return direct;
  }

  // 2. Spoken castling phrases
  const castling = tryParseCastlingTokens(
    tokens,
    rawText,
    cleanedText,
    isCheckMentioned,
    isMateMentioned,
  );
  if (castling) {
    return castling;
  }

  // 3. Tokenize natural spoken English / NATO phonetic words
  let sym = tokenizeSpokenTokens(tokens);

  // If unknown tokens appear at the start (e.g. stray speech before the move like "so knight f3"),
  // retry with the clean suffix after the last unknown token.
  if (sym.some((s) => s.type === 'unknown')) {
    let lastUnknown = -1;
    for (let i = 0; i < sym.length; i++) {
      if (sym[i].type === 'unknown') lastUnknown = i;
    }
    const suffix = sym.slice(lastUnknown + 1);
    if (suffix.length > 0 && suffix.some((s) => s.type === 'square')) {
      sym = suffix;
    } else {
      return {
        kind: 'unknown',
        rawText,
        normalizedText: cleanedText,
        isCheckMentioned,
        isMateMentioned,
      };
    }
  }

  let idx = 0;
  let piece: PieceType | undefined;
  let promotion: PromotionPiece | undefined;
  let isCapture = false;

  // Check for promotion at the end (e.g. "... = queen", "... promotes knight", or "... e8 queen")
  const working = [...sym];
  if (working.length >= 2) {
    const last = working[working.length - 1];
    const prev = working[working.length - 2];
    if (last.type === 'piece' && last.value !== 'p' && last.value !== 'k') {
      if (prev.type === 'promoMarker') {
        promotion = last.value;
        working.splice(working.length - 2, 2);
      } else if (
        prev.type === 'square' &&
        (prev.value.endsWith('8') || prev.value.endsWith('1'))
      ) {
        promotion = last.value;
        working.splice(working.length - 1, 1);
      }
    }
  }

  // Leading piece name (e.g., "knight ...", "pawn ...")
  const head = working[idx];
  if (head?.type === 'piece') {
    piece = head.value;
    idx++;
  }

  // Remaining tokens after optional leading piece
  const rest = working.slice(idx);

  // Extract capture markers and structural parts
  const nonCapture = rest.filter((t) => {
    if (t.type === 'capture') {
      isCapture = true;
      return false;
    }
    return true;
  });

  // Case A: Two squares -> UCI / from-to coordinate (e.g. "e2 to e4", "g1 f3", "pawn e2 takes d3")
  if (nonCapture.length === 2 && nonCapture[0].type === 'square' && nonCapture[1].type === 'square') {
    const fromSquare = nonCapture[0].value;
    const toSquare = nonCapture[1].value;
    // If a specific piece was named (e.g. "queen h4 to e1"), keep piece + fromSquare + toSquare as structured move
    if (piece && piece !== 'p') {
      const sanCandidate = buildSanCandidate({
        piece,
        fromSquare,
        isCapture,
        toSquare,
        promotion,
      });
      return {
        kind: 'move',
        rawText,
        normalizedText: cleanedText,
        piece,
        fromFile: fromSquare[0],
        fromRank: fromSquare[1],
        fromSquare,
        toSquare,
        isCapture,
        promotion,
        sanCandidate,
        isCheckMentioned,
        isMateMentioned,
      };
    }

    return {
      kind: 'uci',
      rawText,
      normalizedText: `${fromSquare}${toSquare}${promotion ?? ''}`,
      fromSquare,
      toSquare,
      isCapture,
      promotion,
      isCheckMentioned,
      isMateMentioned,
    };
  }

  // Case B: Single target square (e.g., "knight f3" -> [square(f3)], "e4" -> [square(e4)])
  if (nonCapture.length === 1 && nonCapture[0].type === 'square') {
    const toSquare = nonCapture[0].value;
    const resolvedPiece: PieceType = piece ?? 'p';
    const sanCandidate = buildSanCandidate({
      piece: resolvedPiece,
      isCapture,
      toSquare,
      promotion,
    });
    return {
      kind: 'move',
      rawText,
      normalizedText: cleanedText,
      piece: resolvedPiece,
      isCapture,
      toSquare,
      promotion,
      sanCandidate,
      isCheckMentioned,
      isMateMentioned,
    };
  }

  // Case C: Disambiguated move:
  // - Pawn capture: [file(e), square(d5)] -> exd5
  // - Piece file disambig: [file(a), square(d1)] -> Rad1
  // - Piece rank disambig: [rank(1), square(e2)] -> R1e2
  if (nonCapture.length === 2 && nonCapture[1].type === 'square') {
    const first = nonCapture[0];
    const toSquare = nonCapture[1].value;

    if (first.type === 'file') {
      const resolvedPiece: PieceType = piece ?? 'p';
      const sanCandidate = buildSanCandidate({
        piece: resolvedPiece,
        fromFile: first.value,
        isCapture: resolvedPiece === 'p' ? true : isCapture,
        toSquare,
        promotion,
      });
      return {
        kind: 'move',
        rawText,
        normalizedText: cleanedText,
        piece: resolvedPiece,
        fromFile: first.value,
        isCapture: resolvedPiece === 'p' ? true : isCapture,
        toSquare,
        promotion,
        sanCandidate,
        isCheckMentioned,
        isMateMentioned,
      };
    }

    if (first.type === 'rank' && piece && piece !== 'p') {
      const sanCandidate = buildSanCandidate({
        piece,
        fromRank: first.value,
        isCapture,
        toSquare,
        promotion,
      });
      return {
        kind: 'move',
        rawText,
        normalizedText: cleanedText,
        piece,
        fromRank: first.value,
        isCapture,
        toSquare,
        promotion,
        sanCandidate,
        isCheckMentioned,
        isMateMentioned,
      };
    }
  }

  // Case D: Full disambiguation with separate file, rank, target square:
  // e.g. "queen h 4 e 1" -> [file(h), rank(4), square(e1)] already merged to [square(h4), square(e1)] (handled by Case A)
  // Or "rook a 1 takes d 1" -> handled by Case A.

  return {
    kind: 'unknown',
    rawText,
    normalizedText: cleanedText,
    isCheckMentioned,
    isMateMentioned,
  };
}
