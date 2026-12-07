import { Chess } from 'chess.js';
import { preprocessSamples, TARGET_SAMPLE_RATE } from '../audio/dsp.js';
import {
  chooseOpponentMove,
  formatMoveForSpeech,
  type Difficulty,
} from '../engine/opponent.js';
import type { VoiceMoveHistoryEntry } from '../pipeline/VoiceChessSession.js';
import { resolveSpokenMove } from '../resolver/resolveMove.js';
import type {
  PipelineResult,
  ResolutionResult,
  ResolvedMove,
  TranscriptionResult,
} from '../types.js';

export type BrowserGameMode = 'ai' | 'solo';

export interface BrowserLastMoveInfo {
  from: string;
  to: string;
  san: string;
  uci: string;
  turn: 'w' | 'b';
}

export interface BrowserGameSnapshot {
  fen: string;
  turn: 'w' | 'b';
  moveNumber: number;
  history: readonly VoiceMoveHistoryEntry[];
  legalMovesCount: number;
  isCheck: boolean;
  isCheckmate: boolean;
  isDraw: boolean;
  isGameOver: boolean;
  statusText: string;
  mode: BrowserGameMode;
  difficulty: Difficulty;
  playerColor: 'w' | 'b';
  modelReady: boolean;
  lastMove: BrowserLastMoveInfo | null;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface BrowserMoveResponse {
  resolution: PipelineResult;
  spokenSummary?: string;
  aiMove?: ResolvedMove;
  aiSpokenSummary?: string;
  state: BrowserGameSnapshot;
}

const DEFAULT_STORAGE_KEY = 'blind-chess-static-state-v1';

interface PersistedState {
  fen: string;
  mode: BrowserGameMode;
  difficulty: Difficulty;
  playerColor: 'w' | 'b';
  history: VoiceMoveHistoryEntry[];
  moveInfoStack: BrowserLastMoveInfo[];
}

function buildStatusText(chess: Chess): string {
  const turnLabel = chess.turn() === 'w' ? 'White' : 'Black';
  if (chess.isCheckmate()) {
    const winner = chess.turn() === 'w' ? 'Black' : 'White';
    return `Checkmate — ${winner} wins`;
  }
  if (chess.isStalemate()) {
    return 'Draw by stalemate';
  }
  if (chess.isThreefoldRepetition()) {
    return 'Draw by threefold repetition';
  }
  if (chess.isInsufficientMaterial()) {
    return 'Draw by insufficient material';
  }
  if (chess.isDraw()) {
    return 'Draw';
  }
  if (chess.isCheck()) {
    return `${turnLabel} to move — Check`;
  }
  return `${turnLabel} to move`;
}

/**
 * Pure browser-compatible Blind Chess game controller (zero Node built-ins).
 * Handles move resolution, AI opponent replies, undo, and optional localStorage persistence.
 */
export class BrowserGameEngine {
  private chess: Chess;
  private mode: BrowserGameMode = 'ai';
  private difficulty: Difficulty = 'club';
  private playerColor: 'w' | 'b' = 'w';
  private history: VoiceMoveHistoryEntry[] = [];
  private moveInfoStack: BrowserLastMoveInfo[] = [];
  private readonly storage?: StorageLike;
  private readonly storageKey: string;

  constructor(options: { storage?: StorageLike; storageKey?: string } = {}) {
    this.chess = new Chess();
    this.storage = options.storage;
    this.storageKey = options.storageKey ?? DEFAULT_STORAGE_KEY;
    this.load();
  }

  getState(modelReady = false): BrowserGameSnapshot {
    return {
      fen: this.chess.fen(),
      turn: this.chess.turn(),
      moveNumber: this.chess.moveNumber(),
      history: [...this.history],
      legalMovesCount: this.chess.moves().length,
      isCheck: this.chess.isCheck(),
      isCheckmate: this.chess.isCheckmate(),
      isDraw: this.chess.isDraw(),
      isGameOver: this.chess.isGameOver(),
      statusText: buildStatusText(this.chess),
      mode: this.mode,
      difficulty: this.difficulty,
      playerColor: this.playerColor,
      modelReady,
      lastMove:
        this.moveInfoStack.length > 0
          ? this.moveInfoStack[this.moveInfoStack.length - 1]
          : null,
    };
  }

  newGame(
    settings: {
      mode?: BrowserGameMode;
      difficulty?: Difficulty;
      playerColor?: 'w' | 'b';
    } = {},
    modelReady = false,
  ): { aiMove?: ResolvedMove; aiSpokenSummary?: string; state: BrowserGameSnapshot } {
    if (settings.mode === 'ai' || settings.mode === 'solo') {
      this.mode = settings.mode;
    }
    if (
      settings.difficulty === 'casual' ||
      settings.difficulty === 'club' ||
      settings.difficulty === 'tactician'
    ) {
      this.difficulty = settings.difficulty;
    }
    if (settings.playerColor === 'w' || settings.playerColor === 'b') {
      this.playerColor = settings.playerColor;
    }

    this.chess.reset();
    this.history = [];
    this.moveInfoStack = [];

    const aiReply = this.maybePlayAiReply();
    this.save();
    return {
      ...aiReply,
      state: this.getState(modelReady),
    };
  }

  undo(modelReady = false): { state: BrowserGameSnapshot } {
    const pliesToUndo =
      this.mode === 'ai' &&
      this.chess.turn() === this.playerColor &&
      this.history.length >= 2
        ? 2
        : 1;

    for (let i = 0; i < pliesToUndo; i++) {
      const undone = this.chess.undo();
      if (undone) {
        this.history.pop();
        this.moveInfoStack.pop();
      }
    }
    this.save();
    return { state: this.getState(modelReady) };
  }

  submitText(transcript: string, modelReady = false): BrowserMoveResponse {
    const resolution = resolveSpokenMove(transcript, this.chess.fen());
    const spokenSummary = this.applyIfMatched(resolution);
    const aiReply = resolution.status === 'matched' ? this.maybePlayAiReply() : {};
    this.save();

    return {
      resolution,
      spokenSummary,
      ...aiReply,
      state: this.getState(modelReady),
    };
  }

  submitCandidate(uci: string, modelReady = false): BrowserMoveResponse {
    return this.submitText(uci, modelReady);
  }

  async submitAudioSamples(
    rawSamples: Float32Array,
    sampleRate: number,
    transcribeFn: (samples16k: Float32Array) => Promise<TranscriptionResult>,
    modelReady = true,
  ): Promise<BrowserMoveResponse> {
    const fenBefore = this.chess.fen();
    const audio = preprocessSamples(rawSamples, sampleRate);
    const audioMeta = {
      sampleRate: audio.sampleRate,
      durationMs: audio.durationMs,
      rms: audio.rms,
      isSilent: audio.isSilent,
    };

    if (audio.isSilent) {
      return {
        resolution: {
          status: 'silent',
          confidence: 0,
          parsed: {
            kind: 'unknown',
            rawText: '',
            normalizedText: '',
          },
          rawTranscript: '',
          fenBefore,
          reason: 'Audio input was silent or below speech duration threshold.',
          audio: audioMeta,
        },
        state: this.getState(modelReady),
      };
    }

    const asr = await transcribeFn(audio.samples);
    const baseResolution = resolveSpokenMove(asr.text, fenBefore);
    const spokenSummary = this.applyIfMatched(baseResolution);
    const aiReply = baseResolution.status === 'matched' ? this.maybePlayAiReply() : {};
    this.save();

    return {
      resolution: {
        ...baseResolution,
        audio: audioMeta,
        asr,
      },
      spokenSummary,
      ...aiReply,
      state: this.getState(true),
    };
  }

  private applyIfMatched(result: ResolutionResult): string | undefined {
    if (result.status !== 'matched' || !result.move) {
      return undefined;
    }

    const turnBefore = this.chess.turn();
    const moveNumber = this.chess.moveNumber();
    this.chess.move({
      from: result.move.from,
      to: result.move.to,
      promotion: result.move.promotion,
    });

    this.history.push({
      moveNumber,
      turn: turnBefore,
      san: result.move.san,
      uci: result.move.uci,
      rawTranscript: result.rawTranscript,
      matchType: result.matchType ?? 'structured',
      confidence: result.confidence,
      fenAfter: this.chess.fen(),
    });

    this.moveInfoStack.push({
      from: result.move.from,
      to: result.move.to,
      san: result.move.san,
      uci: result.move.uci,
      turn: turnBefore,
    });

    return formatMoveForSpeech(result.move.san, turnBefore);
  }

  private maybePlayAiReply(): {
    aiMove?: ResolvedMove;
    aiSpokenSummary?: string;
  } {
    if (
      this.mode !== 'ai' ||
      this.chess.isGameOver() ||
      this.chess.turn() === this.playerColor
    ) {
      return {};
    }

    const aiPick = chooseOpponentMove(this.chess.fen(), this.difficulty);
    if (!aiPick) {
      return {};
    }

    const aiRes = resolveSpokenMove(aiPick.uci, this.chess.fen());
    if (aiRes.status === 'matched' && aiRes.move) {
      const aiSpokenSummary = this.applyIfMatched(aiRes);
      return {
        aiMove: aiRes.move,
        aiSpokenSummary,
      };
    }

    return {};
  }

  private save(): void {
    if (!this.storage) return;
    try {
      const payload: PersistedState = {
        fen: this.chess.fen(),
        mode: this.mode,
        difficulty: this.difficulty,
        playerColor: this.playerColor,
        history: this.history,
        moveInfoStack: this.moveInfoStack,
      };
      this.storage.setItem(this.storageKey, JSON.stringify(payload));
    } catch {
      // Ignore quota / private mode storage errors
    }
  }

  private load(): void {
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(this.storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      if (parsed.fen) {
        this.chess.load(parsed.fen);
      }
      if (parsed.mode === 'ai' || parsed.mode === 'solo') {
        this.mode = parsed.mode;
      }
      if (
        parsed.difficulty === 'casual' ||
        parsed.difficulty === 'club' ||
        parsed.difficulty === 'tactician'
      ) {
        this.difficulty = parsed.difficulty;
      }
      if (parsed.playerColor === 'w' || parsed.playerColor === 'b') {
        this.playerColor = parsed.playerColor;
      }
      if (Array.isArray(parsed.history)) {
        this.history = parsed.history;
      }
      if (Array.isArray(parsed.moveInfoStack)) {
        this.moveInfoStack = parsed.moveInfoStack;
      }
    } catch {
      this.chess.reset();
      this.history = [];
      this.moveInfoStack = [];
    }
  }
}

export { TARGET_SAMPLE_RATE };
