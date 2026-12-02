import fs from 'node:fs/promises';
import path from 'node:path';
import { env, pipeline } from '@huggingface/transformers';

const MODEL_ID = 'atamano/whisper-chess-tiny';
const MODELS_DIR = path.resolve(process.cwd(), 'models');

async function walkFiles(dir: string): Promise<Array<{ file: string; bytes: number }>> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const results: Array<{ file: string; bytes: number }> = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await walkFiles(fullPath)));
    } else if (entry.isFile()) {
      const stat = await fs.stat(fullPath);
      results.push({ file: path.relative(MODELS_DIR, fullPath), bytes: stat.size });
    }
  }
  return results;
}

async function main(): Promise<void> {
  await fs.mkdir(MODELS_DIR, { recursive: true });

  env.cacheDir = MODELS_DIR;
  env.allowLocalModels = true;
  env.allowRemoteModels = true;

  console.log(`Downloading ${MODEL_ID} (INT8 ONNX) into ${MODELS_DIR}...`);

  const transcriber = await pipeline('automatic-speech-recognition', MODEL_ID, {
    dtype: {
      encoder_model: 'int8',
      decoder_model_merged: 'int8',
    },
  });

  if (typeof (transcriber as { dispose?: () => Promise<void> }).dispose === 'function') {
    await (transcriber as { dispose: () => Promise<void> }).dispose();
  }

  const files = await walkFiles(MODELS_DIR);
  let totalBytes = 0;
  console.log('\nDownloaded model files:');
  for (const item of files.sort((a, b) => a.file.localeCompare(b.file))) {
    totalBytes += item.bytes;
    const mb = (item.bytes / (1024 * 1024)).toFixed(2);
    console.log(`  - ${item.file} (${mb} MB)`);
  }
  console.log(`\nTotal size: ${(totalBytes / (1024 * 1024)).toFixed(2)} MB`);
}

main().catch((err) => {
  console.error('Failed to download model:', err);
  process.exit(1);
});
