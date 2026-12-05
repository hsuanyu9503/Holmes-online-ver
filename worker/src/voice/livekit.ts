// LiveKit 伺服器端：簽發加入 token（JWT HS256）與呼叫 RoomService API（Twirp）。
// 使用 WebCrypto 實作，不需要額外套件；API Secret 只存在 Worker，絕不送到瀏覽器。
// 文件：https://docs.livekit.io/reference/other/roomservice-api/

export interface LiveKitConfig {
  /** 例如 wss://606-online-xxxx.livekit.cloud */
  url: string;
  apiKey: string;
  apiSecret: string;
}

export class LiveKitError extends Error {
  constructor(public status: number, public body: string) { super(`LiveKit ${status}: ${body.slice(0, 300)}`); }
}

export interface VideoGrant {
  room?: string;
  roomJoin?: boolean;
  roomCreate?: boolean;
  roomList?: boolean;
  roomAdmin?: boolean;
  canPublish?: boolean;
  canSubscribe?: boolean;
  canPublishData?: boolean;
  canPublishSources?: string[];
}

const enc = new TextEncoder();
const b64url = (bytes: Uint8Array) => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const b64urlJson = (obj: unknown) => b64url(enc.encode(JSON.stringify(obj)));

/** 簽發 LiveKit access token。 */
export async function signLiveKitToken(cfg: LiveKitConfig, opts: {
  identity?: string; name?: string; ttlSeconds: number; video: VideoGrant; now?: number;
}): Promise<string> {
  const now = Math.floor((opts.now ?? Date.now()) / 1000);
  const payload: Record<string, unknown> = { iss: cfg.apiKey, nbf: now, exp: now + opts.ttlSeconds, video: opts.video };
  if (opts.identity) { payload.sub = opts.identity; payload.jti = opts.identity; }
  if (opts.name) payload.name = opts.name;
  const head = `${b64urlJson({ alg: 'HS256', typ: 'JWT' })}.${b64urlJson(payload)}`;
  const key = await crypto.subtle.importKey('raw', enc.encode(cfg.apiSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(head)));
  return `${head}.${b64url(sig)}`;
}

/** 依角色產生參與者權限：聆聽者只能聽，發言者只能發布麥克風。 */
export function voicePermission(role: 'listen' | 'speak') {
  return {
    can_subscribe: true,
    can_publish: role === 'speak',
    can_publish_data: false,
    can_publish_sources: role === 'speak' ? ['MICROPHONE'] : [],
  };
}

export interface LkParticipant {
  identity: string;
  name?: string;
  state?: string;
  permission?: Record<string, unknown>;
  tracks?: { source?: string; muted?: boolean }[];
}

export class LiveKitRoomService {
  private httpBase: string;
  constructor(private cfg: LiveKitConfig, private fetchImpl: typeof fetch = (...a) => fetch(...a)) {
    this.httpBase = cfg.url.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:').replace(/\/+$/, '');
  }

  private async call<T>(method: string, body: unknown, grant: VideoGrant): Promise<T> {
    const token = await signLiveKitToken(this.cfg, { ttlSeconds: 60, video: grant });
    const res = await this.fetchImpl(`${this.httpBase}/twirp/livekit.RoomService/${method}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new LiveKitError(res.status, text);
    return (text ? JSON.parse(text) : {}) as T;
  }

  createRoom(name: string, emptyTimeoutSeconds = 600) {
    return this.call<{ name: string; sid?: string }>('CreateRoom', { name, empty_timeout: emptyTimeoutSeconds, max_participants: 10 }, { roomCreate: true });
  }

  /** 通話中即時更改權限；收回發布權時，LiveKit 會自動取消該參與者已發布的音軌。 */
  setRole(room: string, identity: string, role: 'listen' | 'speak') {
    return this.call<LkParticipant>('UpdateParticipant', { room, identity, permission: voicePermission(role) }, { roomAdmin: true, room });
  }

  listParticipants(room: string) {
    return this.call<{ participants?: LkParticipant[] }>('ListParticipants', { room }, { roomAdmin: true, room });
  }

  removeParticipant(room: string, identity: string) {
    return this.call<unknown>('RemoveParticipant', { room, identity }, { roomAdmin: true, room });
  }

  deleteRoom(room: string) {
    return this.call<unknown>('DeleteRoom', { room }, { roomCreate: true });
  }

  /** 產生瀏覽器加入用的 token（初始權限依角色）。 */
  joinToken(room: string, identity: string, name: string, role: 'listen' | 'speak', ttlSeconds: number) {
    return signLiveKitToken(this.cfg, {
      identity, name, ttlSeconds,
      video: {
        room, roomJoin: true, canSubscribe: true, canPublish: role === 'speak', canPublishData: false,
        canPublishSources: role === 'speak' ? ['microphone'] : [],
      },
    });
  }
}
