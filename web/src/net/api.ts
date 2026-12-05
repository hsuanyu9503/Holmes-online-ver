// HTTP API 與玩家身分（token 存在這個瀏覽器的 localStorage）

import type { Settings } from '../../../packages/game-core/src/index.ts';

const TOKEN_KEY = '606.token';
const NAME_KEY = '606.name';

export class ApiError extends Error {
  code: string;
  constructor(code: string) { super(code); this.code = code; }
}

export const storage = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* 私密模式等 */ } },
};

export interface Session { playerId: string; token: string }
let session: Session | null = null;
let pending: Promise<Session> | null = null;

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}) } });
  } catch {
    throw new ApiError('NETWORK');
  }
  const data = await res.json().catch(() => ({})) as Record<string, any>;
  if (!res.ok) throw new ApiError(data.result?.error ?? data.error ?? (res.status === 404 ? 'NO_ROOM' : `HTTP_${res.status}`));
  return data as T;
}

export function getSession(): Promise<Session> {
  if (session) return Promise.resolve(session);
  pending ??= request<Session>('/api/session', { method: 'POST', body: JSON.stringify({ token: storage.get(TOKEN_KEY) }) })
    .then((s) => { session = s; storage.set(TOKEN_KEY, s.token); return s; })
    .finally(() => { pending = null; });
  return pending;
}

async function authed<T>(path: string, body: unknown): Promise<T> {
  const s = await getSession();
  return request<T>(path, { method: 'POST', body: JSON.stringify(body), headers: { Authorization: `Bearer ${s.token}` } });
}

export const rememberedName = () => storage.get(NAME_KEY) ?? '';
export const rememberName = (n: string) => storage.set(NAME_KEY, n.trim());

export async function createRoom(name: string, hostPlays: boolean, settings: Partial<Settings>): Promise<string> {
  rememberName(name);
  const r = await authed<{ code: string }>('/api/rooms', { name, hostPlays, settings });
  return r.code;
}

export interface RoomInfo { exists: boolean; code: string; phase: string; mode: Settings['mode']; seatsTaken: number }
export const roomInfo = (code: string) => request<RoomInfo>(`/api/rooms/${encodeURIComponent(code)}`);

export async function joinRoom(code: string, name: string) {
  rememberName(name);
  await authed(`/api/rooms/${encodeURIComponent(code)}/join`, { name });
}

export async function requestReclaim(code: string, name: string) {
  rememberName(name);
  await authed(`/api/rooms/${encodeURIComponent(code)}/reclaim`, { name });
}

export function normalizeCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}
