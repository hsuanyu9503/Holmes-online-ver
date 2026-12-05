// Worker 入口：HTTP API、WebSocket 升級轉交、靜態網頁。
//
//   POST /api/session                  建立或沿用玩家身分 → { playerId, token }
//   POST /api/rooms                    建立房間（需 token）→ { code }
//   GET  /api/rooms/:code              查詢房間是否存在
//   POST /api/rooms/:code/join         以暱稱加入（需 token）
//   POST /api/rooms/:code/reclaim      換裝置申請回到座位（需 token）
//   GET  /ws/:code?token=...           升級為 WebSocket，轉交該房間的 GameRoom
//   POST /api/voice-spike/*            P4 語音技術驗證（需 SPIKE_KEY，驗證後移除）
//   其他                               靜態網頁（ASSETS）

import { isRoomCode, newPlayerId, newRoomCode, signToken, verifyToken } from './auth.ts';
import type { Settings } from '../../packages/game-core/src/index.ts';
import { handleVoiceSpike, type SpikeEnv } from './voice/spike.ts';

export { GameRoom } from './game-room.ts';

export interface Env extends SpikeEnv {
  GAME_ROOM: DurableObjectNamespace;
  TOKEN_SECRET: string;
  ASSETS?: Fetcher;
}

const NAME_MAX = 24;

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

function roomStub(env: Env, code: string): DurableObjectStub {
  return env.GAME_ROOM.get(env.GAME_ROOM.idFromName(code));
}

async function readJson<T>(req: Request): Promise<T | null> {
  try {
    const text = await req.text();
    if (text.length > 4096) return null;
    return text ? JSON.parse(text) as T : ({} as T);
  } catch {
    return null;
  }
}

function bearer(req: Request): string | null {
  const h = req.headers.get('Authorization');
  return h?.startsWith('Bearer ') ? h.slice(7) : null;
}

function validName(name: unknown): name is string {
  if (typeof name !== 'string') return false;
  const n = [...name.trim()].length;
  return n >= 1 && n <= NAME_MAX;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    if (!env.TOKEN_SECRET || env.TOKEN_SECRET.length < 32) return json({ error: 'SERVER_MISCONFIGURED' }, 500);

    // ── P4-spike 語音驗證（需 SPIKE_KEY） ──
    if (path.startsWith('/api/voice-spike/')) return handleVoiceSpike(req, env, path.slice('/api/voice-spike/'.length));

    // ── 身分 ──
    if (path === '/api/session' && req.method === 'POST') {
      const b = await readJson<{ token?: string }>(req);
      const existing = await verifyToken(b?.token, env.TOKEN_SECRET);
      if (existing) return json({ playerId: existing, token: b!.token });
      const playerId = newPlayerId();
      return json({ playerId, token: await signToken(playerId, env.TOKEN_SECRET) });
    }

    // ── 建立房間 ──
    if (path === '/api/rooms' && req.method === 'POST') {
      const playerId = await verifyToken(bearer(req), env.TOKEN_SECRET);
      if (!playerId) return json({ error: 'UNAUTHORIZED' }, 401);
      const b = await readJson<{ name?: string; hostPlays?: boolean; settings?: Partial<Settings> }>(req);
      if (!b || !validName(b.name)) return json({ error: 'LENGTH' }, 400);
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = newRoomCode();
        const res = await roomStub(env, code).fetch('https://room/init', {
          method: 'POST',
          body: JSON.stringify({ code, roomId: code, hostId: playerId, hostName: b.name.trim(), hostPlays: b.hostPlays !== false, settings: b.settings }),
        });
        if (res.status === 409) continue; // 房號碰撞，換一個
        const out = await res.json() as { ok?: boolean; error?: string };
        return out.ok ? json({ code }) : json({ error: out.error ?? 'INIT_FAILED' }, 400);
      }
      return json({ error: 'CODE_EXHAUSTED' }, 503);
    }

    // ── 房間 ──
    const roomMatch = path.match(/^\/api\/rooms\/([^/]+)(\/join|\/reclaim)?$/);
    if (roomMatch) {
      const code = roomMatch[1].toUpperCase();
      if (!isRoomCode(code)) return json({ error: 'BAD_CODE' }, 400);
      const stub = roomStub(env, code);
      if (!roomMatch[2] && req.method === 'GET') return stub.fetch('https://room/info');
      if (req.method !== 'POST') return json({ error: 'METHOD' }, 405);
      const playerId = await verifyToken(bearer(req), env.TOKEN_SECRET);
      if (!playerId) return json({ error: 'UNAUTHORIZED' }, 401);
      const b = await readJson<{ name?: string }>(req);
      if (!b || !validName(b.name)) return json({ error: 'LENGTH' }, 400);
      const command = roomMatch[2] === '/join'
        ? { type: 'join', name: b.name.trim() }
        : { type: 'requestSeatReclaim', name: b.name.trim() };
      return stub.fetch('https://room/cmd', { method: 'POST', body: JSON.stringify({ playerId, command }) });
    }

    // ── WebSocket ──
    const wsMatch = path.match(/^\/ws\/([^/]+)$/);
    if (wsMatch) {
      const code = wsMatch[1].toUpperCase();
      if (!isRoomCode(code)) return json({ error: 'BAD_CODE' }, 400);
      if (req.headers.get('Upgrade') !== 'websocket') return json({ error: 'EXPECTED_WEBSOCKET' }, 426);
      const playerId = await verifyToken(url.searchParams.get('token'), env.TOKEN_SECRET);
      if (!playerId) return json({ error: 'UNAUTHORIZED' }, 401);
      const headers = new Headers({ Upgrade: 'websocket', 'X-Player-Id': playerId });
      return roomStub(env, code).fetch(new Request('https://room/ws', { headers }));
    }

    if (path.startsWith('/api/')) return json({ error: 'NOT_FOUND' }, 404);
    return env.ASSETS ? env.ASSETS.fetch(req) : json({ error: 'NOT_FOUND' }, 404);
  },
};
