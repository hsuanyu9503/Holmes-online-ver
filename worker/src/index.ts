// Worker 入口：HTTP API、WebSocket 升級轉交、靜態網頁。
//
//   POST /api/session                  建立或沿用玩家身分 → { playerId, token }
//   POST /api/rooms                    建立房間（需 token）→ { code }
//   GET  /api/rooms/:code              查詢房間是否存在
//   POST /api/rooms/:code/join         以暱稱加入（需 token）
//   POST /api/rooms/:code/reclaim      換裝置申請回到座位（需 token）
//   GET  /ws/:code?token=...           升級為 WebSocket，轉交該房間的 GameRoom
//   其他                               靜態網頁（ASSETS）

import { isRoomCode, newPlayerId, newRoomCode, signToken, verifyToken } from './auth.ts';
import type { Settings } from '../../packages/game-core/src/index.ts';
import { VOICE_BLOCK_AT, VOICE_LIMIT, monthKey, voiceConfigured, type VoiceEnv } from './voice/controller.ts';
import { currentAccount, handleAccount, loadDecks, loginConfigured, type AccountEnv } from './account/account.ts';

export { GameRoom } from './game-room.ts';
export { VoiceMeter } from './voice/controller.ts';
export { AccountStore } from './account/account.ts';

export interface Env extends VoiceEnv, AccountEnv {
  /** 部署時寫入的版本（git commit 前 7 碼）與時間 */
  BUILD_SHA?: string;
  BUILD_TIME?: string;
  /** 營運狀態 API 的金鑰（選填） */
  ADMIN_KEY?: string;
  GAME_ROOM: DurableObjectNamespace;
  TOKEN_SECRET: string;
  ASSETS?: Fetcher;
}

const NAME_MAX = 24;

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** 營運狀態：版本、語音分鐘數、各項設定是否完成。 */
async function opsStatus(env: Env) {
  const month = monthKey(Date.now());
  let voiceMinutes = 0;
  if (env.VOICE_METER) {
    const r = await env.VOICE_METER.get(env.VOICE_METER.idFromName('global')).fetch(`https://meter/get?month=${month}`);
    voiceMinutes = Math.round(((await r.json()) as { minutes: number }).minutes ?? 0);
  }
  return {
    version: env.BUILD_SHA ?? 'dev', builtAt: env.BUILD_TIME ?? null,
    voice: { configured: voiceConfigured(env), month, minutes: voiceMinutes, limit: VOICE_LIMIT, blockAt: VOICE_BLOCK_AT, ratio: Math.round((voiceMinutes / VOICE_LIMIT) * 1000) / 1000 },
    login: { configured: loginConfigured(env) },
  };
}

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


    // ── 版本（部署後檢查、回退演練用） ──
    if (path === '/api/version' && req.method === 'GET') {
      return json({ version: env.BUILD_SHA ?? 'dev', builtAt: env.BUILD_TIME ?? null });
    }

    // ── 營運狀態（需 ADMIN_KEY；每週自動檢查用量） ──
    if (path === '/api/ops/status' && req.method === 'GET') {
      if (!env.ADMIN_KEY || env.ADMIN_KEY.length < 16) return json({ error: 'NOT_CONFIGURED' }, 404);
      if (!safeEqual(bearer(req) ?? '', env.ADMIN_KEY)) return json({ error: 'FORBIDDEN' }, 403);
      return json(await opsStatus(env));
    }

    // ── 帳號與自訂題組（v1.2） ──
    if (path.startsWith('/api/auth/') || path === '/api/account' || path === '/api/decks' || path.startsWith('/api/decks/')) {
      const res = await handleAccount(req, env, path);
      if (res) return res;
    }

    // ── 主控把自己帳號的題組帶入房間（v1.2） ──
    const deckLoad = path.match(/^\/api\/rooms\/([^/]+)\/decks$/);
    if (deckLoad && req.method === 'POST') {
      const code = deckLoad[1].toUpperCase();
      if (!isRoomCode(code)) return json({ error: 'BAD_CODE' }, 400);
      const playerId = await verifyToken(bearer(req), env.TOKEN_SECRET);
      if (!playerId) return json({ error: 'UNAUTHORIZED' }, 401);
      const b = await readJson<{ clear?: boolean; deckSource?: string }>(req);
      let decks: { id: string; title: string; words: string[] }[] = [];
      let owner = '';
      if (!b?.clear) {
        const a = await currentAccount(req, env);
        if (!a) return json({ error: 'LOGIN_REQUIRED' }, 401);
        decks = (await loadDecks(env, a)).map(({ id, title, words }) => ({ id, title, words }));
        owner = a.name;
        if (!decks.length) return json({ error: 'NO_CUSTOM_DECKS' }, 400);
      }
      const deckSource = ['builtin', 'mixed', 'custom'].includes(String(b?.deckSource)) ? b!.deckSource : undefined;
      return roomStub(env, code).fetch('https://room/decks', { method: 'POST', body: JSON.stringify({ playerId, decks, owner, deckSource }) });
    }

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
      // 現場模式公共螢幕：以主控產生的金鑰連線，不需要玩家身分
      const screenKey = url.searchParams.get('screen');
      if (screenKey) {
        if (!/^[a-z2-9]{24}$/.test(screenKey)) return json({ error: 'UNAUTHORIZED' }, 401);
        return roomStub(env, code).fetch(new Request('https://room/ws', { headers: { Upgrade: 'websocket', 'X-Screen-Key': screenKey } }));
      }
      const playerId = await verifyToken(url.searchParams.get('token'), env.TOKEN_SECRET);
      if (!playerId) return json({ error: 'UNAUTHORIZED' }, 401);
      const headers = new Headers({ Upgrade: 'websocket', 'X-Player-Id': playerId });
      return roomStub(env, code).fetch(new Request('https://room/ws', { headers }));
    }

    if (path.startsWith('/api/')) return json({ error: 'NOT_FOUND' }, 404);
    return env.ASSETS ? env.ASSETS.fetch(req) : json({ error: 'NOT_FOUND' }, 404);
  },
};
