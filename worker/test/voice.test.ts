// P4-spike：LiveKit token 簽發、RoomService 呼叫與 /api/voice-spike 路由
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LiveKitRoomService, signLiveKitToken, voicePermission } from '../src/voice/livekit.ts';
import worker, { type Env } from '../src/index.ts';

const CFG = { url: 'wss://606-test.livekit.cloud', apiKey: 'APIkey123', apiSecret: 'secret-abcdefghijklmnopqrstuvwxyz012345' };

function decode(token: string) {
  const [h, p] = token.split('.');
  const dec = (s: string) => JSON.parse(Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  return { header: dec(h), payload: dec(p) };
}
async function verify(token: string, secret: string) {
  const [h, p, s] = token.split('.');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const sig = Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  return crypto.subtle.verify('HMAC', key, sig, new TextEncoder().encode(`${h}.${p}`));
}

test('V1 LiveKit token：HS256 簽章正確，聆聽者不能發布、發言者只能發布麥克風', async () => {
  const lk = new LiveKitRoomService(CFG);
  const listen = await lk.joinToken('room-1', 'id-a', 'A', 'listen', 600);
  const speak = await lk.joinToken('room-1', 'id-b', 'B', 'speak', 600);
  assert.ok(await verify(listen, CFG.apiSecret));
  assert.equal(await verify(listen, 'wrong-secret'), false);
  const l = decode(listen), s = decode(speak);
  assert.deepEqual(l.header, { alg: 'HS256', typ: 'JWT' });
  assert.equal(l.payload.iss, 'APIkey123');
  assert.equal(l.payload.sub, 'id-a');
  assert.equal(l.payload.exp - l.payload.nbf, 600);
  assert.deepEqual(l.payload.video, { room: 'room-1', roomJoin: true, canSubscribe: true, canPublish: false, canPublishData: false, canPublishSources: [] });
  assert.equal(s.payload.video.canPublish, true);
  assert.deepEqual(s.payload.video.canPublishSources, ['microphone']);
});

type Call = { url: string; body: any; auth: string };
function fakeFetch(calls: Call[], reply: (c: Call) => unknown = () => ({})) {
  return (async (url: string, init: RequestInit) => {
    const c: Call = { url, body: JSON.parse(String(init.body)), auth: new Headers(init.headers).get('Authorization')! };
    calls.push(c);
    return new Response(JSON.stringify(reply(c)), { status: 200 });
  }) as unknown as typeof fetch;
}

test('V2 RoomService：Twirp 路徑、內容與管理權限', async () => {
  const calls: Call[] = [];
  const lk = new LiveKitRoomService(CFG, fakeFetch(calls));
  await lk.createRoom('room-1');
  await lk.setRole('room-1', 'id-a', 'speak');
  await lk.setRole('room-1', 'id-a', 'listen');
  await lk.removeParticipant('room-1', 'id-a');
  await lk.deleteRoom('room-1');
  assert.deepEqual(calls.map((c) => c.url.replace('https://606-test.livekit.cloud/twirp/livekit.RoomService/', '')),
    ['CreateRoom', 'UpdateParticipant', 'UpdateParticipant', 'RemoveParticipant', 'DeleteRoom']);
  assert.deepEqual(calls[1].body, { room: 'room-1', identity: 'id-a', permission: voicePermission('speak') });
  assert.equal(calls[2].body.permission.can_publish, false);
  assert.deepEqual(calls[2].body.permission.can_publish_sources, []);
  const adminGrant = decode(calls[1].auth.slice(7)).payload.video;
  assert.deepEqual(adminGrant, { roomAdmin: true, room: 'room-1' });
  assert.ok(await verify(calls[1].auth.slice(7), CFG.apiSecret));
});

const KEY = 'spike-key-123456';
const env = (extra: Partial<Env> = {}) => ({
  TOKEN_SECRET: 'x'.repeat(40), GAME_ROOM: {} as any,
  SPIKE_KEY: KEY, LIVEKIT_URL: CFG.url, LIVEKIT_API_KEY: CFG.apiKey, LIVEKIT_API_SECRET: CFG.apiSecret, ...extra,
}) as Env;
const post = (e: Env, path: string, body: unknown, key?: string) => worker.fetch(new Request(`https://606.example/api/voice-spike/${path}`, {
  method: 'POST', body: JSON.stringify(body), headers: key ? { 'X-Spike-Key': key } : {},
}), e);

test('V3 /api/voice-spike：未啟用 404、金鑰錯誤 403、未設定 501、網址錯誤 501、參數錯誤 400', async () => {
  assert.equal((await post(env({ SPIKE_KEY: undefined }), 'meeting', {}, 'x')).status, 404);
  assert.equal((await post(env(), 'meeting', {}, 'wrong-key-000000')).status, 403);
  assert.equal((await post(env(), 'meeting', {})).status, 403);
  assert.equal((await post(env({ LIVEKIT_API_SECRET: undefined }), 'meeting', {}, KEY)).status, 501);
  assert.equal((await post(env({ LIVEKIT_URL: 'https://evil.example/x' }), 'meeting', {}, KEY)).status, 501);
  assert.equal((await post(env(), 'role', { meetingId: 'r/../x', participantId: 'p', role: 'speak' }, KEY)).status, 400);
  assert.equal((await post(env(), 'role', { meetingId: 'r', participantId: 'p', role: 'admin' }, KEY)).status, 400);
});

test('V4 /api/voice-spike：加入 token 只給該角色權限，回應不含 API Secret', async () => {
  const calls: Call[] = [];
  const orig = globalThis.fetch;
  globalThis.fetch = fakeFetch(calls, (c) => c.url.endsWith('ListParticipants') ? { participants: [{ identity: 'a' }, { identity: 'b' }] } : {});
  try {
    const p = await (await post(env(), 'participant', { meetingId: 'spike-1', name: 'A', role: 'listen' }, KEY)).json() as any;
    assert.equal(p.ok, true);
    assert.equal(decode(p.data.token).payload.video.canPublish, false);
    assert.equal(p.data.url, CFG.url);
    assert.equal(JSON.stringify(p).includes(CFG.apiSecret), false);
    const k = await (await post(env(), 'kick-all', { meetingId: 'spike-1' }, KEY)).json() as any;
    assert.equal(k.data.removed, 2);
    assert.equal(calls.filter((c) => c.url.endsWith('RemoveParticipant')).length, 2);
  } finally {
    globalThis.fetch = orig;
  }
});
