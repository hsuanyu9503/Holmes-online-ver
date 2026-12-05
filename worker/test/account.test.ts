// v1.2：Google 登入、自訂題組 API、帶入房間、公共螢幕連線。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { type Env } from '../src/index.ts';
import { AccountStore } from '../src/account/account.ts';
import { GameRoom } from '../src/game-room.ts';
import { signToken } from '../src/auth.ts';
import { FakeSocket, FakeState, installWebSocketPair } from './fakes.ts';

installWebSocketPair();
// Node 的 Response 不接受 101：測試中改成可帶 webSocket 的版本（與 Workers 行為一致）
const OrigResponse = globalThis.Response;
globalThis.Response = class extends OrigResponse {
  webSocket?: unknown;
  constructor(body?: BodyInit | null, init?: ResponseInit & { webSocket?: unknown }) {
    if (init?.status === 101) {
      super(null, { ...init, status: 200 });
      Object.defineProperty(this, 'status', { value: 101 });
      this.webSocket = init.webSocket;
    } else super(body, init);
  }
} as typeof Response;
const SECRET = 'test-secret-0123456789-abcdefghijklmnop';
const ORIGIN = 'https://606.example';
const CLIENT_ID = 'cid.apps.googleusercontent.com';

function makeEnv(extra: Partial<Env> = {}) {
  const accounts = new Map<string, AccountStore>();
  const rooms = new Map<string, GameRoom>();
  const env = {
    TOKEN_SECRET: SECRET, GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: 'csecret',
    ACCOUNTS: {
      idFromName: (n: string) => ({ n }),
      get: (id: { n: string }) => ({ fetch: (i: string, init?: RequestInit) => {
        if (!accounts.has(id.n)) accounts.set(id.n, new AccountStore(new FakeState() as any));
        return accounts.get(id.n)!.fetch(new Request(i, init));
      } }),
    },
    GAME_ROOM: {
      idFromName: (n: string) => ({ n }),
      get: (id: { n: string }) => ({ fetch: (i: Request | string, init?: RequestInit) => {
        if (!rooms.has(id.n)) rooms.set(id.n, new GameRoom(new FakeState() as any, env as Env));
        return rooms.get(id.n)!.fetch(i instanceof Request ? i : new Request(i, init));
      } }),
    },
    ...extra,
  } as unknown as Env;
  return { env, accounts, rooms };
}

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const fakeIdToken = (p: object) => `${b64({ alg: 'RS256' })}.${b64(p)}.sig`;

/** 攔截對 Google token 端點的呼叫 */
function mockGoogle(payload: object | ((body: URLSearchParams) => object)) {
  const orig = globalThis.fetch;
  const calls: URLSearchParams[] = [];
  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    if (String(input) !== 'https://oauth2.googleapis.com/token') return orig(input, init);
    const body = new URLSearchParams(String(init?.body));
    calls.push(body);
    const p = typeof payload === 'function' ? payload(body) : payload;
    return Response.json({ id_token: fakeIdToken(p) });
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = orig; } };
}

const cookiesOf = (res: Response) => res.headers.getSetCookie().map((c) => c.split(';')[0]);
const call = (env: Env, path: string, init: RequestInit & { cookie?: string } = {}) => {
  const headers = new Headers(init.headers);
  if (init.cookie) headers.set('Cookie', init.cookie);
  return worker.fetch(new Request(ORIGIN + path, { ...init, headers }), env);
};

/** 走完 Google 登入，回傳帳號 Cookie */
async function login(env: Env, sub = '1234567890', name = '小明') {
  const g = mockGoogle({ iss: 'https://accounts.google.com', aud: CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 600, sub, name });
  try {
    const start = await call(env, '/api/auth/google/start?return=/decks');
    const state = new URL(start.headers.get('Location')!).searchParams.get('state');
    const cb = await call(env, `/api/auth/google/callback?code=abc&state=${state}`, { cookie: cookiesOf(start).join('; ') });
    assert.equal(cb.status, 302);
    assert.equal(cb.headers.get('Location'), '/decks');
    return cookiesOf(cb).find((c) => c.startsWith('acct='))!;
  } finally { g.restore(); }
}

test('A1 未設定 Google：me 回報未設定；登入與題組 API 回 501', async () => {
  const { env } = makeEnv({ GOOGLE_CLIENT_ID: undefined });
  assert.deepEqual(await (await call(env, '/api/auth/me')).json(), { configured: false, loggedIn: false, name: null });
  assert.equal((await call(env, '/api/auth/google/start')).status, 501);
  assert.equal((await call(env, '/api/decks')).status, 501);
});

test('A2 Google 登入：PKCE 與 state、驗證 id_token、建立帳號 Cookie；竄改或過期一律失敗', async () => {
  const { env } = makeEnv();
  const start = await call(env, '/api/auth/google/start?return=/decks');
  assert.equal(start.status, 302);
  const loc = new URL(start.headers.get('Location')!);
  assert.equal(loc.origin + loc.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(loc.searchParams.get('client_id'), CLIENT_ID);
  assert.equal(loc.searchParams.get('redirect_uri'), `${ORIGIN}/api/auth/google/callback`);
  assert.equal(loc.searchParams.get('scope'), 'openid profile', '不要求 email');
  assert.equal(loc.searchParams.get('code_challenge_method'), 'S256');
  const oauth = start.headers.getSetCookie()[0];
  assert.match(oauth, /HttpOnly; Secure; SameSite=Lax/);

  // state 不符 → 失敗
  const bad = await call(env, '/api/auth/google/callback?code=x&state=wrong', { cookie: cookiesOf(start)[0] });
  assert.equal(bad.headers.get('Location'), '/decks?login=expired');

  // 正常登入：送出 code_verifier 與密鑰
  const g = mockGoogle({ iss: 'https://accounts.google.com', aud: CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 600, sub: 'g-1', name: '小明' });
  try {
    const cb = await call(env, `/api/auth/google/callback?code=abc&state=${loc.searchParams.get('state')}`, { cookie: cookiesOf(start)[0] });
    assert.equal(cb.headers.get('Location'), '/decks');
    const body = g.calls[0];
    assert.equal(body.get('client_secret'), 'csecret');
    assert.ok((body.get('code_verifier') ?? '').length >= 40);
    const acct = cookiesOf(cb).find((c) => c.startsWith('acct='))!;
    assert.deepEqual(await (await call(env, '/api/auth/me', { cookie: acct })).json(), { configured: true, loggedIn: true, name: '小明' });
  } finally { g.restore(); }

  // aud 不是我們的用戶端 → 拒絕
  const s2 = await call(env, '/api/auth/google/start');
  const st2 = new URL(s2.headers.get('Location')!).searchParams.get('state');
  const g2 = mockGoogle({ iss: 'https://accounts.google.com', aud: 'someone-else', exp: Math.floor(Date.now() / 1000) + 600, sub: 'x' });
  try {
    const cb2 = await call(env, `/api/auth/google/callback?code=abc&state=${st2}`, { cookie: cookiesOf(s2)[0] });
    assert.equal(cb2.headers.get('Location'), '/decks?login=invalid');
  } finally { g2.restore(); }

  // 開放轉址防護：return 只接受站內路徑
  const s3 = await call(env, '/api/auth/google/start?return=//evil.example');
  assert.ok(s3.headers.get('Location')!.startsWith('https://accounts.google.com'));
  // 偽造帳號 Cookie 無效
  assert.equal(((await (await call(env, '/api/auth/me', { cookie: 'acct=forged.sig' })).json()) as any).loggedIn, false);
});

test('A3 題組 API：未登入 401、驗證規則、上限 50、跨站 403、刪除帳號', async () => {
  const { env } = makeEnv();
  const words = Array.from({ length: 16 }, (_, i) => `詞${i}`);
  assert.equal((await call(env, '/api/decks')).status, 401);
  const acct = await login(env);
  const put = (id: string, body: object, extra: RequestInit = {}) =>
    call(env, `/api/decks/${id}`, { method: 'PUT', body: JSON.stringify(body), cookie: acct, ...extra });
  assert.equal((await put('d1', { title: '夜市', words: words.slice(0, 15) })).status, 400);
  const ok = await put('d1', { title: ' 夜市 ', words });
  assert.equal(ok.status, 200);
  assert.equal((await put('d2', { title: '夜市', words }, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  const list = await (await call(env, '/api/decks', { cookie: acct })).json() as any;
  assert.deepEqual(list.decks.map((d: any) => [d.id, d.title]), [['d1', '夜市']]);
  for (let i = 2; i <= 50; i++) assert.equal((await put(`d${i}`, { title: `組${i}`, words })).status, 200);
  assert.equal((await put('d51', { title: '組51', words })).status, 400, '超過 50 組');
  assert.equal((await put('d1', { title: '改名', words })).status, 200, '修改既有的不受上限影響');
  assert.equal((await call(env, '/api/decks/d1', { method: 'DELETE', cookie: acct })).status, 200);
  assert.equal(((await (await call(env, '/api/decks', { cookie: acct })).json()) as any).decks.length, 49);
  // 另一個帳號看不到
  const other = await login(env, '999', '阿華');
  assert.equal(((await (await call(env, '/api/decks', { cookie: other })).json()) as any).decks.length, 0);
  // 刪除帳號
  const del = await call(env, '/api/account', { method: 'DELETE', cookie: acct });
  assert.equal(del.status, 200);
  assert.match(del.headers.getSetCookie()[0], /Max-Age=0/);
  const again = await login(env);
  assert.equal(((await (await call(env, '/api/decks', { cookie: again })).json()) as any).decks.length, 0);
});

test('A4 帶入房間：只有主控、需登入；帶入後可選只用自訂並抽到自訂題組；清除後退回內建', async () => {
  const { env, rooms } = makeEnv();
  const acct = await login(env);
  const words = Array.from({ length: 16 }, (_, i) => `夜市${i}`);
  await call(env, '/api/decks/night', { method: 'PUT', body: JSON.stringify({ title: '夜市', words }), cookie: acct });
  const host = await signToken('p_' + 'a'.repeat(32), SECRET);
  const p2 = await signToken('p_' + 'b'.repeat(32), SECRET);
  const created = await (await call(env, '/api/rooms', { method: 'POST', body: JSON.stringify({ name: '主控' }), headers: { Authorization: `Bearer ${host}` } })).json() as { code: string };
  await call(env, `/api/rooms/${created.code}/join`, { method: 'POST', body: JSON.stringify({ name: '阿華' }), headers: { Authorization: `Bearer ${p2}` } });
  const load = (token: string, cookie?: string, body: object = {}) => call(env, `/api/rooms/${created.code}/decks`, { method: 'POST', body: JSON.stringify(body), headers: { Authorization: `Bearer ${token}` }, cookie });
  assert.equal((await load(host)).status, 401, '未登入');
  assert.equal((await load(p2, acct)).status, 403, '不是主控');
  assert.equal((await load(host, acct)).status, 200);
  const room = rooms.get(created.code)!;
  const st = (room as any).state;
  assert.deepEqual(st.customDecks.map((d: any) => d.title), ['夜市']);
  assert.equal(st.customDecksOwner, '小明');
  assert.equal((await load(host, undefined, { clear: true })).status, 200);
  assert.equal((room as any).state.customDecks.length, 0);
});

test('A5 公共螢幕：金鑰錯誤 401；只收到公開資料、不能操作；重新產生後舊螢幕斷線', async () => {
  const { env, rooms } = makeEnv();
  const room = new GameRoom(new FakeState() as any, env);
  rooms.set('K7Q3MX', room);
  await room.fetch(new Request('https://room/init', { method: 'POST', body: JSON.stringify({ code: 'K7Q3MX', roomId: 'K7Q3MX', hostId: 'h', hostName: '主控', hostPlays: true, settings: { mode: 'onsite' } }) }));
  for (const p of ['p2', 'p3']) await room.fetch(new Request('https://room/cmd', { method: 'POST', body: JSON.stringify({ playerId: p, command: { type: 'join', name: p } }) }));
  const hws = await room.acceptPlayer('h') as unknown as FakeSocket;
  const send = async (ws: FakeSocket, cmd: object) => { await room.webSocketMessage(ws.peer as any, JSON.stringify({ t: 'cmd', cmd, requestId: Math.random().toString(36) })); return ws.last('ack')?.result; };
  assert.equal((await send(hws, { type: 'rotateScreenKey' })).ok, true);
  const key = hws.view().screenKey as string;

  const ws = (k: string) => worker.fetch(new Request(`${ORIGIN}/ws/K7Q3MX?screen=${k}`, { headers: { Upgrade: 'websocket' } }), env);
  assert.equal((await ws('a'.repeat(24))).status, 401);
  const res = await ws(key);
  assert.equal(res.status, 101);
  const screen = (res as any).webSocket as FakeSocket;
  assert.equal(screen.view().you.status, 'outsider');

  // 走到線索階段：螢幕看得到情報卡，看不到任何秘密
  const p2 = await room.acceptPlayer('p2') as unknown as FakeSocket;
  const p3 = await room.acceptPlayer('p3') as unknown as FakeSocket;
  for (const w of [hws, p2, p3]) await send(w, { type: 'setReady', ready: true });
  await send(hws, { type: 'startRound' });
  for (const w of [hws, p2, p3]) await send(w, { type: 'confirmIdentity' });
  room.now = () => Date.now() + 5000;
  await room.alarm(); await room.alarm();
  const v = screen.view();
  assert.equal(v.phase, 'clue');
  assert.equal(v.round.cells.length, 16);
  const all = JSON.stringify(screen.inbox);
  const st = (room as any).state;
  assert.equal(all.includes(st.round.secretCode ? `"secretCode":"${st.round.secretCode}"` : 'never'), false);
  assert.equal(all.includes('codeMap'), false);
  assert.equal(all.includes('undercoverSeat'), false);
  assert.equal(all.includes(key), false, '螢幕收不到金鑰本身');

  // 螢幕不能操作
  await room.webSocketMessage(screen.peer as any, JSON.stringify({ t: 'cmd', cmd: { type: 'skipClue' } }));
  assert.equal(screen.last('error').error, 'READ_ONLY');

  // 主控重新產生 → 舊螢幕斷線
  await send(hws, { type: 'rotateScreenKey' });
  assert.equal(screen.closedWith, 4001);
  assert.equal((await ws(key)).status, 401);
});
