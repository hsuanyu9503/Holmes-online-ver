// P4-spike：語音技術驗證用的 API（/api/voice-spike/*），使用 LiveKit Cloud。
// 只在設定了 SPIKE_KEY 與 LiveKit 金鑰時啟用，且每個請求都要帶 X-Spike-Key。
// 驗證完成、正式語音模式上線後，這個檔案與 spike.html 應移除。

import { LiveKitError, LiveKitRoomService } from './livekit.ts';

export interface SpikeEnv {
  SPIKE_KEY?: string;
  LIVEKIT_URL?: string;
  LIVEKIT_API_KEY?: string;
  LIVEKIT_API_SECRET?: string;
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const isId = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(s);
const isRole = (s: unknown): s is 'listen' | 'speak' => s === 'listen' || s === 'speak';

export async function handleVoiceSpike(req: Request, env: SpikeEnv, path: string): Promise<Response> {
  if (!env.SPIKE_KEY || env.SPIKE_KEY.length < 12) return json({ error: 'SPIKE_DISABLED' }, 404);
  if (!safeEqual(req.headers.get('X-Spike-Key') ?? '', env.SPIKE_KEY)) return json({ error: 'FORBIDDEN' }, 403);
  if (!env.LIVEKIT_URL || !env.LIVEKIT_API_KEY || !env.LIVEKIT_API_SECRET) return json({ error: 'VOICE_NOT_CONFIGURED' }, 501);
  if (!/^wss:\/\/[A-Za-z0-9.-]+$/.test(env.LIVEKIT_URL.replace(/\/+$/, ''))) return json({ error: 'LIVEKIT_URL_INVALID' }, 501);
  if (req.method !== 'POST') return json({ error: 'METHOD' }, 405);

  const lk = new LiveKitRoomService({ url: env.LIVEKIT_URL, apiKey: env.LIVEKIT_API_KEY, apiSecret: env.LIVEKIT_API_SECRET });
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { b = {}; }
  const started = Date.now();
  const done = (data: unknown) => json({ ok: true, ms: Date.now() - started, data });

  try {
    switch (path) {
      case 'meeting': {
        const room = `spike-${crypto.randomUUID().slice(0, 8)}`;
        await lk.createRoom(room);
        return done({ id: room });
      }
      case 'participant': {
        if (!isId(b.meetingId) || !isRole(b.role) || typeof b.name !== 'string') return json({ error: 'BAD_INPUT' }, 400);
        const identity = `spike-${crypto.randomUUID().slice(0, 12)}`;
        const token = await lk.joinToken(b.meetingId, identity, b.name.slice(0, 24), b.role, 2 * 60 * 60);
        return done({ id: identity, token, url: env.LIVEKIT_URL });
      }
      case 'role':
        if (!isId(b.meetingId) || !isId(b.participantId) || !isRole(b.role)) return json({ error: 'BAD_INPUT' }, 400);
        return done(await lk.setRole(b.meetingId, b.participantId, b.role));
      case 'kick-all': {
        if (!isId(b.meetingId)) return json({ error: 'BAD_INPUT' }, 400);
        const { participants = [] } = await lk.listParticipants(b.meetingId);
        for (const p of participants) await lk.removeParticipant(b.meetingId, p.identity);
        return done({ removed: participants.length });
      }
      case 'end':
        if (!isId(b.meetingId)) return json({ error: 'BAD_INPUT' }, 400);
        return done(await lk.deleteRoom(b.meetingId));
      case 'session':
        if (!isId(b.meetingId)) return json({ error: 'BAD_INPUT' }, 400);
        return done(await lk.listParticipants(b.meetingId));
      default:
        return json({ error: 'NOT_FOUND' }, 404);
    }
  } catch (e) {
    if (e instanceof LiveKitError) return json({ ok: false, ms: Date.now() - started, status: e.status, error: e.body.slice(0, 1000) }, 502);
    return json({ ok: false, error: String(e) }, 500);
  }
}
