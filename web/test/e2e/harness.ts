// 端對端測試環境：本機 HTTP 伺服器 + 行程內的 Worker／GameRoom + Playwright 攔截 WebSocket。
// 不需要 Cloudflare 帳號或 wrangler；前端以 esbuild 打包（與 Vite 使用相同原始碼）。
import { createServer, type Server } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync, existsSync, copyFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, extname } from 'node:path';
import worker, { type Env } from '../../../worker/src/index.ts';
import { GameRoom } from '../../../worker/src/game-room.ts';
import { verifyToken } from '../../../worker/src/auth.ts';
import { FakeState } from '../../../worker/test/fakes.ts';
import { VoiceMeter } from '../../../worker/src/voice/controller.ts';
import { AccountStore } from '../../../worker/src/account/account.ts';

export const SECRET = 'e2e-secret-0123456789-abcdefghijklmnopqrstuvwxyz';
const WEB = new URL('../../', import.meta.url).pathname;
const OUT = join(WEB, '.e2e-dist');
const TOOLS = process.env.NODE_TOOLS ?? '/opt/npm-tools/node_modules';
const req = createRequire(join(TOOLS, 'x.js'));

/** 以 esbuild 打包前端到 .e2e-dist（React 取自本機工具目錄；字體以空檔代替）。 */
export async function buildWeb() {
  const esbuild = req('esbuild');
  mkdirSync(OUT, { recursive: true });
  const empty = join(OUT, 'empty.css');
  writeFileSync(empty, '');
  await esbuild.build({
    entryPoints: [join(WEB, 'src/main.tsx')],
    bundle: true, outdir: OUT, entryNames: 'app', format: 'esm', jsx: 'automatic', target: 'es2022',
    alias: {
      react: join(TOOLS, 'react'), 'react-dom': join(TOOLS, 'react-dom'), 'react/jsx-runtime': join(TOOLS, 'react/jsx-runtime.js'),
      '@fontsource/iansui': empty,
    },
    loader: { '.css': 'css' }, logLevel: 'error',
  });
  writeFileSync(join(OUT, 'index.html'), readFileSync(join(WEB, 'index.html'), 'utf8')
    .replace('<script type="module" src="/src/main.tsx"></script>', '<link rel="stylesheet" href="/app.css"><script type="module" src="/app.js"></script>'));
  if (existsSync(join(WEB, 'public/dev.html'))) copyFileSync(join(WEB, 'public/dev.html'), join(OUT, 'dev.html'));
  mkdirSync(join(OUT, 'img'), { recursive: true });
  for (const f of readdirSync(join(WEB, 'public/img'))) copyFileSync(join(WEB, 'public/img', f), join(OUT, 'img', f));
}

export class Backend {
  rooms = new Map<string, GameRoom>();
  env: Env;
  server!: Server;
  port = 0;
  private pump: ReturnType<typeof setInterval> | null = null;
  /** 語音：伺服器對 LiveKit 的每一次 API 呼叫 */
  liveKitCalls: { method: string; body: any }[] = [];
  onLiveKit: ((method: string, body: any) => Promise<void>) | null = null;
  private origFetch = globalThis.fetch;

  /** 假 Google：回傳的使用者 */
  googleUser = { sub: 'g-e2e-1', name: '小明' };

  constructor(opts: { voice?: boolean; accounts?: boolean } = {}) {
    const rooms = this.rooms;
    const self = this;
    const voiceEnv = opts.voice ? (() => {
      const meter = new VoiceMeter(new FakeState() as any);
      // 攔截 GameRoom 對 LiveKit 的 HTTP 呼叫
      globalThis.fetch = (async (input: any, init?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input);
        if (!url.includes('.livekit.cloud/twirp/')) return self.origFetch(input, init);
        const method = url.split('/').pop()!;
        const body = JSON.parse(String(init?.body ?? '{}'));
        self.liveKitCalls.push({ method, body });
        await self.onLiveKit?.(method, body);
        return new Response('{}', { status: 200 });
      }) as typeof fetch;
      return {
        LIVEKIT_URL: 'wss://e2e.livekit.cloud', LIVEKIT_API_KEY: 'APIe2e', LIVEKIT_API_SECRET: 'e2e-livekit-secret-0123456789abcdef',
        VOICE_METER: { idFromName: () => ({}), get: () => ({ fetch: (i: string, n?: RequestInit) => meter.fetch(new Request(i, n)) }) },
      };
    })() : {};
    const accountEnv = opts.accounts ? (() => {
      const stores = new Map<string, AccountStore>();
      const prev = globalThis.fetch;
      // 攔截 Worker 對 Google token 端點的呼叫，回傳假的 id_token
      globalThis.fetch = (async (input: any, init?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url !== 'https://oauth2.googleapis.com/token') return prev(input, init);
        const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
        const p = { iss: 'https://accounts.google.com', aud: 'e2e-client', exp: Math.floor(Date.now() / 1000) + 600, ...self.googleUser };
        return Response.json({ id_token: `${b64({ alg: 'RS256' })}.${b64(p)}.sig` });
      }) as typeof fetch;
      return {
        GOOGLE_CLIENT_ID: 'e2e-client', GOOGLE_CLIENT_SECRET: 'e2e-secret', GOOGLE_AUTH_ENDPOINT: 'http://localhost/__fake_google',
        ACCOUNTS: { idFromName: (n: string) => ({ n }), get: (id: { n: string }) => ({ fetch: (i: string, init?: RequestInit) => {
          if (!stores.has(id.n)) stores.set(id.n, new AccountStore(new FakeState() as any));
          return stores.get(id.n)!.fetch(new Request(i, init));
        } }) },
      };
    })() : {};
    this.env = {
      ...voiceEnv,
      ...accountEnv,
      TOKEN_SECRET: SECRET,
      GAME_ROOM: {
        idFromName: (name: string) => ({ name, toString: () => name }),
        get: (id: { name: string }) => ({
          fetch: async (input: Request | string, init?: RequestInit) => {
            if (!rooms.has(id.name)) rooms.set(id.name, new GameRoom(new FakeState() as any, self.env));
            return rooms.get(id.name)!.fetch(input instanceof Request ? input : new Request(input, init));
          },
        }),
      } as unknown as DurableObjectNamespace,
    };
  }

  async start(): Promise<string> {
    this.server = createServer(async (rq, rs) => {
      const url = `http://localhost:${this.port}${rq.url}`;
      const path = new URL(url).pathname;
      if (path === '/__fake_google') {
        // 假 Google 登入頁：直接帶著 code 與 state 轉回 callback
        const st = new URL(url).searchParams.get('state');
        rs.writeHead(302, { location: `/api/auth/google/callback?code=fake&state=${st}` });
        rs.end();
        return;
      }
      if (path.startsWith('/api/')) {
        const chunks: Buffer[] = [];
        for await (const c of rq) chunks.push(c as Buffer);
        const body = chunks.length ? Buffer.concat(chunks) : undefined;
        const res = await worker.fetch(new Request(url, { method: rq.method, headers: rq.headers as any, body: rq.method === 'GET' || rq.method === 'HEAD' ? undefined : body, redirect: 'manual' }), this.env);
        const headers: Record<string, string | string[]> = { 'content-type': res.headers.get('content-type') ?? 'application/json' };
        if (res.headers.get('location')) headers.location = res.headers.get('location')!;
        const cookies = res.headers.getSetCookie();
        if (cookies.length) headers['set-cookie'] = cookies;
        rs.writeHead(res.status, headers);
        rs.end(Buffer.from(await res.arrayBuffer()));
        return;
      }
      let file = join(OUT, path === '/' ? 'index.html' : path);
      if (!existsSync(file) || !extname(file)) file = join(OUT, 'index.html'); // SPA
      const type = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp' }[extname(file)] ?? 'application/octet-stream';
      rs.writeHead(200, { 'content-type': type });
      rs.end(readFileSync(file));
    });
    await new Promise<void>((r) => this.server.listen(0, () => r()));
    this.port = (this.server.address() as any).port;
    if ((this.env as any).GOOGLE_AUTH_ENDPOINT) (this.env as any).GOOGLE_AUTH_ENDPOINT = `http://localhost:${this.port}/__fake_google`;
    // 模擬 Durable Object alarm：時間到就呼叫 GameRoom.alarm()
    this.pump = setInterval(() => {
      for (const room of this.rooms.values()) {
        const storage = (room as any).ctx.storage;
        if (storage.alarm !== null && storage.alarm <= Date.now()) { storage.alarm = null; void room.alarm(); }
      }
    }, 100);
    return `http://localhost:${this.port}`;
  }

  stop() { this.server?.close(); if (this.pump) clearInterval(this.pump); globalThis.fetch = this.origFetch; }

  /** 把瀏覽器的 WebSocket 接到行程內的 GameRoom。 */
  async attachWebSockets(context: any) {
    await context.routeWebSocket(/\/ws\//, async (route: any) => {
      const url = new URL(route.url());
      const code = url.pathname.split('/').pop()!.toUpperCase();
      const room = this.rooms.get(code);
      const screenKey = url.searchParams.get('screen');
      const pid = screenKey ? null : await verifyToken(url.searchParams.get('token'), SECRET);
      const st = (room as any)?.state;
      const screenOk = !!screenKey && st?.screenKey === screenKey && st?.settings.mode === 'onsite';
      if (!room || (!pid && !screenOk)) { route.close({ code: 1008 }); return; }
      let att: unknown = null;
      const server = {
        readyState: 1,
        send: (d: string) => { if (server.readyState === 1) route.send(d); },
        close: (c?: number) => { server.readyState = 3; route.close({ code: c ?? 1000 }); },
        serializeAttachment: (v: unknown) => { att = structuredClone(v); },
        deserializeAttachment: () => att,
      };
      (globalThis as any).WebSocketPair = class { 0 = {}; 1 = server; };
      route.onMessage((m: string) => { void room.webSocketMessage(server as any, m); });
      route.onClose(() => { server.readyState = 3; void room.webSocketClose(server as any); });
      if (screenOk) await room.acceptScreen(screenKey!); else await room.acceptPlayer(pid!);
    });
  }
}

export function loadPlaywright() {
  return req('playwright');
}
