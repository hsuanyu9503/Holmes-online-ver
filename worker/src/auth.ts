// 玩家身分：伺服器簽發的 token（效果等同匿名登入）。
// 格式：base64url(JSON {pid, iat}) + "." + base64url(HMAC-SHA256)

const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const pad = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export function newPlayerId(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return 'p_' + Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

export async function signToken(playerId: string, secret: string, now = Date.now()): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify({ pid: playerId, iat: now })));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(body)));
  return `${body}.${b64url(sig)}`;
}

/** 驗證成功回傳 playerId，否則 null。 */
export async function verifyToken(token: string | null | undefined, secret: string): Promise<string | null> {
  if (!token || token.length > 512) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  try {
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), fromB64url(sig), enc.encode(body));
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(fromB64url(body)));
    return typeof payload.pid === 'string' && /^p_[0-9a-f]{32}$/.test(payload.pid) ? payload.pid : null;
  } catch {
    return null;
  }
}

/** 六碼房號：排除容易混淆的 0/O、1/I。 */
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function newRoomCode(): string {
  const b = new Uint32Array(6);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => CODE_ALPHABET[x % CODE_ALPHABET.length]).join('');
}

export function isRoomCode(s: string): boolean {
  return /^[A-HJ-NP-Z2-9]{6}$/.test(s);
}
