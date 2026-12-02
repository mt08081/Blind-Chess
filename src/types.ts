export type AudioInput = Float32Array | Buffer | Uint8Array | string;

export interface PreprocessedAudio {
  samples: Float32Array;
  sampleRate: 16000;
  durationMs: number;
  rms: number;
  isSilent: boolean;
}

export interface PreprocessOptions {
  sampleRate?: number;
  silenceRmsThreshold?: number;
  minSpeechMs?: number;
  trimPaddingMs?: number;
  targetPeak?: number;
}

export interface TranscriptionResult {
  text: string;
  engine: string;
  durationMs: number;
}

export interface SpeechRecognizer {
  readonly name: string;
  warmup?(): Promise<void>;
  transcribe(samples: Float32Array, sampleRate?: number): Promise<TranscriptionResult>;
  dispose?(): Promise<void>;
}

export type PieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
export type PromotionPiece = 'q' | 'r' | 'b' | 'n';

export type ParsedMoveKind =
  | 'castle-kingside'
  | 'castle-queenside'
  | 'castle-unspecified'
  | 'move'
  | 'uci'
  | 'unknown';

export interface ParsedMoveIntent {
  kind: ParsedMoveKind;
  rawText: string;
  normalizedText: string;
  piece?: PieceType;
  fromFile?: string;
  fromRank?: string;
  fromSquare?: string;
  toSquare?: string;
  isCapture?: boolean;
  promotion?: PromotionPiece;
  sanCandidate?: string;
  isCheckMentioned?: boolean;
  isMateMentioned?: boolean;
}

export type MoveResolutionStatus =
  | 'matched'
  | 'ambiguous'
  | 'illegal'
  | 'unparseable'
  | 'silent';

export type MatchType = 'exact-san' | 'uci' | 'structured' | 'fuzzy';

export interface ResolvedMove {
  san: string;
  uci: string;
  from: string;
  to: string;
  piece: PieceType;
  captured?: PieceType;
  promotion?: PromotionPiece;
  flags: string;
}

export interface ResolveOptions {
  enableFuzzy?: boolean;
  maxFuzzyCost?: number;
  minFuzzyMargin?: number;
}

export interface ResolutionResult {
  status: MoveResolutionStatus;
  matchType?: MatchType;
  confidence: number;
  move?: ResolvedMove;
  candidates?: ResolvedMove[];
  parsed: ParsedMoveIntent;
  rawTranscript: string;
  fenBefore: string;
  fenAfter?: string;
  reason?: string;
}

export interface PipelineResult extends ResolutionResult {
  audio?: Omit<PreprocessedAudio, 'samples'>;
  asr?: TranscriptionResult;
}
