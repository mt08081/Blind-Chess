import { Chess } from 'chess.js';
import { preprocessAudio } from '../audio/preprocess.js';
import { resolveSpokenMove } from '../resolver/resolveMove.js';
import type {
  AudioInput,
  PipelineResult,
  PreprocessOptions,
  ResolutionResult,
  ResolveOptions,
  SpeechRecognizer,
} from '../types.js';

export interface SpokenChessPipelineOptions {
  recognizer: SpeechRecognizer;
  preprocess?: PreprocessOptions;
  resolve?: ResolveOptions;
}

/**
 * End-to-end spoken chess move recognition and legal-move resolution pipeline:
 * Audio -> Preprocess (16 kHz mono WAV/PCM, trim, normalize) -> ASR -> Parser -> Chess Legal Resolver.
 */
export class SpokenChessPipeline {
  private readonly recognizer: SpeechRecognizer;
  private readonly defaultPreprocess: PreprocessOptions;
  private readonly defaultResolve: ResolveOptions;

  constructor(options: SpokenChessPipelineOptions) {
    this.recognizer = options.recognizer;
    this.defaultPreprocess = options.preprocess ?? {};
    this.defaultResolve = options.resolve ?? {};
  }

  async warmup(): Promise<void> {
    if (this.recognizer.warmup) {
      await this.recognizer.warmup();
    }
  }

  async dispose(): Promise<void> {
    if (this.recognizer.dispose) {
      await this.recognizer.dispose();
    }
  }

  /**
   * Process a raw transcript directly (useful for testing, typed fallback, or external ASR).
   */
  processTranscript(
    transcript: string,
    fen = new Chess().fen(),
    options?: ResolveOptions,
  ): ResolutionResult {
    return resolveSpokenMove(transcript, fen, {
      ...this.defaultResolve,
      ...options,
    });
  }

  /**
   * Process audio input (file path, WAV Buffer/Uint8Array, or Float32Array) against a board FEN.
   */
  async processAudio(
    input: AudioInput,
    fen = new Chess().fen(),
    options?: {
      preprocess?: PreprocessOptions;
      resolve?: ResolveOptions;
    },
  ): Promise<PipelineResult> {
    const chess = new Chess(fen);
    const fenBefore = chess.fen();

    const audio = await preprocessAudio(input, {
      ...this.defaultPreprocess,
      ...options?.preprocess,
    });

    const audioMeta = {
      sampleRate: audio.sampleRate,
      durationMs: audio.durationMs,
      rms: audio.rms,
      isSilent: audio.isSilent,
    };

    if (audio.isSilent) {
      return {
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
      };
    }

    const asr = await this.recognizer.transcribe(audio.samples, audio.sampleRate);
    const resolution = this.processTranscript(asr.text, fenBefore, options?.resolve);

    return {
      ...resolution,
      audio: audioMeta,
      asr,
    };
  }
}
