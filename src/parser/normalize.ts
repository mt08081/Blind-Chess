export interface NormalizedUtterance {
  rawText: string;
  cleanedText: string;
  tokens: string[];
  isCheckMentioned: boolean;
  isMateMentioned: boolean;
}

const PIECE_WORDS: Record<string, string> = {
  knight: 'N',
  knights: 'N',
  night: 'N',
  nights: 'N',
  nite: 'N',
  horse: 'N',
  horsey: 'N',
  bishop: 'B',
  bishops: 'B',
  rook: 'R',
  rooks: 'R',
  rock: 'R',
  tower: 'R',
  castle_piece: 'R',
  queen: 'Q',
  queens: 'Q',
  king: 'K',
  kings: 'K',
  pawn: 'P',
  pawns: 'P',
  pond: 'P',
};

const FILE_WORDS: Record<string, string> = {
  a: 'a',
  alpha: 'a',
  alfa: 'a',
  ay: 'a',
  eh: 'a',
  b: 'b',
  bravo: 'b',
  bee: 'b',
  be: 'b',
  c: 'c',
  charlie: 'c',
  see: 'c',
  sea: 'c',
  d: 'd',
  delta: 'd',
  dee: 'd',
  e: 'e',
  echo: 'e',
  ee: 'e',
  f: 'f',
  foxtrot: 'f',
  ef: 'f',
  eff: 'f',
  g: 'g',
  golf: 'g',
  gee: 'g',
  h: 'h',
  hotel: 'h',
  aitch: 'h',
};

const RANK_WORDS: Record<string, string> = {
  '1': '1',
  one: '1',
  won: '1',
  '2': '2',
  two: '2',
  too: '2',
  '3': '3',
  three: '3',
  tree: '3',
  free: '3',
  '4': '4',
  four: '4',
  for: '4',
  fore: '4',
  '5': '5',
  five: '5',
  '6': '6',
  six: '6',
  sicks: '6',
  '7': '7',
  seven: '7',
  '8': '8',
  eight: '8',
  ate: '8',
};

const CAPTURE_WORDS = new Set([
  'takes',
  'take',
  'captures',
  'capture',
  'captured',
  'times',
  'kills',
  'kill',
  'eats',
  'eat',
  'x',
  'by',
]);

const PROMOTION_KEYWORDS = new Set([
  'equals',
  'equal',
  'promotes',
  'promote',
  'promoting',
  'promotion',
  'underpromote',
  'underpromotes',
  'becomes',
  'become',
]);

const IGNORED_FILLERS = new Set([
  'please',
  'move',
  'play',
  'my',
  'the',
  'a_article',
  'on',
  'at',
  'in',
  'from',
  'square',
  'file',
  'rank',
  'into',
  'onto',
  'and',
  'then',
  'uh',
  'um',
  'upon',
  'i',
  'okay',
  'ok',
  'just',
  'now',
]);

/**
 * Normalize raw ASR or typed chess move text into canonical tokens,
 * preserving check/mate flags and disambiguating contextual "to" vs rank "2".
 */
export function normalizeUtterance(rawText: string): NormalizedUtterance {
  const trimmed = rawText.trim();
  const isMateMentioned =
    /#/.test(trimmed) || /\b(checkmate|check\s+mate|mate)\b/i.test(trimmed);
  const isCheckMentioned =
    /\+/.test(trimmed) || (!isMateMentioned && /\bcheck\b/i.test(trimmed));

  // Remove trailing punctuation and annotation symbols while keeping castling hyphens and '='
  let cleaned = trimmed
    .replace(/[+#!?.,;:"'()[\]{}]/g, ' ')
    .replace(/\b(checkmate|check\s+mate|mate|check)\b/gi, ' ')
    .replace(/\b(o-o-o|0-0-0|o-o|0-0)\b/gi, (m) => m.replace(/-/g, '_CASTLE_HYPHEN_'))
    .replace(/-/g, ' ')
    .replace(/_CASTLE_HYPHEN_/g, '-')
    .replace(/\s+/g, ' ')
    .trim();

  // Normalize common multi-word phrases and spoken homophones before tokenizing
  cleaned = cleaned
    .replace(/\bking\s+side\b/gi, 'kingside')
    .replace(/\bqueen\s+side\b/gi, 'queenside')
    .replace(/\bpromotes?\s+to\b/gi, 'promotes')
    .replace(/\bunderpromotes?\s+to\b/gi, 'promotes')
    .replace(/\bbecomes?\b/gi, 'promotes')
    .replace(/\bbefore\b/gi, 'b 4')
    .replace(/\bafore\b/gi, 'a 4')
    .replace(/=/g, ' = ');

  const rawTokens = cleaned.split(/\s+/).filter(Boolean);
  const lowerTokens = rawTokens.map((t) => t.toLowerCase());

  // Contextual resolution of "to":
  // - If "to" follows a file letter (e.g., "e to", "b to") and is NOT followed by another
  //   file/square/piece/capture/promotion word, it means rank "2" (e.g., "e2").
  // - Otherwise "to" is treated as a preposition and dropped.
  // - Also drop "two"/"too" right after "pawn" when followed by a file/square (e.g., "pawn two e four" -> "pawn e four").
  const resolvedTokens: string[] = [];
  for (let i = 0; i < lowerTokens.length; i++) {
    const tok = lowerTokens[i];
    const prev = i > 0 ? lowerTokens[i - 1] : '';
    const next = i + 1 < lowerTokens.length ? lowerTokens[i + 1] : '';

    if (
      (tok === 'two' || tok === 'too') &&
      (prev === 'pawn' || prev === 'pawns' || prev === 'pond') &&
      (next in FILE_WORDS || /^[a-h][1-8]$/i.test(next))
    ) {
      continue;
    }

    if (tok === 'to') {
      const prevIsFile = prev in FILE_WORDS;
      const nextLooksLikeDestination =
        next !== '' &&
        (next in FILE_WORDS ||
          next in PIECE_WORDS ||
          next in CAPTURE_WORDS ||
          next === '=' ||
          /^[a-h][1-8]$/i.test(next) ||
          /^[a-h]x[a-h][1-8]$/i.test(next));

      if (prevIsFile && !nextLooksLikeDestination) {
        resolvedTokens.push('2');
      }
      // Drop preposition "to"
      continue;
    }

    if (IGNORED_FILLERS.has(tok)) {
      continue;
    }
    resolvedTokens.push(tok);
  }

  return {
    rawText: trimmed,
    cleanedText: resolvedTokens.join(' '),
    tokens: resolvedTokens,
    isCheckMentioned,
    isMateMentioned,
  };
}

export function mapPieceWord(token: string): string | undefined {
  return PIECE_WORDS[token.toLowerCase()];
}

export function mapFileWord(token: string): string | undefined {
  return FILE_WORDS[token.toLowerCase()];
}

export function mapRankWord(token: string): string | undefined {
  return RANK_WORDS[token.toLowerCase()];
}

export function isCaptureWord(token: string): boolean {
  return CAPTURE_WORDS.has(token.toLowerCase());
}

export function isPromotionKeyword(token: string): boolean {
  const lower = token.toLowerCase();
  return lower === '=' || PROMOTION_KEYWORDS.has(lower);
}
