// P4-spike：語音技術驗證用的 API（/api/voice-spike/*）。
// 只在設定了 SPIKE_KEY 與 RealtimeKit 金鑰時啟用，且每個請求都要帶 X-Spike-Key。
// 驗證完成、決定語音方案後，這個檔案與 spike.html 應移除。

import { RealtimeKitApi, RealtimeKitError } from './realtimekit.ts';

export interface SpikeEnv {
  SPIKE_KEY?: string;
  RTK_ACCOUNT_ID?: string;
  RTK_APP_ID?: string;
  RTK_API_TOKEN?: string;
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const isId = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(s);
const isPreset = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(s);

export async function handleVoiceSpike(req: Request, env: SpikeEnv, path: string): Promise<Response> {
  if (!env.SPIKE_KEY || env.SPIKE_KEY.length < 12) return json({ error: 'SPIKE_DISABLED' }, 404);
  if (!safeEqual(req.headers.get('X-Spike-Key') ?? '', env.SPIKE_KEY)) return json({ error: 'FORBIDDEN' }, 403);
  if (!env.RTK_ACCOUNT_ID || !env.RTK_APP_ID || !env.RTK_API_TOKEN) return json({ error: 'VOICE_NOT_CONFIGURED' }, 501);
  if (req.method !== 'POST') return json({ error: 'METHOD' }, 405);

  const api = new RealtimeKitApi({ accountId: env.RTK_ACCOUNT_ID, appId: env.RTK_APP_ID, apiToken: env.RTK_API_TOKEN });
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { b = {}; }
  const started = Date.now();
  const done = (data: unknown) => json({ ok: true, ms: Date.now() - started, data });

  try {
    switch (path) {
      case 'meeting':
        return done(await api.createMeeting(`606 語音驗證 ${new Date().toISOString()}`));
      case 'participant': {
        if (!isId(b.meetingId) || !isPreset(b.preset) || typeof b.name !== 'string') return json({ error: 'BAD_INPUT' }, 400);
        const customParticipantId = `spike-${crypto.randomUUID()}`;
        return done(await api.addParticipant(b.meetingId, { name: b.name.slice(0, 24), presetName: b.preset, customParticipantId }));
      }
      case 'preset':
        if (!isId(b.meetingId) || !isId(b.participantId) || !isPreset(b.preset)) return json({ error: 'BAD_INPUT' }, 400);
        return done(await api.setPreset(b.meetingId, b.participantId, b.preset));
      case 'kick-all':
        if (!isId(b.meetingId)) return json({ error: 'BAD_INPUT' }, 400);
        return done(await api.kickAll(b.meetingId));
      case 'end':
        if (!isId(b.meetingId)) return json({ error: 'BAD_INPUT' }, 400);
        return done(await api.endMeeting(b.meetingId));
      case 'session':
        if (!isId(b.meetingId)) return json({ error: 'BAD_INPUT' }, 400);
        return done(await api.activeSession(b.meetingId));
      default:
        return json({ error: 'NOT_FOUND' }, 404);
    }
  } catch (e) {
    if (e instanceof RealtimeKitError) return json({ ok: false, ms: Date.now() - started, status: e.status, error: e.body.slice(0, 1000) }, 502);
    return json({ ok: false, error: String(e) }, 500);
  }
}
