import fs from 'node:fs/promises';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { Chess } from 'chess.js';
import { WhisperChessRecognizer } from './asr/whisperChessEngine.js';
import {
  chooseOpponentMove,
  formatMoveForSpeech,
  type Difficulty,
} from './engine/opponent.js';
import { SpokenChessPipeline } from './pipeline/SpokenChessPipeline.js';
import { VoiceChessSession, type VoiceMoveHistoryEntry } from './pipeline/VoiceChessSession.js';
import type { PipelineResult, ResolutionResult, ResolvedMove, SpeechRecognizer } from './types.js';

export type GameMode = 'ai' | 'solo';

export interface LastMoveInfo {
  from: string;
  to: string;
  san: string;
  uci: string;
  turn: 'w' | 'b';
}

export interface GameStateSnapshot {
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
  mode: GameMode;
  difficulty: Difficulty;
  playerColor: 'w' | 'b';
  modelReady: boolean;
  lastMove: LastMoveInfo | null;
}

export interface CreateAppServerOptions {
  recognizer?: SpeechRecognizer;
  publicDir?: string;
  autoWarmup?: boolean;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_JSON_BYTES = 256 * 1024; // 256 KB
const SESSION_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const MAX_SESSIONS = 500;

interface SessionEntry {
  session: VoiceChessSession;
  mode: GameMode;
  difficulty: Difficulty;
  playerColor: 'w' | 'b';
  moveInfoStack: LastMoveInfo[];
  lastAccessedAt: number;
}

function resolveSessionId(req: IncomingMessage): string {
  const raw = req.headers['x-session-id'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) return 'default';
  const cleaned = value.trim().slice(0, 128);
  return cleaned || 'default';
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readBodyBuffer(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error(`Payload exceeds ${maxBytes} byte limit`);
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  const buf = await readBodyBuffer(req, MAX_JSON_BYTES);
  if (buf.length === 0) return {} as T;
  return JSON.parse(buf.toString('utf8')) as T;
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

export interface AppServerHandle {
  server: http.Server;
  start(port?: number, host?: string): Promise<number>;
  stop(): Promise<void>;
  getState(sessionId?: string): GameStateSnapshot;
}

export function createAppServer(options: CreateAppServerOptions = {}): AppServerHandle {
  const recognizer = options.recognizer ?? new WhisperChessRecognizer({ offline: true });
  const pipeline = new SpokenChessPipeline({ recognizer });
  const publicDir = path.resolve(options.publicDir ?? path.join(process.cwd(), 'public'));

  const sessions = new Map<string, SessionEntry>();
  let modelReady = false;

  if (options.autoWarmup !== false) {
    void pipeline
      .warmup()
      .then(() => {
        modelReady = true;
      })
      .catch((err) => {
        console.error('Model warmup error:', err);
      });
  }

  function pruneExpiredSessions(now: number): void {
    for (const [id, entry] of sessions) {
      if (now - entry.lastAccessedAt > SESSION_TTL_MS) {
        sessions.delete(id);
      }
    }
    while (sessions.size >= MAX_SESSIONS) {
      let oldestId: string | null = null;
      let oldestTime = Infinity;
      for (const [id, entry] of sessions) {
        if (entry.lastAccessedAt < oldestTime) {
          oldestTime = entry.lastAccessedAt;
          oldestId = id;
        }
      }
      if (!oldestId) break;
      sessions.delete(oldestId);
    }
  }

  function getOrCreateSession(sessionId = 'default'): SessionEntry {
    const now = Date.now();
    const existing = sessions.get(sessionId);
    if (existing) {
      existing.lastAccessedAt = now;
      return existing;
    }

    pruneExpiredSessions(now);
    const created: SessionEntry = {
      session: new VoiceChessSession(pipeline),
      mode: 'ai',
      difficulty: 'club',
      playerColor: 'w',
      moveInfoStack: [],
      lastAccessedAt: now,
    };
    sessions.set(sessionId, created);
    return created;
  }

  function getState(sessionId = 'default'): GameStateSnapshot {
    const entry = getOrCreateSession(sessionId);
    const chess = new Chess(entry.session.fen);
    return {
      fen: entry.session.fen,
      turn: entry.session.turn,
      moveNumber: chess.moveNumber(),
      history: entry.session.history,
      legalMovesCount: chess.moves().length,
      isCheck: chess.isCheck(),
      isCheckmate: chess.isCheckmate(),
      isDraw: chess.isDraw(),
      isGameOver: chess.isGameOver(),
      statusText: buildStatusText(chess),
      mode: entry.mode,
      difficulty: entry.difficulty,
      playerColor: entry.playerColor,
      modelReady,
      lastMove:
        entry.moveInfoStack.length > 0
          ? entry.moveInfoStack[entry.moveInfoStack.length - 1]
          : null,
    };
  }

  function recordMatchedMove(entry: SessionEntry, result: ResolutionResult): string | undefined {
    if (result.status !== 'matched' || !result.move) {
      return undefined;
    }
    const lastHistory = entry.session.history[entry.session.history.length - 1];
    const turn = lastHistory?.turn ?? (entry.session.turn === 'w' ? 'b' : 'w');
    entry.moveInfoStack.push({
      from: result.move.from,
      to: result.move.to,
      san: result.move.san,
      uci: result.move.uci,
      turn,
    });
    return formatMoveForSpeech(result.move.san, turn);
  }

  function maybePlayAiReply(entry: SessionEntry): {
    aiMove?: ResolvedMove;
    aiSpokenSummary?: string;
  } {
    if (entry.mode !== 'ai' || entry.session.isGameOver || entry.session.turn === entry.playerColor) {
      return {};
    }
    const aiPick = chooseOpponentMove(entry.session.fen, entry.difficulty);
    if (!aiPick) {
      return {};
    }
    const aiRes = entry.session.submitTranscript(aiPick.uci);
    if (aiRes.status === 'matched' && aiRes.move) {
      const aiSpokenSummary = recordMatchedMove(entry, aiRes);
      return {
        aiMove: aiRes.move,
        aiSpokenSummary,
      };
    }
    return {};
  }

  async function handleStatic(reqPath: string, res: ServerResponse): Promise<void> {
    const cleanPath = reqPath === '/' ? '/index.html' : reqPath;
    const decoded = decodeURIComponent(cleanPath);
    const resolved = path.resolve(publicDir, `.${decoded}`);

    // Prevent directory traversal outside publicDir
    if (resolved !== publicDir && !resolved.startsWith(`${publicDir}${path.sep}`)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    try {
      const data = await fs.readFile(resolved);
      const ext = path.extname(resolved).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
        'Cache-Control': 'no-cache',
      });
      res.end(data);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    }
  }

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url ?? '/', 'http://localhost');
    const pathname = urlObj.pathname;
    const method = (req.method ?? 'GET').toUpperCase();

    try {
      if (method === 'GET' && pathname === '/health') {
        sendJson(res, 200, {
          ok: true,
          modelReady,
          activeSessions: sessions.size,
        });
        return;
      }

      const sessionId = resolveSessionId(req);

      if (method === 'GET' && pathname === '/api/state') {
        sendJson(res, 200, getState(sessionId));
        return;
      }

      if (method === 'POST' && pathname === '/api/game/new') {
        const entry = getOrCreateSession(sessionId);
        const body = await readJsonBody<{
          mode?: GameMode;
          difficulty?: Difficulty;
          playerColor?: 'w' | 'b';
        }>(req);

        if (body.mode === 'ai' || body.mode === 'solo') entry.mode = body.mode;
        if (body.difficulty === 'casual' || body.difficulty === 'club' || body.difficulty === 'tactician') {
          entry.difficulty = body.difficulty;
        }
        if (body.playerColor === 'w' || body.playerColor === 'b') {
          entry.playerColor = body.playerColor;
        }

        entry.session.reset();
        entry.moveInfoStack.length = 0;

        const aiReply = maybePlayAiReply(entry);
        sendJson(res, 200, {
          ...aiReply,
          state: getState(sessionId),
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/game/undo') {
        const entry = getOrCreateSession(sessionId);
        const pliesToUndo =
          entry.mode === 'ai' &&
          entry.session.turn === entry.playerColor &&
          entry.session.history.length >= 2
            ? 2
            : 1;

        for (let i = 0; i < pliesToUndo; i++) {
          const undone = entry.session.undo();
          if (undone) {
            entry.moveInfoStack.pop();
          }
        }
        sendJson(res, 200, { state: getState(sessionId) });
        return;
      }

      if (method === 'POST' && pathname === '/api/move/text') {
        const entry = getOrCreateSession(sessionId);
        const body = await readJsonBody<{ transcript?: string }>(req);
        const transcript = typeof body.transcript === 'string' ? body.transcript : '';
        const resolution = entry.session.submitTranscript(transcript);
        const spokenSummary = recordMatchedMove(entry, resolution);
        const aiReply = resolution.status === 'matched' ? maybePlayAiReply(entry) : {};

        sendJson(res, 200, {
          resolution,
          spokenSummary,
          ...aiReply,
          state: getState(sessionId),
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/move/candidate') {
        const entry = getOrCreateSession(sessionId);
        const body = await readJsonBody<{ uci?: string }>(req);
        const uci = typeof body.uci === 'string' ? body.uci : '';
        const resolution = entry.session.submitTranscript(uci);
        const spokenSummary = recordMatchedMove(entry, resolution);
        const aiReply = resolution.status === 'matched' ? maybePlayAiReply(entry) : {};

        sendJson(res, 200, {
          resolution,
          spokenSummary,
          ...aiReply,
          state: getState(sessionId),
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/move/audio') {
        const entry = getOrCreateSession(sessionId);
        const wavBuffer = await readBodyBuffer(req, MAX_AUDIO_BYTES);
        if (wavBuffer.length === 0) {
          sendJson(res, 400, { error: 'Empty audio payload' });
          return;
        }
        const resolution: PipelineResult = await entry.session.submitAudio(wavBuffer);
        modelReady = true;
        console.info(
          `[audio] session=${sessionId} bytes=${wavBuffer.length} dur=${Math.round(resolution.audio?.durationMs ?? 0)}ms rms=${(resolution.audio?.rms ?? 0).toFixed(3)} raw=${JSON.stringify(resolution.rawTranscript)} status=${resolution.status} san=${resolution.move?.san ?? '-'} asr=${resolution.asr?.durationMs ?? 0}ms`,
        );
        const spokenSummary = recordMatchedMove(entry, resolution);
        const aiReply = resolution.status === 'matched' ? maybePlayAiReply(entry) : {};

        sendJson(res, 200, {
          resolution,
          spokenSummary,
          ...aiReply,
          state: getState(sessionId),
        });
        return;
      }

      if (method === 'GET') {
        await handleStatic(pathname, res);
        return;
      }

      sendJson(res, 405, { error: 'Method not allowed' });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Internal server error';
      sendJson(res, 500, { error: message });
    }
  });

  return {
    server,
    getState,
    async start(port = 3000, host = '0.0.0.0'): Promise<number> {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.off('error', reject);
          const addr = server.address();
          const boundPort = typeof addr === 'object' && addr ? addr.port : port;
          resolve(boundPort);
        });
      });
    },
    async stop(): Promise<void> {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      });
      await pipeline.dispose();
    },
  };
}
