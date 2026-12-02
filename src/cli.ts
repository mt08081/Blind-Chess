import { Chess } from 'chess.js';
import { WhisperChessRecognizer } from './asr/whisperChessEngine.js';
import { SpokenChessPipeline } from './pipeline/SpokenChessPipeline.js';
import { resolveSpokenMove } from './resolver/resolveMove.js';

function parseArgs(argv: string[]): {
  text?: string;
  wav?: string;
  fen: string;
} {
  let text: string | undefined;
  let wav: string | undefined;
  let fen = new Chess().fen();

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--text' && argv[i + 1]) {
      text = argv[++i];
    } else if (arg === '--wav' && argv[i + 1]) {
      wav = argv[++i];
    } else if (arg === '--fen' && argv[i + 1]) {
      fen = argv[++i];
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage:\n  tsx src/cli.ts --text "knight f 3" [--fen "<FEN>"]\n  tsx src/cli.ts --wav path/to/move.wav [--fen "<FEN>"]',
      );
      process.exit(0);
    }
  }

  if (!text && !wav) {
    console.error('Error: provide either --text "<utterance>" or --wav <path>.');
    process.exit(1);
  }

  return { text, wav, fen };
}

async function main(): Promise<void> {
  const { text, wav, fen } = parseArgs(process.argv.slice(2));

  if (text !== undefined) {
    const result = resolveSpokenMove(text, fen);
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  const recognizer = new WhisperChessRecognizer({ offline: true });
  const pipeline = new SpokenChessPipeline({ recognizer });

  try {
    const result = await pipeline.processAudio(wav!, fen);
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await pipeline.dispose();
  }
}

main().catch((err) => {
  console.error('CLI error:', err);
  process.exit(1);
});
