// P4 語音：LiveKit token 簽發、RoomService 呼叫，以及 GameRoom 依遊戲狀態控制發言權。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LiveKitRoomService, signLiveKitToken, voicePermission } from '../src/voice/livekit.ts';
import { VoiceMeter, monthKey, VOICE_BLOCK_AT } from '../src/voice/controller.ts';
import { GameRoom } from '../src/game-room.ts';
import type { Env } from '../src/index.ts';
import { FakeSocket, FakeState, installWebSocketPair } from './fakes.ts';

installWebSocketPair();
const CFG = { url: 'wss://606-test.livekit.cloud', apiKey: 'APIkey123', apiSecret: 'secret-abcdefghijklmnopqrstuvwxyz012345' };

function decode(token: string) {
  const [h, p] = token.split('.');
  const dec = (s: string) => JSON.parse(Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  return { header: dec(h), payload: dec(p) };
}
async function verify(token: string, secret: string) {
  const [h, p, s] = token.split('.');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify('HMAC', key, Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64'), new TextEncoder().encode(`${h}.${p}`));
}

test('V1 LiveKit token：HS256 簽章正確，聆聽者不能發布、發言者只能發布麥克風', async () => {
  const lk = new LiveKitRoomService(CFG);
  const listen = await lk.joinToken('room-1', 'seat-1', 'A', 'listen', 600);
  const speak = await lk.joinToken('room-1', 'seat-2', 'B', 'speak', 600);
  assert.ok(await verify(listen, CFG.apiSecret));
  assert.equal(await verify(listen, 'wrong-secret'), false);
  const l = decode(listen), s = decode(speak);
  assert.deepEqual(l.header, { alg: 'HS256', typ: 'JWT' });
  assert.equal(l.payload.iss, 'APIkey123');
  assert.equal(l.payload.sub, 'seat-1');
  assert.equal(l.payload.exp - l.payload.nbf, 600);
  assert.deepEqual(l.payload.video, { room: 'room-1', roomJoin: true, canSubscribe: true, canPublish: false, canPublishData: false, canPublishSources: [] });
  assert.equal(s.payload.video.canPublish, true);
  assert.deepEqual(s.payload.video.canPublishSources, ['microphone']);
  assert.ok(signLiveKitToken);
});

type Call = { method: string; body: any; auth: string };
function fakeLiveKit(calls: Call[], opts: { missing?: Set<string> } = {}) {
  return (async (url: string, init: RequestInit) => {
    const method = String(url).split('/').pop()!;
    const c: Call = { method, body: JSON.parse(String(init.body)), auth: new Headers(init.headers).get('Authorization')! };
    calls.push(c);
    if (method === 'UpdateParticipant' && opts.missing?.has(c.body.identity)) return new Response('{"code":"not_found","msg":"participant not found"}', { status: 404 });
    return new Response('{}', { status: 200 });
  }) as unknown as typeof fetch;
}

test('V2 RoomService：Twirp 路徑、內容與管理權限', async () => {
  const calls: Call[] = [];
  const lk = new LiveKitRoomService(CFG, fakeLiveKit(calls));
  await lk.setRole('room-1', 'seat-1', 'speak');
  await lk.setRole('room-1', 'seat-1', 'listen');
  await lk.deleteRoom('room-1');
  assert.deepEqual(calls.map((c) => c.method), ['UpdateParticipant', 'UpdateParticipant', 'DeleteRoom']);
  assert.deepEqual(calls[0].body, { room: 'room-1', identity: 'seat-1', permission: voicePermission('speak') });
  assert.equal(calls[1].body.permission.can_publish, false);
  assert.deepEqual(decode(calls[0].auth.slice(7)).payload.video, { roomAdmin: true, room: 'room-1' });
});

// ───────── GameRoom 語音整合 ─────────

function meterNs() {
  const meter = new VoiceMeter(new FakeState() as any);
  return { meter, ns: { idFromName: () => ({}), get: () => ({ fetch: (input: string, init?: RequestInit) => meter.fetch(new Request(input, init)) }) } };
}

class VoiceHarness {
  t = Date.UTC(2026, 11, 5, 12, 0, 0);
  state = new FakeState();
  calls: Call[] = [];
  missing = new Set<string>();
  meter = meterNs();
  room!: GameRoom;
  ws: Record<string, FakeSocket> = {};
  origFetch = globalThis.fetch;

  constructor(private envExtra: Partial<Env> = {}) {
    globalThis.fetch = fakeLiveKit(this.calls, { missing: this.missing });
    this.wake();
  }
  restore() { globalThis.fetch = this.origFetch; }
  wake() {
    this.room = new GameRoom(this.state as any, {
      TOKEN_SECRET: 'x'.repeat(40), LIVEKIT_URL: CFG.url, LIVEKIT_API_KEY: CFG.apiKey, LIVEKIT_API_SECRET: CFG.apiSecret,
      VOICE_METER: this.meter.ns, ...this.envExtra,
    } as unknown as Env);
    this.room.now = () => this.t;
  }
  async setup(n = 3) {
    await this.room.fetch(new Request('https://room/init', { method: 'POST', body: JSON.stringify({ code: 'K7Q3MX', roomId: 'K7Q3MX', hostId: 'h', hostName: '主控', hostPlays: true, settings: { mode: 'voice' } }) }));
    for (let i = 2; i <= n; i++) await this.room.fetch(new Request('https://room/cmd', { method: 'POST', body: JSON.stringify({ playerId: `p${i}`, command: { type: 'join', name: `玩家${i}` } }) }));
    for (const id of ['h', ...Array.from({ length: n - 1 }, (_, i) => `p${i + 2}`)]) this.ws[id] = await this.room.acceptPlayer(id) as unknown as FakeSocket;
  }
  async msg(id: string, m: object) { await this.room.webSocketMessage(this.ws[id].peer as any, JSON.stringify(m)); }
  async cmd(id: string, cmd: object) {
    await this.msg(id, { t: 'cmd', cmd, requestId: Math.random().toString(36).slice(2) });
    const r = this.ws[id].last('ack')?.result;
    assert.ok(r?.ok, `${id} ${JSON.stringify(cmd)} → ${JSON.stringify(r)}`);
  }
  async voice(id: string, op: string) { await this.msg(id, { t: 'voice', op, id: op }); return this.ws[id].last('voice'); }
  async advance(ms: number) {
    this.t += ms;
    for (let i = 0; i < 20; i++) {
      const a = this.state.storage.alarm;
      if (a === null || a > this.t) break;
      this.state.storage.alarm = null;
      await this.room.alarm();
    }
  }
  view(id = 'h') { return this.ws[id].view(); }
  stored() { return this.state.storage.data.get('state') as any; }
  ids() { return Object.keys(this.ws); }
  idOfSeat(seat: number) { return this.view().members.find((m: any) => m.seat === seat).id; }
  /** 最近的權限呼叫：[identity, 可發言] */
  roles(from = 0) { return this.calls.slice(from).filter((c) => c.method === 'UpdateParticipant').map((c) => [c.body.identity, c.body.permission.can_publish]); }
  async toClue() {
    for (const id of this.ids()) await this.cmd(id, { type: 'setReady', ready: true });
    await this.cmd('h', { type: 'startRound' });
    for (const id of this.ids()) await this.cmd(id, { type: 'confirmIdentity' });
    await this.advance(4_000);
    assert.equal(this.view().phase, 'clue');
  }
}

test('V3 加入語音：只發只能聽的 token；投票後不再發；未設定與額度用完會拒絕', async () => {
  const h = new VoiceHarness();
  try {
    await h.setup();
    // 等待區不能加入
    assert.equal((await h.voice('h', 'token')).error, 'VOICE_CLOSED');
    await h.toClue();
    const r = await h.voice('p2', 'token');
    assert.equal(r.ok, true);
    assert.equal(r.url, CFG.url);
    assert.equal(r.identity, 'seat-2');
    assert.equal(r.limitMinutes, 5000);
    const p = decode(r.token).payload;
    assert.equal(p.video.room, 'K7Q3MX-r1');
    assert.equal(p.video.canPublish, false, '加入時一律只能聽');
    assert.ok(p.exp - p.nbf <= 600, 'token 效期 10 分鐘內');
    assert.equal(JSON.stringify(r).includes(CFG.apiSecret), false);
  } finally { h.restore(); }

  const off = new VoiceHarness({ LIVEKIT_API_SECRET: undefined });
  try {
    await off.setup(); await off.toClue();
    assert.equal((await off.voice('h', 'token')).error, 'VOICE_NOT_CONFIGURED');
  } finally { off.restore(); }

  const full = new VoiceHarness();
  try {
    await full.meter.meter.fetch(new Request('https://meter/add', { method: 'POST', body: JSON.stringify({ month: monthKey(full.t), minutes: VOICE_BLOCK_AT }) }));
    await full.setup(); await full.toClue();
    assert.equal((await full.voice('h', 'token')).error, 'VOICE_QUOTA');
  } finally { full.restore(); }
});

test('V4 發言權：輪到且按開始說才開放；換人先收回再開放；討論全員；暫停全收；投票刪房並計分鐘', async () => {
  const h = new VoiceHarness();
  try {
    await h.setup();
    await h.toClue();
    for (const id of h.ids()) { await h.voice(id, 'token'); await h.voice(id, 'joined'); }
    assert.deepEqual(h.roles(), [], '加入時沒人能發言');

    const first = h.view().round.clue.currentSeat as number;
    const firstId = h.idOfSeat(first);
    let mark = h.calls.length;
    await h.cmd(firstId, { type: 'startSpeaking' });
    assert.deepEqual(h.roles(mark), [[`seat-${first}`, true]]);

    mark = h.calls.length;
    await h.cmd(firstId, { type: 'completeSpoken' });
    assert.deepEqual(h.roles(mark), [[`seat-${first}`, false]], '說完立即收回，下一位尚未按開始說');

    // 第二位開始說，接著逾時（45 秒）→ 收回
    const second = h.view().round.clue.currentSeat as number;
    mark = h.calls.length;
    await h.cmd(h.idOfSeat(second), { type: 'startSpeaking' });
    await h.advance(45_000);
    assert.deepEqual(h.roles(mark), [[`seat-${second}`, true], [`seat-${second}`, false]]);

    // 第三位：主控略過 → 進入討論 → 全員開放
    mark = h.calls.length;
    await h.cmd('h', { type: 'skipClue' });
    assert.equal(h.view().phase, 'discussion');
    assert.deepEqual(h.roles(mark).sort(), [['seat-1', true], ['seat-2', true], ['seat-3', true]]);

    // 暫停 → 全收；恢復 → 全開
    mark = h.calls.length;
    await h.cmd('h', { type: 'controlDiscussion', action: 'pause' });
    assert.deepEqual(h.roles(mark).map((x) => x[1]), [false, false, false]);
    mark = h.calls.length;
    await h.cmd('h', { type: 'controlDiscussion', action: 'resume' });
    assert.deepEqual(h.roles(mark).map((x) => x[1]), [true, true, true]);

    // 結束討論 → 投票：刪除語音房、記錄分鐘數；之後不再發 token
    h.t += 3 * 60_000;
    mark = h.calls.length;
    await h.cmd('h', { type: 'controlDiscussion', action: 'end' });
    assert.equal(h.view().phase, 'vote_1');
    assert.deepEqual(h.calls.slice(mark).map((c) => c.method), ['DeleteRoom']);
    assert.equal(h.calls.at(-1)!.body.room, 'K7Q3MX-r1');
    const m = await (await h.meter.meter.fetch(new Request(`https://meter/get?month=${monthKey(h.t)}`))).json() as { minutes: number };
    assert.ok(Math.abs(m.minutes - 3 * 3.75) < 0.01, `3 人各約 3.75 分鐘 → ${m.minutes}`);
    assert.equal((await h.voice('p2', 'token')).error, 'VOICE_CLOSED');
  } finally { h.restore(); }
});

test('V5 競態與休眠：晚加入的人依當下狀態取得權限；休眠喚醒後仍會收回；不在房間的人略過', async () => {
  const h = new VoiceHarness();
  try {
    await h.setup();
    await h.toClue();
    const first = h.view().round.clue.currentSeat as number;
    const firstId = h.idOfSeat(first);
    // 輪到的人先按開始說、才連上語音：連上回報時才開放
    await h.voice(firstId, 'token');
    let mark = h.calls.length;
    await h.cmd(firstId, { type: 'startSpeaking' });
    assert.deepEqual(h.roles(mark), [], '還沒連上語音，不呼叫');
    await h.voice(firstId, 'joined');
    assert.deepEqual(h.roles(mark), [[`seat-${first}`, true]]);

    // Durable Object 休眠後喚醒（記憶體清空），說完仍會收回
    h.wake();
    mark = h.calls.length;
    await h.cmd(firstId, { type: 'completeSpoken' });
    assert.deepEqual(h.roles(mark), [[`seat-${first}`, false]]);

    // 參與者已經不在 LiveKit 房間：404 被忽略，不影響遊戲
    const second = h.view().round.clue.currentSeat as number;
    const secondId = h.idOfSeat(second);
    await h.voice(secondId, 'token'); await h.voice(secondId, 'joined');
    h.missing.add(`seat-${second}`);
    await h.cmd(secondId, { type: 'startSpeaking' });
    await h.cmd(secondId, { type: 'completeSpoken' });
    assert.equal(h.view().round.clues.length, 2);

    // 關房：刪除語音房
    mark = h.calls.length;
    await h.cmd('h', { type: 'closeRoom' });
    assert.deepEqual(h.calls.slice(mark).map((c) => c.method), ['DeleteRoom']);
  } finally { h.restore(); }
});

test('V6 文字模式不呼叫 LiveKit；快捷訊號只在語音模式廣播', async () => {
  const h = new VoiceHarness();
  try {
    await h.room.fetch(new Request('https://room/init', { method: 'POST', body: JSON.stringify({ code: 'T1T1T1', roomId: 'T1T1T1', hostId: 'h', hostName: '主控', hostPlays: true, settings: { mode: 'text' } }) }));
    for (let i = 2; i <= 3; i++) await h.room.fetch(new Request('https://room/cmd', { method: 'POST', body: JSON.stringify({ playerId: `p${i}`, command: { type: 'join', name: `玩家${i}` } }) }));
    for (const id of ['h', 'p2', 'p3']) h.ws[id] = await h.room.acceptPlayer(id) as unknown as FakeSocket;
    await h.toClue();
    assert.equal((await h.voice('h', 'token')).error, 'VOICE_CLOSED');
    assert.equal(h.calls.length, 0);
  } finally { h.restore(); }

  const v = new VoiceHarness();
  try {
    await v.setup();
    await v.msg('p2', { t: 'cmd', cmd: { type: 'sendQuickSignal', signal: 'cant_hear' }, requestId: 'q1' });
    assert.deepEqual(v.ws.h.last('signal'), { t: 'signal', seat: 2, signal: 'cant_hear' });
  } finally { v.restore(); }
});

test('V7 同一身分另開分頁：舊分頁回報離開後，說完仍會收回發言權', async () => {
  const h = new VoiceHarness();
  try {
    await h.setup();
    await h.toClue();
    const seat = h.view().round.clue.currentSeat as number;
    const id = h.idOfSeat(seat);
    await h.voice(id, 'token'); await h.voice(id, 'joined');
    await h.cmd(id, { type: 'startSpeaking' });
    await h.voice(id, 'left'); // 舊分頁被 LiveKit 踢掉後回報離開（新分頁仍在語音房）
    const mark = h.calls.length;
    await h.cmd(id, { type: 'completeSpoken' });
    assert.deepEqual(h.roles(mark), [[`seat-${seat}`, false]]);
  } finally { h.restore(); }
});
