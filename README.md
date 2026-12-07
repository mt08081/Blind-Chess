---
title: Blind Chess
emoji: "♟️"
colorFrom: green
colorTo: yellow
sdk: static
app_file: docs/index.html
pinned: false
---

# Blind Chess — Spoken Chess Notation Pipeline & UI/UX Skills

This workspace contains:
1. **Curated UI/UX Agent Skills** stored in `.agents/skills/` for designing and auditing the Blind Chess interface.
2. **An offline-capable Spoken Chess Notation Pipeline** written in TypeScript (Node ESM) powered by the free pre-built **`atamano/whisper-chess-tiny`** INT8 ONNX model and `chess.js`.

---

## 1. Installed UI/UX Skills (`.agents/skills/`)

- [`.agents/skills/frontend-design/SKILL.md`](./.agents/skills/frontend-design/SKILL.md) — Aesthetic direction, palette/typography planning, and anti-template design workflow (from `anthropics/skills`).
- [`.agents/skills/ui-ux-pro-max/SKILL.md`](./.agents/skills/ui-ux-pro-max/SKILL.md) — Searchable local UI/UX design system intelligence (`scripts/search.py` + `data/*.csv` covering styles, palettes, font pairings, accessibility, and stack rules, from `nextlevelbuilder/ui-ux-pro-max-skill`).
- [`.agents/skills/web-design-guidelines/SKILL.md`](./.agents/skills/web-design-guidelines/SKILL.md) — Accessibility, focus, interaction, typography, and layout compliance checklist (from `vercel-labs/agent-skills`).

---

## 2. Spoken Chess Speech Recognition Model

- **Model:** [`atamano/whisper-chess-tiny`](https://huggingface.co/atamano/whisper-chess-tiny) (fine-tuned `openai/whisper-tiny` for chess notation, INT8 ONNX ~62.76 MB).
- **Offline Cache Location:** `./models/atamano/whisper-chess-tiny/`
- **License Notice:** **`atamano/whisper-chess-tiny` is licensed under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)** (free for personal, educational, and non-commercial use; commercial use requires permission from the model author).
- To re-download the model weights into `./models/`:
  ```bash
  npm run download-model
  ```

---

## 3. Pipeline Architecture

```text
Audio (WAV / Float32Array / file path)
  -> preprocessAudio (decode RIFF/WAVE, mono downmix, resample to 16 kHz, silence gate, trim + pad, peak normalize)
  -> WhisperChessRecognizer (offline ONNX via @huggingface/transformers)
  -> parseSpokenMove (SAN, Whisper punctuation/capitalization, spoken English, NATO phonetic, homophones, UCI, castling, promotions, disambiguation)
  -> resolveSpokenMove (4-tier chess.js legal move resolver: Exact SAN -> UCI -> Structured Intent -> Phonetic Fuzzy Fallback with ambiguity guardrail)
  -> ResolutionResult / PipelineResult (matched | ambiguous | illegal | unparseable | silent)
```

---

## 4. Usage

### Programmatic TypeScript API

```ts
import {
  SpokenChessPipeline,
  VoiceChessSession,
  WhisperChessRecognizer,
} from './src/index.js';

const recognizer = new WhisperChessRecognizer({ offline: true });
const pipeline = new SpokenChessPipeline({ recognizer });
const session = new VoiceChessSession(pipeline);

// From a WAV audio file (100% offline)
const moveResult = await session.submitAudio('tests/fixtures/audio/nf3.wav');
console.log(moveResult.status, moveResult.move?.san); // "matched" "Nf3"

// Or directly from text/transcript
const textResult = session.submitTranscript('knight to c6');
console.log(textResult.status, textResult.move?.san); // "matched" "Nc6"

await pipeline.dispose();
```

### Live Push-to-Talk Interactive Web Game

```bash
# Start the local web app + offline ASR server on http://localhost:3000
npm run dev
```

Features:
- **Push-to-Talk Acoustic Medallion**: Hold `Space` (or press-and-hold the mic button), or switch to **Tap to Talk** mode.
- **Board Visibility Modes**: Switch between **Blindfold** (with **Hold to Peek / `P`**), **Grid** (coordinates only), and **Full** (complete board).
- **Built-In Chess Opponent**: Play against Casual, Club, or Tactician AI (or Pass & Play) as White or Black, with spoken Web Speech move announcements (`R` repeats the last move).

### CLI

```bash
# Resolve text utterance against starting position or custom FEN
npx tsx src/cli.ts --text "knight takes f3" --fen "rnbqkbnr/ppp1pppp/8/8/8/5p2/PPPP1PPP/RNBQKBNR w KQkq - 0 1"

# Transcribe and resolve a WAV file using the offline model
npx tsx src/cli.ts --wav tests/fixtures/audio/nf3.wav
```

---

## 5. Verification & Tests

```bash
# Typecheck
npm run typecheck

# Compile to dist/
npm run build

# Run all unit + offline real-model integration tests
npm test

# Run unit tests only
npm run test:unit

# Run offline whisper-chess-tiny integration tests only
npm run test:integration
```
