import { Chess } from 'chess.js';
import type { AudioInput, PipelineResult, PreprocessOptions, ResolutionResult, ResolveOptions } from '../types.js';
import type { SpokenChessPipeline } from './SpokenChessPipeline.js';

export interface VoiceMoveHistoryEntry {
  moveNumber: number;
  turn: 'w' | 'b';
  san: string;
  uci: string;
  rawTranscript: string;
  matchType: string;
  confidence: number;
  fenAfter: string;
}

/**
 * Stateful voice-driven chess game session that applies matched moves to an internal board
 * and leaves the board untouched on ambiguous, illegal, unparseable, or silent inputs.
 */
export class VoiceChessSession {
  private readonly chess: Chess;
  private readonly pipeline: SpokenChessPipeline;
  private readonly entries: VoiceMoveHistoryEntry[] = [];

  constructor(pipeline: SpokenChessPipeline, initialFen?: string) {
    this.pipeline = pipeline;
    this.chess = initialFen ? new Chess(initialFen) : new Chess();
  }

  get fen(): string {
    return this.chess.fen();
  }

  get turn(): 'w' | 'b' {
    return this.chess.turn();
  }

  get isGameOver(): boolean {
    return this.chess.isGameOver();
  }

  get isCheck(): boolean {
    return this.chess.isCheck();
  }

  get isCheckmate(): boolean {
    return this.chess.isCheckmate();
  }

  get history(): readonly VoiceMoveHistoryEntry[] {
    return this.entries;
  }

  legalMoves(): string[] {
    return this.chess.moves();
  }

  reset(fen?: string): void {
    if (fen) {
      this.chess.load(fen);
    } else {
      this.chess.reset();
    }
    this.entries.length = 0;
  }

  undo(): VoiceMoveHistoryEntry | undefined {
    const undone = this.chess.undo();
    if (!undone) return undefined;
    return this.entries.pop();
  }

  submitTranscript(transcript: string, options?: ResolveOptions): ResolutionResult {
    const result = this.pipeline.processTranscript(transcript, this.chess.fen(), options);
    this.applyIfMatched(result);
    return result;
  }

  async submitAudio(
    input: AudioInput,
    options?: {
      preprocess?: PreprocessOptions;
      resolve?: ResolveOptions;
    },
  ): Promise<PipelineResult> {
    const result = await this.pipeline.processAudio(input, this.chess.fen(), options);
    this.applyIfMatched(result);
    return result;
  }

  private applyIfMatched(result: ResolutionResult): void {
    if (result.status !== 'matched' || !result.move) {
      return;
    }

    const turnBefore = this.chess.turn();
    const moveNumber = this.chess.moveNumber();
    this.chess.move({
      from: result.move.from,
      to: result.move.to,
      promotion: result.move.promotion,
    });

    this.entries.push({
      moveNumber,
      turn: turnBefore,
      san: result.move.san,
      uci: result.move.uci,
      rawTranscript: result.rawTranscript,
      matchType: result.matchType ?? 'structured',
      confidence: result.confidence,
      fenAfter: this.chess.fen(),
    });
  }
}
