// P2 連線骨架測試：Worker 路由、身分 token、GameRoom（WebSocket、推送、斷線重連、計時、線路層洩漏）。
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { FakeSocket, FakeState, installWebSocketPair } from './fakes.ts';
import { GameRoom } from '../src/game-room.ts';
import worker, { type Env } from '../src/index.ts';
import { signToken, verifyToken, isRoomCode } from '../src/auth.ts';

installWebSocketPair();
const SECRET = 'test-secret-0123456789-abcdefghijklmnop';

// ───────── 測試夾具 ─────────

class Harness {
  t = 1_000_000;
  state = new FakeState();
  room: GameRoom;
  sockets = new Map<string, FakeSocket[]>();

  constructor() {
    this.room = this.wake();
  }
  /** 模擬 Durable Object 被喚醒（新實例、同一份儲存） */
  wake(): GameRoom {
    const room = new GameRoom(this.state as any, { TOKEN_SECRET: SECRET } as Env);
    room.now = () => this.t;
    this.room = room;
    return room;
  }
  async init(hostPlays = true, settings: object = {}) {
    const res = await this.room.fetch(new Request('https://room/init', {
      method: 'POST', body: JSON.stringify({ code: 'K7Q3MX', roomId: 'K7Q3MX', hostId: 'h', hostName: '主控', hostPlays, settings }),
    }));
    assert.equal(res.status, 200);
  }
  async join(id: string, name = id) {
    const res = await this.room.fetch(new Request('https://room/cmd', {
      method: 'POST', body: JSON.stringify({ playerId: id, command: { type: 'join', name } }),
    }));
    return res.json() as Promise<{ result: { ok: boolean; error?: string } }>;
  }
  async connect(id: string): Promise<FakeSocket> {
    const ws = await this.room.acceptPlayer(id) as unknown as FakeSocket;
    this.sockets.set(id, [...(this.sockets.get(id) ?? []), ws]);
    return ws;
  }
  serverOf(client: FakeSocket) { return client.peer; }
  async send(client: FakeSocket, msg: unknown) {
    await this.room.webSocketMessage(this.serverOf(client) as any, JSON.stringify(msg));
    return client.last('ack');
  }
  async cmd(client: FakeSocket, cmd: object, extra: object = {}) {
    const ack = await this.send(client, { t: 'cmd', cmd, ...extra });
    return ack?.result;
  }
  async ok(client: FakeSocket, cmd: object) {
    const r = await this.cmd(client, cmd);
    assert.ok(r?.ok, `${JSON.stringify(cmd)} → ${JSON.stringify(r)}`);
  }
  async close(client: FakeSocket) {
    const server = this.serverOf(client);
    client.close();
    await this.room.webSocketClose(server as any);
  }
  /** 推進時鐘；到期的 alarm 會被觸發 */
  async advance(ms: number) {
    this.t += ms;
    for (let i = 0; i < 20; i++) {
      const a = this.state.storage.alarm;
      if (a === null || a > this.t) break;
      this.state.storage.alarm = null;
      await this.room.alarm();
    }
  }
  stored(): any { return this.state.storage.data.get('state'); }
}

async function lobbyWith(n: number, opts: { hostPlays?: boolean; settings?: object } = {}) {
  const h = new Harness();
  await h.init(opts.hostPlays ?? true, opts.settings ?? {});
  const ids = ['h'];
  for (let i = 2; i <= n; i++) { const r = await h.join(`p${i}`, `玩家${i}`); assert.ok(r.result.ok); ids.push(`p${i}`); }
  const ws: Record<string, FakeSocket> = {};
  for (const id of ids) ws[id] = await h.connect(id);
  return { h, ws, ids };
}

// ───────── 身分 token ─────────

test('W1 token：簽發、驗證、竄改後失效', async () => {
  const t = await signToken('p_' + 'a'.repeat(32), SECRET);
  assert.equal(await verifyToken(t, SECRET), 'p_' + 'a'.repeat(32));
  assert.equal(await verifyToken(t, SECRET + 'x'), null);
  const [body, sig] = t.split('.');
  assert.equal(await verifyToken(`${body}x.${sig}`, SECRET), null);
  assert.equal(await verifyToken('garbage', SECRET), null);
  assert.equal(await verifyToken(null, SECRET), null);
});

// ───────── Worker 路由（以真正的 GameRoom 作為 Durable Object） ─────────

function envWithRooms() {
  const rooms = new Map<string, GameRoom>();
  const ns = {
    idFromName: (name: string) => ({ name, toString: () => name }),
    get: (id: { name: string }) => ({
      fetch: async (input: Request | string, init?: RequestInit) => {
        if (!rooms.has(id.name)) rooms.set(id.name, new GameRoom(new FakeState() as any, {} as Env));
        return rooms.get(id.name)!.fetch(input instanceof Request ? input : new Request(input, init));
      },
    }),
  };
  return { env: { GAME_ROOM: ns, TOKEN_SECRET: SECRET } as unknown as Env, rooms };
}
const call = (env: Env, path: string, init: RequestInit = {}) => worker.fetch(new Request('https://606.example' + path, init), env);
const post = (env: Env, path: string, body: unknown, token?: string) =>
  call(env, path, { method: 'POST', body: JSON.stringify(body), headers: token ? { Authorization: `Bearer ${token}` } : {} });

test('W2 HTTP：建立身分 → 建房 → 查詢 → 加入；暱稱重複被拒', async () => {
  const { env } = envWithRooms();
  const s1 = await (await post(env, '/api/session', {})).json() as { playerId: string; token: string };
  assert.match(s1.playerId, /^p_[0-9a-f]{32}$/);
  const again = await (await post(env, '/api/session', { token: s1.token })).json() as { playerId: string };
  assert.equal(again.playerId, s1.playerId, '帶舊 token 應沿用同一身分');

  const created = await (await post(env, '/api/rooms', { name: '主控', settings: { mode: 'onsite' } }, s1.token)).json() as { code: string };
  assert.ok(isRoomCode(created.code));
  const info = await (await call(env, `/api/rooms/${created.code}`)).json() as { exists: boolean; mode: string };
  assert.deepEqual([info.exists, info.mode], [true, 'onsite']);

  const s2 = await (await post(env, '/api/session', {})).json() as { token: string };
  const j = await post(env, `/api/rooms/${created.code}/join`, { name: '阿華' }, s2.token);
  assert.equal(j.status, 200);
  const s3 = await (await post(env, '/api/session', {})).json() as { token: string };
  const dup = await post(env, `/api/rooms/${created.code}/join`, { name: '阿華' }, s3.token);
  assert.equal(dup.status, 400);
  assert.equal(((await dup.json()) as any).result.error, 'NAME_TAKEN');
});

test('W3 HTTP：未帶 token 401、錯誤房號 400、不存在的房間 404、設定值不合法 400', async () => {
  const { env } = envWithRooms();
  assert.equal((await post(env, '/api/rooms', { name: '主控' })).status, 401);
  assert.equal((await call(env, '/api/rooms/abc')).status, 400);
  assert.equal((await call(env, '/api/rooms/ABCDEF')).status, 404);
  const s = await (await post(env, '/api/session', {})).json() as { token: string };
  assert.equal((await post(env, '/api/rooms', { name: '' }, s.token)).status, 400);
  assert.equal((await post(env, '/api/rooms', { name: '主控', settings: { voteSeconds: 5 } }, s.token)).status, 400);
});

test('W4 WebSocket 路由：無 token 401；有 token 時轉交並帶上玩家身分', async () => {
  let seen: Request | null = null;
  const env = {
    TOKEN_SECRET: SECRET,
    GAME_ROOM: { idFromName: (n: string) => ({ n }), get: () => ({ fetch: async (r: Request) => { seen = r; return new Response('ok'); } }) },
  } as unknown as Env;
  const ws = { headers: { Upgrade: 'websocket' } };
  assert.equal((await call(env, '/ws/K7Q3MX', ws)).status, 401);
  const token = await signToken('p_' + 'b'.repeat(32), SECRET);
  assert.equal((await call(env, `/ws/K7Q3MX?token=${encodeURIComponent(token)}`, ws)).status, 200);
  assert.equal(seen!.headers.get('X-Player-Id'), 'p_' + 'b'.repeat(32));
});

// ───────── GameRoom ─────────

test('D1 連線後立即收到自己的畫面；有人準備時所有人都收到更新', async () => {
  const { h, ws } = await lobbyWith(3);
  assert.equal(ws.p2.view().you.id, 'p2');
  assert.equal(ws.p2.view().members.length, 3);
  await h.ok(ws.p3, { type: 'setReady', ready: true });
  for (const id of ['h', 'p2', 'p3']) {
    assert.equal(ws[id].view().members.find((m: any) => m.id === 'p3').ready, true, id);
  }
});

test('D2 線路層洩漏測試：整局中臥底與不兼任主控收到的每一則訊息都不含代碼表或機密代號', async () => {
  const { h, ws, ids } = await lobbyWith(5, { hostPlays: false });
  // hostPlays=false：h 不佔座位，玩家為 p2–p5
  const players = ids.filter((x) => x !== 'h');
  for (const id of players) await h.ok(ws[id], { type: 'setReady', ready: true });
  await h.ok(ws.h, { type: 'startRound' });
  const s = h.stored();
  const ucSeat = s.round.undercoverSeat;
  const uc = players.find((id) => s.members[id].seat === ucSeat)!;
  for (const id of players) await h.ok(ws[id], { type: 'confirmIdentity' });
  await h.advance(4_000); // dossier → clue（經由 alarm）
  assert.equal(h.stored().phase, 'clue');
  while (h.stored().phase === 'clue') {
    const st = h.stored(); const seat = st.round.clueOrder[st.round.clueIndex];
    const id = players.find((x) => st.members[x].seat === seat)!;
    await h.ok(ws[id], { type: 'submitTextClue', text: '線索' });
  }
  await h.ok(ws.h, { type: 'controlDiscussion', action: 'end' });
  const seats = players.map((x) => h.stored().members[x].seat);
  for (const id of players) {
    const my = h.stored().members[id].seat;
    await h.ok(ws[id], { type: 'castVote', targetSeat: my === ucSeat ? seats.find((x) => x !== ucSeat) : ucSeat });
  }
  await h.advance(6_000); await h.advance(6_000);
  assert.equal(h.stored().phase, 'guess');
  await h.ok(ws[uc], { type: 'submitGuess', cellIndex: 0 });
  assert.equal(h.stored().phase, 'answer');

  const secret = h.stored().round.secretCode as string;
  for (const who of [uc, 'h']) {
    const beforeAnswer = ws[who].inbox.filter((m) => !(m.t === 'state' && m.view.phase === 'answer'));
    const wire = JSON.stringify(beforeAnswer);
    assert.equal(wire.includes('codeMap'), false, `${who} 收到 codeMap`);
    assert.equal(wire.includes('secretCode'), false, `${who} 收到 secretCode`);
    assert.equal(wire.includes('ballots'), false);
  }
  // 情報員確實收到代號（確認測試不是空轉）
  const agent = players.find((x) => x !== uc)!;
  assert.ok(JSON.stringify(ws[agent].inbox).includes(`"secretCode":"${secret}"`));
});

test('D3 斷線與重連：全部連線關閉→離線；重新連線→上線並收到目前畫面', async () => {
  const { h, ws } = await lobbyWith(3);
  await h.close(ws.p2);
  assert.equal(h.stored().members.p2.online, false);
  assert.equal(ws.h.view().members.find((m: any) => m.id === 'p2').online, false);
  const again = await h.connect('p2');
  assert.equal(h.stored().members.p2.online, true);
  assert.equal(again.view().you.id, 'p2');
  assert.equal(again.view().phase, 'lobby');
});

test('D4 同一身分開兩個分頁：關掉其中一個仍算在線', async () => {
  const { h, ws } = await lobbyWith(3);
  const tab2 = await h.connect('p2');
  await h.close(ws.p2);
  assert.equal(h.stored().members.p2.online, true);
  await h.close(tab2);
  assert.equal(h.stored().members.p2.online, false);
});

test('D5 休眠喚醒：新實例從儲存讀回狀態，連線仍可操作', async () => {
  const { h, ws } = await lobbyWith(3);
  await h.ok(ws.p2, { type: 'setReady', ready: true });
  h.wake();
  await h.ok(ws.p3, { type: 'setReady', ready: true });
  const st = h.stored();
  assert.equal(st.members.p2.ready, true);
  assert.equal(st.members.p3.ready, true);
});

test('D6 計時：alarm 設在下一個截止時間；時間到自動推進', async () => {
  const { h, ws } = await lobbyWith(3);
  for (const id of ['h', 'p2', 'p3']) await h.ok(ws[id], { type: 'setReady', ready: true });
  await h.ok(ws.h, { type: 'startRound' });
  assert.equal(h.state.storage.alarm, h.t + 30_000, 'identity 30 秒逾時');
  await h.advance(30_000);
  assert.equal(h.stored().phase, 'dossier');
  await h.advance(4_000);
  assert.equal(h.stored().phase, 'clue');
  assert.equal(ws.p2.view().phase, 'clue', '計時推進後也會推送');
});

test('D7 拒絕非法訊息：系統指令、過大訊息、壞 JSON、洪水', async () => {
  const { h, ws } = await lobbyWith(3);
  await h.send(ws.p2, { t: 'cmd', cmd: { type: 'tick' } });
  assert.equal(ws.p2.last('error').error, 'BAD_COMMAND');
  await h.send(ws.p2, { t: 'cmd', cmd: { type: 'presence', playerId: 'h', online: false } });
  assert.equal(ws.p2.last('error').error, 'BAD_COMMAND');
  assert.equal(h.stored().members.h.online, true);
  await h.room.webSocketMessage(ws.p2.peer as any, 'x'.repeat(5000));
  assert.equal(ws.p2.last('error').error, 'TOO_LARGE');
  await h.room.webSocketMessage(ws.p2.peer as any, '{bad');
  assert.equal(ws.p2.last('error').error, 'BAD_JSON');
  for (let i = 0; i < 25; i++) await h.send(ws.p3, { t: 'ping' });
  assert.equal(ws.p3.last('error')?.error, 'RATE');
});

test('D8 版本過舊：回覆 STALE 並補送最新畫面', async () => {
  const { h, ws } = await lobbyWith(3);
  const v = ws.p2.view().version;
  await h.ok(ws.p3, { type: 'setReady', ready: true });
  const before = ws.p2.inbox.length;
  const r = await h.cmd(ws.p2, { type: 'setReady', ready: true }, { expectedVersion: v });
  assert.deepEqual(r, { ok: false, error: 'STALE' });
  assert.ok(ws.p2.inbox.slice(before).some((m) => m.t === 'state'));
});

test('D9 冪等：同一 requestId 重送只生效一次', async () => {
  const { h, ws } = await lobbyWith(3);
  await h.cmd(ws.p2, { type: 'setReady', ready: true }, { requestId: 'r1' });
  const v1 = h.stored().version;
  const r = await h.cmd(ws.p2, { type: 'setReady', ready: true }, { requestId: 'r1' });
  assert.deepEqual(r, { ok: true });
  assert.equal(h.stored().version, v1);
});

test('D10 關房：所有連線收到 closed 並被關閉，儲存清空', async () => {
  const { h, ws } = await lobbyWith(3);
  await h.ok(ws.h, { type: 'closeRoom' });
  for (const id of ['h', 'p2', 'p3']) {
    assert.ok(ws[id].inbox.some((m) => m.t === 'closed'), id);
    assert.equal(ws[id].closedWith, 4000);
  }
  assert.equal(h.state.storage.data.size, 0);
  assert.equal(h.state.storage.alarm, null);
});

test('D11 換裝置回座：新身分申請、主控核准後接手原座位', async () => {
  const { h, ws } = await lobbyWith(3);
  const seat = h.stored().members.p2.seat;
  await h.close(ws.p2);
  const r = await h.room.fetch(new Request('https://room/cmd', {
    method: 'POST', body: JSON.stringify({ playerId: 'p2-new', command: { type: 'requestSeatReclaim', name: '玩家2' } }),
  }));
  assert.equal(r.status, 200);
  assert.deepEqual(ws.h.view().pendingReclaims, [seat]);
  await h.ok(ws.h, { type: 'approveSeatReclaim', seat });
  const nw = await h.connect('p2-new');
  assert.equal(nw.view().you.seat, seat);
  assert.equal(h.stored().members.p2, undefined);
});
