export * from './types.js';
export { decodeWav, encodeWav, type DecodedWav } from './audio/wav.js';
export {
  TARGET_SAMPLE_RATE,
  computeRms,
  highPassAndRemoveDc,
  resampleTo16k,
  trimSilence,
  normalizePeak,
  normalizeRms,
  preprocessSamples,
  preprocessAudio,
  type TrimSilenceOptions,
} from './audio/preprocess.js';
export {
  WhisperChessRecognizer,
  type WhisperChessRecognizerOptions,
} from './asr/whisperChessEngine.js';
export {
  normalizeUtterance,
  mapPieceWord,
  mapFileWord,
  mapRankWord,
  isCaptureWord,
  isPromotionKeyword,
  type NormalizedUtterance,
} from './parser/normalize.js';
export { parseSpokenMove } from './parser/parseMove.js';
export {
  stripSanAnnotations,
  weightedSanDistance,
  findFuzzyLegalMatch,
  type FuzzyMatchOutcome,
} from './resolver/fuzzy.js';
export { resolveSpokenMove } from './resolver/resolveMove.js';
export {
  SpokenChessPipeline,
  type SpokenChessPipelineOptions,
} from './pipeline/SpokenChessPipeline.js';
export {
  VoiceChessSession,
  type VoiceMoveHistoryEntry,
} from './pipeline/VoiceChessSession.js';
export {
  chooseOpponentMove,
  formatMoveForSpeech,
  type Difficulty,
} from './engine/opponent.js';
export {
  createAppServer,
  type AppServerHandle,
  type CreateAppServerOptions,
  type GameMode,
  type GameStateSnapshot,
  type LastMoveInfo,
} from './server.js';
