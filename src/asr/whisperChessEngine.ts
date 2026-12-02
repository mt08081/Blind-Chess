import path from 'node:path';
import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';
import { resampleTo16k, TARGET_SAMPLE_RATE } from '../audio/preprocess.js';
import type { SpeechRecognizer, TranscriptionResult } from '../types.js';

export interface WhisperChessRecognizerOptions {
  modelId?: string;
  modelDir?: string;
  offline?: boolean;
  language?: string;
  quantization?: 'int8' | 'fp32';
}

/**
 * Offline-capable speech recognizer powered by `atamano/whisper-chess-tiny` (CC BY-NC-SA 4.0)
 * running via `@huggingface/transformers` + ONNX Runtime.
 */
export class WhisperChessRecognizer implements SpeechRecognizer {
  readonly name = 'whisper-chess-tiny';

  private readonly modelId: string;
  private readonly modelDir: string;
  private readonly offline: boolean;
  private readonly language: string;
  private readonly quantization: 'int8' | 'fp32';

  private pipelinePromise: Promise<AutomaticSpeechRecognitionPipeline> | null = null;
  private activePipeline: AutomaticSpeechRecognitionPipeline | null = null;

  constructor(options: WhisperChessRecognizerOptions = {}) {
    this.modelId = options.modelId ?? 'atamano/whisper-chess-tiny';
    this.modelDir = path.resolve(options.modelDir ?? path.join(process.cwd(), 'models'));
    this.offline = options.offline ?? true;
    this.language = options.language ?? 'en';
    this.quantization = options.quantization ?? 'int8';
  }

  private async getPipeline(): Promise<AutomaticSpeechRecognitionPipeline> {
    if (this.pipelinePromise) {
      return this.pipelinePromise;
    }

    this.pipelinePromise = (async () => {
      env.cacheDir = this.modelDir;
      env.localModelPath = this.modelDir;
      env.allowLocalModels = true;
      env.allowRemoteModels = !this.offline;

      const dtype =
        this.quantization === 'int8'
          ? {
              encoder_model: 'int8' as const,
              decoder_model_merged: 'int8' as const,
            }
          : 'fp32';

      const instance = await pipeline('automatic-speech-recognition', this.modelId, {
        dtype,
        local_files_only: this.offline,
      });

      this.activePipeline = instance;
      return instance;
    })();

    return this.pipelinePromise;
  }

  async warmup(): Promise<void> {
    await this.getPipeline();
  }

  async transcribe(
    samples: Float32Array,
    sampleRate = TARGET_SAMPLE_RATE,
  ): Promise<TranscriptionResult> {
    const start = performance.now();
    const audio16k =
      sampleRate === TARGET_SAMPLE_RATE ? samples : resampleTo16k(samples, sampleRate);

    const asr = await this.getPipeline();
    const output = await asr(audio16k, {
      language: this.language,
      task: 'transcribe',
    });

    const text = Array.isArray(output)
      ? output.map((item) => item.text).join(' ').trim()
      : (output.text ?? '').trim();

    return {
      text,
      engine: this.name,
      durationMs: Math.round(performance.now() - start),
    };
  }

  async dispose(): Promise<void> {
    const instance = this.activePipeline;
    this.activePipeline = null;
    this.pipelinePromise = null;
    if (instance && typeof (instance as { dispose?: () => Promise<void> }).dispose === 'function') {
      await (instance as { dispose: () => Promise<void> }).dispose();
    }
  }
}
