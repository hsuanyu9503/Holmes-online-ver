// 帳號（規格 v1.2）：Google 登入，只用來保存自訂題組。
//
//   GET    /api/auth/google/start?return=/decks   轉到 Google 登入（PKCE + state）
//   GET    /api/auth/google/callback               Google 回來：換 token、建立帳號 Cookie
//   GET    /api/auth/me                            { configured, loggedIn, name }
//   POST   /api/auth/logout                        清除 Cookie
//   DELETE /api/account                            刪除帳號與所有題組
//   GET    /api/decks                              我的題組
//   PUT    /api/decks/:id                          新增或修改一組 { title, words }
//   DELETE /api/decks/:id                          刪除一組
//
// 帳號資料存在 AccountStore Durable Object（每個帳號一個）；只存 Google 代號（sub）與顯示名稱。

import { DECK_RULES, validateDeck } from '../../../packages/game-core/src/index.ts';
import { decodeJwtPayload, randomToken, sha256b64url, signPayload, verifyPayload } from '../auth.ts';

export interface AccountEnv {
  TOKEN_SECRET: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  ACCOUNTS?: DurableObjectNamespace;
  /** 只供測試：替換 Google 登入頁網址 */
  GOOGLE_AUTH_ENDPOINT?: string;
}

export const ACCT_COOKIE = 'acct';
const OAUTH_COOKIE = 'oauth';
const ACCT_TTL = 30 * 24 * 3600 * 1000;
const OAUTH_TTL = 10 * 60 * 1000;
const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';

export interface Account { sub: string; name: string }
export interface StoredDeck { id: string; title: string; words: string[]; updatedAt: number }

const json = (body: unknown, status = 200, headers: HeadersInit = {}) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });

export const loginConfigured = (env: AccountEnv) => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.ACCOUNTS);

function cookie(req: Request, name: string): string | null {
  const h = req.headers.get('Cookie') ?? '';
  for (const part of h.split(/;\s*/)) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i) === name) return decodeURIComponent(part.slice(i + 1));
  }
  return null;
}

function setCookie(name: string, value: string, maxAgeSec: number, path = '/'): string {
  return `${name}=${encodeURIComponent(value)}; Path=${path}; Max-Age=${maxAgeSec}; HttpOnly; Secure; SameSite=Lax`;
}

/** 從 Cookie 取得登入中的帳號。 */
export async function currentAccount(req: Request, env: AccountEnv): Promise<Account | null> {
  const p = await verifyPayload<{ sub: string; name: string }>(cookie(req, ACCT_COOKIE), env.TOKEN_SECRET, 'acct');
  return p && typeof p.sub === 'string' ? { sub: p.sub, name: String(p.name ?? '') } : null;
}

const store = (env: AccountEnv, sub: string) => env.ACCOUNTS!.get(env.ACCOUNTS!.idFromName(`google:${sub}`));

/** 只接受同站請求（擋跨站表單）；瀏覽器會送 Sec-Fetch-Site。 */
function sameSite(req: Request): boolean {
  const s = req.headers.get('Sec-Fetch-Site');
  return !s || s === 'same-origin' || s === 'none';
}

/** 只允許站內相對路徑，避免開放轉址。 */
const safeReturn = (r: string | null) => (r && /^\/[A-Za-z0-9/_-]{0,60}$/.test(r) && !r.startsWith('//') ? r : '/decks');

export async function handleAccount(req: Request, env: AccountEnv, path: string, fetchImpl: typeof fetch = fetch): Promise<Response | null> {
  const url = new URL(req.url);

  if (path === '/api/auth/me' && req.method === 'GET') {
    const a = await currentAccount(req, env);
    return json({ configured: loginConfigured(env), loggedIn: !!a, name: a?.name ?? null });
  }

  if (path === '/api/auth/google/start' && req.method === 'GET') {
    if (!loginConfigured(env)) return json({ error: 'LOGIN_NOT_CONFIGURED' }, 501);
    const state = randomToken(16);
    const verifier = randomToken(32);
    const ret = safeReturn(url.searchParams.get('return'));
    const tmp = await signPayload({ use: 'oauth', state, verifier, ret, exp: Date.now() + OAUTH_TTL }, env.TOKEN_SECRET);
    const auth = new URL(env.GOOGLE_AUTH_ENDPOINT ?? GOOGLE_AUTH);
    auth.search = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID!, redirect_uri: `${url.origin}/api/auth/google/callback`, response_type: 'code',
      scope: 'openid profile', state, code_challenge: await sha256b64url(verifier), code_challenge_method: 'S256', prompt: 'select_account',
    }).toString();
    return new Response(null, { status: 302, headers: { Location: auth.toString(), 'Set-Cookie': setCookie(OAUTH_COOKIE, tmp, OAUTH_TTL / 1000, '/api/auth'), 'Cache-Control': 'no-store' } });
  }

  if (path === '/api/auth/google/callback' && req.method === 'GET') {
    const fail = (why: string) => new Response(null, { status: 302, headers: { Location: `/decks?login=${why}`, 'Set-Cookie': setCookie(OAUTH_COOKIE, '', 0, '/api/auth') } });
    if (!loginConfigured(env)) return fail('not_configured');
    const tmp = await verifyPayload<{ state: string; verifier: string; ret: string }>(cookie(req, OAUTH_COOKIE), env.TOKEN_SECRET, 'oauth');
    const code = url.searchParams.get('code');
    if (url.searchParams.get('error')) return fail('cancelled');
    if (!tmp || !code || url.searchParams.get('state') !== tmp.state) return fail('expired');

    const res = await fetchImpl(GOOGLE_TOKEN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code, client_id: env.GOOGLE_CLIENT_ID!, client_secret: env.GOOGLE_CLIENT_SECRET!,
        redirect_uri: `${url.origin}/api/auth/google/callback`, grant_type: 'authorization_code', code_verifier: tmp.verifier,
      }).toString(),
    });
    if (!res.ok) return fail('token');
    const tok = await res.json() as { id_token?: string };
    // id_token 直接由 Google 的 token 端點經 TLS 取得（OIDC Core 3.1.3.7），驗證發行者、對象與期限即可
    const p = tok.id_token ? decodeJwtPayload(tok.id_token) : null;
    const now = Math.floor(Date.now() / 1000);
    if (!p || !['accounts.google.com', 'https://accounts.google.com'].includes(String(p.iss)) || p.aud !== env.GOOGLE_CLIENT_ID
      || typeof p.exp !== 'number' || p.exp < now || typeof p.sub !== 'string' || !/^[0-9A-Za-z_-]{1,64}$/.test(p.sub)) return fail('invalid');
    const name = String(p.name ?? p.given_name ?? '玩家').slice(0, 40);
    await store(env, p.sub).fetch('https://acct/profile', { method: 'PUT', body: JSON.stringify({ name }) });
    const acct = await signPayload({ use: 'acct', sub: p.sub, name, exp: Date.now() + ACCT_TTL }, env.TOKEN_SECRET);
    const headers = new Headers({ Location: tmp.ret, 'Cache-Control': 'no-store' });
    headers.append('Set-Cookie', setCookie(ACCT_COOKIE, acct, ACCT_TTL / 1000));
    headers.append('Set-Cookie', setCookie(OAUTH_COOKIE, '', 0, '/api/auth'));
    return new Response(null, { status: 302, headers });
  }

  if (path === '/api/auth/logout' && req.method === 'POST') {
    if (!sameSite(req)) return json({ error: 'FORBIDDEN' }, 403);
    return json({ ok: true }, 200, { 'Set-Cookie': setCookie(ACCT_COOKIE, '', 0) });
  }

  const deckMatch = path.match(/^\/api\/decks(?:\/([A-Za-z0-9_-]{1,40}))?$/);
  if (path === '/api/account' || deckMatch) {
    if (!loginConfigured(env)) return json({ error: 'LOGIN_NOT_CONFIGURED' }, 501);
    if (req.method !== 'GET' && !sameSite(req)) return json({ error: 'FORBIDDEN' }, 403);
    const a = await currentAccount(req, env);
    if (!a) return json({ error: 'LOGIN_REQUIRED' }, 401);
    const s = store(env, a.sub);
    if (path === '/api/account' && req.method === 'DELETE') {
      await s.fetch('https://acct/all', { method: 'DELETE' });
      return json({ ok: true }, 200, { 'Set-Cookie': setCookie(ACCT_COOKIE, '', 0) });
    }
    if (!deckMatch) return json({ error: 'METHOD' }, 405);
    const id = deckMatch[1];
    if (!id && req.method === 'GET') return s.fetch('https://acct/decks');
    if (id && req.method === 'PUT') {
      const text = await req.text();
      if (text.length > 4096) return json({ error: 'TOO_LARGE' }, 413);
      let body: unknown;
      try { body = JSON.parse(text); } catch { return json({ error: 'BAD_JSON' }, 400); }
      const v = validateDeck(body as { title?: unknown; words?: unknown });
      if (!v.ok) return json({ error: 'INVALID_DECK', message: v.error }, 400);
      return s.fetch(`https://acct/decks/${id}`, { method: 'PUT', body: JSON.stringify({ title: v.title, words: v.words }) });
    }
    if (id && req.method === 'DELETE') return s.fetch(`https://acct/decks/${id}`, { method: 'DELETE' });
    return json({ error: 'METHOD' }, 405);
  }
  return null;
}

/** 讀取帳號的所有題組（帶入房間用）。 */
export async function loadDecks(env: AccountEnv, a: Account): Promise<StoredDeck[]> {
  const r = await store(env, a.sub).fetch('https://acct/decks');
  return ((await r.json()) as { decks: StoredDeck[] }).decks;
}

/** 每個帳號一個的儲存（Durable Object）。 */
export class AccountStore {
  constructor(private ctx: DurableObjectState) {}

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const st = this.ctx.storage;
    if (url.pathname === '/profile' && req.method === 'PUT') {
      const b = await req.json() as { name: string };
      const prev = (await st.get<{ createdAt: number }>('profile')) ?? { createdAt: Date.now() };
      await st.put('profile', { ...prev, name: b.name, lastLoginAt: Date.now() });
      return json({ ok: true });
    }
    if (url.pathname === '/all' && req.method === 'DELETE') {
      await st.deleteAll();
      return json({ ok: true });
    }
    const decks = (await st.get<Record<string, StoredDeck>>('decks')) ?? {};
    if (url.pathname === '/decks' && req.method === 'GET') {
      return json({ decks: Object.values(decks).sort((a, b) => a.updatedAt - b.updatedAt) });
    }
    const m = url.pathname.match(/^\/decks\/([A-Za-z0-9_-]{1,40})$/);
    if (m && req.method === 'PUT') {
      const b = await req.json() as { title: string; words: string[] };
      if (!decks[m[1]] && Object.keys(decks).length >= DECK_RULES.PER_ACCOUNT) return json({ error: 'DECK_LIMIT' }, 400);
      decks[m[1]] = { id: m[1], title: b.title, words: b.words, updatedAt: Date.now() };
      await st.put('decks', decks);
      return json({ ok: true, deck: decks[m[1]] });
    }
    if (m && req.method === 'DELETE') {
      delete decks[m[1]];
      await st.put('decks', decks);
      return json({ ok: true });
    }
    return json({ error: 'NOT_FOUND' }, 404);
  }
}
