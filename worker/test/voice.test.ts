// P4-spike：RealtimeKit API 用戶端與 /api/voice-spike 路由
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeKitApi } from '../src/voice/realtimekit.ts';
import worker, { type Env } from '../src/index.ts';

type Call = { url: string; method: string; body: any; auth: string | null };
function fakeFetch(calls: Call[], reply: (c: Call) => unknown = () => ({ success: true, data: { id: 'm-1', token: 'tok' } })) {
  return (async (url: string, init: RequestInit) => {
    const c: Call = { url, method: init.method!, body: init.body ? JSON.parse(String(init.body)) : undefined, auth: new Headers(init.headers).get('Authorization') };
    calls.push(c);
    return new Response(JSON.stringify(reply(c)), { status: 200 });
  }) as unknown as typeof fetch;
}

const BASE = 'https://api.cloudflare.com/client/v4/accounts/acc/realtime/kit/app';

test('V1 RealtimeKitApi：每個操作的路徑、方法與內容', async () => {
  const calls: Call[] = [];
  const api = new RealtimeKitApi({ accountId: 'acc', appId: 'app', apiToken: 'secret' }, fakeFetch(calls));
  await api.createMeeting('t');
  await api.addParticipant('m-1', { name: '阿華', presetName: '606_listener', customParticipantId: 'p_1' });
  await api.setPreset('m-1', 'part-1', '606_speaker');
  await api.kickAll('m-1');
  await api.endMeeting('m-1');
  assert.deepEqual(calls.map((c) => `${c.method} ${c.url.replace(BASE, '')}`), [
    'POST /meetings',
    'POST /meetings/m-1/participants',
    'PATCH /meetings/m-1/participants/part-1',
    'POST /meetings/m-1/active-session/kick-all',
    'PATCH /meetings/m-1',
  ]);
  assert.deepEqual(calls[1].body, { name: '阿華', preset_name: '606_listener', custom_participant_id: 'p_1' });
  assert.deepEqual(calls[2].body, { preset_name: '606_speaker' });
  assert.deepEqual(calls[4].body, { status: 'INACTIVE' });
  assert.ok(calls.every((c) => c.auth === 'Bearer secret'));
});

const env = (extra: Partial<Env> = {}) => ({
  TOKEN_SECRET: 'x'.repeat(40), GAME_ROOM: {} as any,
  SPIKE_KEY: 'spike-key-123456', RTK_ACCOUNT_ID: 'acc', RTK_APP_ID: 'app', RTK_API_TOKEN: 'secret', ...extra,
}) as Env;
const post = (e: Env, path: string, body: unknown, key?: string) => worker.fetch(new Request(`https://606.example/api/voice-spike/${path}`, {
  method: 'POST', body: JSON.stringify(body), headers: key ? { 'X-Spike-Key': key } : {},
}), e);

test('V2 /api/voice-spike：未啟用 404、金鑰錯誤 403、未設定 RealtimeKit 501、參數錯誤 400', async () => {
  assert.equal((await post(env({ SPIKE_KEY: undefined }), 'meeting', {}, 'x')).status, 404);
  assert.equal((await post(env(), 'meeting', {}, 'wrong-key-000000')).status, 403);
  assert.equal((await post(env(), 'meeting', {})).status, 403);
  assert.equal((await post(env({ RTK_API_TOKEN: undefined }), 'meeting', {}, 'spike-key-123456')).status, 501);
  assert.equal((await post(env(), 'preset', { meetingId: 'm/../x', participantId: 'p', preset: 'a' }, 'spike-key-123456')).status, 400);
});

test('V3 /api/voice-spike/preset：轉呼叫 RealtimeKit 並回報耗時，API token 不回傳給瀏覽器', async () => {
  const calls: Call[] = [];
  const orig = globalThis.fetch;
  globalThis.fetch = fakeFetch(calls);
  try {
    const res = await post(env(), 'preset', { meetingId: 'm-1', participantId: 'part-1', preset: '606_speaker' }, 'spike-key-123456');
    assert.equal(res.status, 200);
    const body = await res.json() as any;
    assert.equal(body.ok, true);
    assert.equal(typeof body.ms, 'number');
    assert.equal(JSON.stringify(body).includes('secret'), false);
    assert.equal(calls[0].method, 'PATCH');
    assert.equal(calls[0].url, `${BASE}/meetings/m-1/participants/part-1`);
  } finally {
    globalThis.fetch = orig;
  }
});
