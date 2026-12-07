import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAppServer, WhisperChessRecognizer, type AppServerHandle } from '../src/index.js';

describe('Blind Chess HTTP server & API integration', () => {
  let app: AppServerHandle;
  let baseUrl: string;

  beforeAll(async () => {
    const recognizer = new WhisperChessRecognizer({
      offline: true,
      modelDir: path.resolve(process.cwd(), 'models'),
    });
    await recognizer.warmup();

    app = createAppServer({
      recognizer,
      autoWarmup: false,
    });
    const port = await app.start(0);
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await app.stop();
  });

  it('serves static HTML and initial game state', async () => {
    const htmlRes = await fetch(`${baseUrl}/`);
    expect(htmlRes.status).toBe(200);
    const html = await htmlRes.text();
    expect(html).toContain('Blind Chess');
    expect(html).toContain('ptt-button');

    const stateRes = await fetch(`${baseUrl}/api/state`);
    expect(stateRes.status).toBe(200);
    const state = await stateRes.json();
    expect(state.turn).toBe('w');
    expect(state.history).toEqual([]);
  });

  it('handles text moves with AI reply, undo, and illegal moves', async () => {
    await fetch(`${baseUrl}/api/game/new`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'ai', difficulty: 'casual', playerColor: 'w' }),
    });

    const moveRes = await fetch(`${baseUrl}/api/move/text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcript: 'e four' }),
    });
    const moveData = await moveRes.json();
    expect(moveData.resolution.status).toBe('matched');
    expect(moveData.resolution.move.san).toBe('e4');
    expect(moveData.aiMove).toBeDefined();
    expect(moveData.state.history).toHaveLength(2);
    expect(moveData.state.turn).toBe('w');

    const illegalRes = await fetch(`${baseUrl}/api/move/text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcript: 'castle kingside' }),
    });
    const illegalData = await illegalRes.json();
    expect(illegalData.resolution.status).toBe('illegal');
    expect(illegalData.state.history).toHaveLength(2);

    const undoRes = await fetch(`${baseUrl}/api/game/undo`, { method: 'POST' });
    const undoData = await undoRes.json();
    expect(undoData.state.history).toHaveLength(0);
    expect(undoData.state.turn).toBe('w');
  });

  it('handles ambiguous moves and resolves selected candidate in solo mode', async () => {
    await fetch(`${baseUrl}/api/game/new`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'solo' }),
    });

    // Clear path for both knights? Use two knights reaching d2 via 1.e4 e5 2.Ne2 Nc6? No, 1.Nf3 e5 2.e3 d5 3.Be2 Nc6 4.O-O...
    // Easier: 1.e4 e5 2.Nc3 Nc6 3.Nge2 -> now neither reaches d2 except Nc3? Wait: play 1.d4 d5 2.Nc3 Nc6 3.Nf3 Nf6; actually "castle" after clearing both sides is quickest!
    for (const m of ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'd3', 'd6', 'Nc3', 'Nf6', 'Be3', 'Be6', 'Qd2', 'Qd7']) {
      await fetch(`${baseUrl}/api/move/text`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcript: m }),
      });
    }

    // Both O-O and O-O-O are legal for White here!
    const ambigRes = await fetch(`${baseUrl}/api/move/text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcript: 'castle' }),
    });
    const ambigData = await ambigRes.json();
    expect(ambigData.resolution.status).toBe('ambiguous');
    expect(ambigData.resolution.candidates.map((c: { san: string }) => c.san)).toEqual(['O-O', 'O-O-O']);

    const candRes = await fetch(`${baseUrl}/api/move/candidate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uci: 'e1g1' }),
    });
    const candData = await candRes.json();
    expect(candData.resolution.status).toBe('matched');
    expect(candData.resolution.move.san).toBe('O-O');
  });

  it('processes real WAV audio through offline whisper-chess-tiny over HTTP', async () => {
    await fetch(`${baseUrl}/api/game/new`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'ai', difficulty: 'casual', playerColor: 'w' }),
    });

    const wavBytes = await fs.readFile(path.resolve(process.cwd(), 'tests/fixtures/audio/nf3.wav'));
    const audioRes = await fetch(`${baseUrl}/api/move/audio`, {
      method: 'POST',
      headers: { 'Content-Type': 'audio/wav' },
      body: wavBytes,
    });
    expect(audioRes.status).toBe(200);
    const data = await audioRes.json();
    expect(data.resolution.status).toBe('matched');
    expect(data.resolution.move.san).toBe('Nf3');
    expect(data.aiMove).toBeDefined();
    expect(data.state.history).toHaveLength(2);
  });

  it('lets AI play first immediately when starting a new game as Black', async () => {
    const res = await fetch(`${baseUrl}/api/game/new`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'ai', difficulty: 'club', playerColor: 'b' }),
    });
    const data = await res.json();
    expect(data.aiMove).toBeDefined();
    expect(data.state.history).toHaveLength(1);
    expect(data.state.turn).toBe('b');
  });

  it('exposes /health and isolates game state per X-Session-Id header', async () => {
    const healthRes = await fetch(`${baseUrl}/health`);
    expect(healthRes.status).toBe(200);
    const health = await healthRes.json();
    expect(health.ok).toBe(true);
    expect(typeof health.activeSessions).toBe('number');

    await fetch(`${baseUrl}/api/game/new`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Session-Id': 'player-alpha' },
      body: JSON.stringify({ mode: 'solo' }),
    });
    await fetch(`${baseUrl}/api/game/new`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Session-Id': 'player-beta' },
      body: JSON.stringify({ mode: 'solo' }),
    });

    await fetch(`${baseUrl}/api/move/text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Session-Id': 'player-alpha' },
      body: JSON.stringify({ transcript: 'e4' }),
    });

    const alphaState = await (
      await fetch(`${baseUrl}/api/state`, { headers: { 'X-Session-Id': 'player-alpha' } })
    ).json();
    const betaState = await (
      await fetch(`${baseUrl}/api/state`, { headers: { 'X-Session-Id': 'player-beta' } })
    ).json();

    expect(alphaState.history).toHaveLength(1);
    expect(alphaState.history[0].san).toBe('e4');
    expect(betaState.history).toHaveLength(0);
    expect(betaState.turn).toBe('w');
  });
});
