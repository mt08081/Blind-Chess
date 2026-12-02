import type { ResolvedMove } from '../types.js';

const FILE_RHYME_BEG = new Set(['b', 'c', 'd', 'e', 'g']);
const FILE_PAIR_AH = new Set(['a', 'h']);
const RANK_PAIRS: Array<[string, string]> = [
  ['2', '3'],
  ['4', '5'],
  ['1', '8'],
];

export function stripSanAnnotations(san: string): string {
  return san.replace(/[+#!?]+$/g, '');
}

function substitutionCost(a: string, b: string): number {
  if (a === b) return 0;

  // Bishop ('B') vs b-file pawn ('b')
  if ((a === 'B' && b === 'b') || (a === 'b' && b === 'B')) {
    return 0.35;
  }

  // Case-insensitive match for piece/file confusion (e.g., 'E' vs 'e')
  if (a.toLowerCase() === b.toLowerCase()) {
    return 0.1;
  }

  const al = a.toLowerCase();
  const bl = b.toLowerCase();

  // Rhyming file cluster: b, c, d, e, g
  if (FILE_RHYME_BEG.has(al) && FILE_RHYME_BEG.has(bl)) {
    return 0.35;
  }

  // Soft aspiration file pair: a, h
  if (FILE_PAIR_AH.has(al) && FILE_PAIR_AH.has(bl)) {
    return 0.45;
  }

  // Confusable spoken ranks
  for (const [r1, r2] of RANK_PAIRS) {
    if ((a === r1 && b === r2) || (a === r2 && b === r1)) {
      return 0.45;
    }
  }

  return 1.0;
}

function indelCost(ch: string): number {
  return ch === 'x' ? 0.35 : 1.0;
}

/**
 * Compute weighted phonetic edit distance between two SAN strings (without +/# annotations).
 */
export function weightedSanDistance(source: string, target: string): number {
  const s = stripSanAnnotations(source);
  const t = stripSanAnnotations(target);
  const m = s.length;
  const n = t.length;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));

  for (let i = 1; i <= m; i++) {
    dp[i][0] = dp[i - 1][0] + indelCost(s[i - 1]);
  }
  for (let j = 1; j <= n; j++) {
    dp[0][j] = dp[0][j - 1] + indelCost(t[j - 1]);
  }

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const del = dp[i - 1][j] + indelCost(s[i - 1]);
      const ins = dp[i][j - 1] + indelCost(t[j - 1]);
      const sub = dp[i - 1][j - 1] + substitutionCost(s[i - 1], t[j - 1]);
      dp[i][j] = Math.min(del, ins, sub);
    }
  }

  return dp[m][n];
}

export interface FuzzyMatchOutcome {
  kind: 'matched' | 'ambiguous' | 'none';
  best?: { move: ResolvedMove; cost: number };
  candidates?: Array<{ move: ResolvedMove; cost: number }>;
}

/**
 * Find the closest legal move(s) using chess-specific phonetic edit distance.
 * Refuses to guess if multiple legal moves tie within `minMargin`.
 */
export function findFuzzyLegalMatch(
  sanCandidate: string,
  legalMoves: ResolvedMove[],
  options: { maxCost?: number; minMargin?: number } = {},
): FuzzyMatchOutcome {
  const cleanCandidate = stripSanAnnotations(sanCandidate);
  if (!cleanCandidate || legalMoves.length === 0) {
    return { kind: 'none' };
  }

  const defaultMaxCost = cleanCandidate.length <= 3 ? 0.6 : 0.9;
  const maxCost = options.maxCost ?? defaultMaxCost;
  const minMargin = options.minMargin ?? 0.25;

  const scored = legalMoves
    .map((move) => ({
      move,
      cost: weightedSanDistance(cleanCandidate, move.san),
    }))
    .sort((a, b) => a.cost - b.cost);

  const best = scored[0];
  if (!best || best.cost > maxCost) {
    return { kind: 'none' };
  }

  const closeMatches = scored.filter(
    (entry) => entry.cost <= maxCost && entry.cost - best.cost < minMargin,
  );

  if (closeMatches.length > 1) {
    return {
      kind: 'ambiguous',
      best,
      candidates: closeMatches,
    };
  }

  return {
    kind: 'matched',
    best,
    candidates: [best],
  };
}
