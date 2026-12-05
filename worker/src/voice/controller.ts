// 語音控制：GameRoom 是唯一能決定「誰可以發言」的地方。
//
// - 加入語音時只發「只能聽」的 token（效期 10 分鐘）；玩家連上 LiveKit 後回報，伺服器才依當下狀態開放發言權。
//   因此不會有「token 發出後狀態變了，卻帶著發言權連進來」的空窗。
// - 每次狀態改變後比對「上次套用的發言名單」與「現在應有的名單」，只更新有變化的人。
//   上次名單存在 Durable Object 儲存裡，休眠喚醒後也不會漏掉收回權限。
// - 所有 LiveKit 呼叫依序執行（佇列），避免「開放」與「收回」的請求順序顛倒。
// - 語音房關閉（進入投票、換輪、關房）時刪除 LiveKit 房間，並把使用分鐘數記到額度計量器。

import { seatOfIdentity, voiceIdentity, voiceStatus, type State } from '../../../packages/game-core/src/index.ts';
import { LiveKitError, LiveKitRoomService } from './livekit.ts';

export interface VoiceEnv {
  LIVEKIT_URL?: string;
  LIVEKIT_API_KEY?: string;
  LIVEKIT_API_SECRET?: string;
  VOICE_METER?: DurableObjectNamespace;
}

/** 每月免費 5,000 分鐘；超過 4,800 分鐘就不再讓人加入，保留緩衝。 */
export const VOICE_LIMIT = 5000;
export const VOICE_BLOCK_AT = 4800;
const TOKEN_TTL = 10 * 60;

interface Stored {
  room: string | null;
  speakers: number[];
  /** identity → 加入時間（用來計算分鐘數） */
  joined: Record<string, number>;
}
const EMPTY: Stored = { room: null, speakers: [], joined: {} };

export type TokenResult =
  | { ok: true; url: string; token: string; identity: string; usedMinutes: number; limitMinutes: number }
  | { ok: false; error: 'VOICE_NOT_CONFIGURED' | 'VOICE_CLOSED' | 'NOT_MEMBER' | 'VOICE_QUOTA' | 'VOICE_ERROR' };

export function voiceConfigured(env: VoiceEnv): boolean {
  return !!(env.LIVEKIT_URL && env.LIVEKIT_API_KEY && env.LIVEKIT_API_SECRET && /^wss:\/\/[A-Za-z0-9.-]+\/?$/.test(env.LIVEKIT_URL));
}

export const monthKey = (now: number) => new Date(now).toISOString().slice(0, 7);

export class VoiceController {
  private chain: Promise<unknown> = Promise.resolve();
  private lk: LiveKitRoomService | null;

  constructor(
    private storage: DurableObjectStorage,
    private env: VoiceEnv,
    private now: () => number,
    fetchImpl?: typeof fetch,
  ) {
    this.lk = voiceConfigured(env)
      ? new LiveKitRoomService({ url: env.LIVEKIT_URL!.replace(/\/$/, ''), apiKey: env.LIVEKIT_API_KEY!, apiSecret: env.LIVEKIT_API_SECRET! }, fetchImpl)
      : null;
  }

  /** 依序執行，前一個失敗不影響下一個。 */
  private run<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.chain.then(fn, fn);
    this.chain = p.catch(() => undefined);
    return p;
  }

  private async load(): Promise<Stored> {
    return (await this.storage.get<Stored>('voice')) ?? { ...EMPTY, joined: {} };
  }
  private save(v: Stored) { return this.storage.put('voice', v); }

  /** 發「只能聽」的加入 token。 */
  issueToken(state: State, playerId: string, name: string): Promise<TokenResult> {
    return this.run(async () => {
      if (!this.lk) return { ok: false, error: 'VOICE_NOT_CONFIGURED' } as const;
      const vs = voiceStatus(state);
      if (!vs.open || !vs.room) return { ok: false, error: 'VOICE_CLOSED' } as const;
      const identity = voiceIdentity(state, playerId);
      if (!identity) return { ok: false, error: 'NOT_MEMBER' } as const;
      const used = await this.usedMinutes();
      if (used >= VOICE_BLOCK_AT) return { ok: false, error: 'VOICE_QUOTA' } as const;
      const token = await this.lk.joinToken(vs.room, identity, name, 'listen', TOKEN_TTL);
      return { ok: true, url: this.env.LIVEKIT_URL!.replace(/\/$/, ''), token, identity, usedMinutes: Math.round(used), limitMinutes: VOICE_LIMIT } as const;
    });
  }

  /** 玩家回報已連上 LiveKit：記錄時間，並依現在狀態給予（或不給）發言權。 */
  joined(state: State, playerId: string): Promise<void> {
    return this.run(async () => {
      if (!this.lk) return;
      const vs = voiceStatus(state);
      const identity = voiceIdentity(state, playerId);
      if (!vs.open || !vs.room || !identity) return;
      const v = await this.load();
      if (v.room !== vs.room) { v.room = vs.room; v.speakers = []; v.joined = {}; }
      v.joined[identity] ??= this.now();
      // 不改動 v.speakers：之後排隊的 sync 仍要依它比對其他人的變化
      await this.save(v);
      const seat = seatOfIdentity(identity);
      if (seat !== null && vs.speakers.includes(seat)) await this.setRole(vs.room, identity, 'speak');
    });
  }

  /** 玩家離開語音（或連線全部中斷）：結算分鐘數。 */
  left(state: State, playerId: string): Promise<void> {
    return this.run(async () => {
      const identity = voiceIdentity(state, playerId);
      if (!identity) return;
      const v = await this.load();
      const at = v.joined[identity];
      if (at === undefined) return;
      delete v.joined[identity];
      await this.save(v);
      await this.addMinutes((this.now() - at) / 60_000);
    });
  }

  /** 狀態改變後呼叫：開放／收回發言權，或關閉語音房。 */
  sync(state: State | null): Promise<void> {
    return this.run(async () => {
      const v = await this.load();
      const vs = state ? voiceStatus(state) : { open: false, room: null, speakers: [] as number[] };

      // 語音房關閉或換輪：刪除舊房間、結算分鐘數
      if (v.room && (!vs.open || v.room !== vs.room)) {
        const now = this.now();
        const minutes = Object.values(v.joined).reduce((sum, at) => sum + (now - at) / 60_000, 0);
        const old = v.room;
        await this.save({ ...EMPTY, joined: {} });
        if (this.lk) await this.lk.deleteRoom(old).catch(() => undefined);
        if (minutes > 0) await this.addMinutes(minutes);
        if (!vs.open) return;
        v.room = null; v.speakers = []; v.joined = {};
      }
      if (!vs.open || !vs.room || !this.lk) return;
      if (v.room === null) { await this.save({ room: vs.room, speakers: vs.speakers, joined: {} }); return; }

      const before = new Set(v.speakers), after = new Set(vs.speakers);
      const revoke = [...before].filter((s) => !after.has(s));
      const grant = [...after].filter((s) => !before.has(s));
      if (!revoke.length && !grant.length) return;
      v.speakers = vs.speakers;
      await this.save(v);
      // 先收回再開放。收回一律送出（不看是否記錄為已加入）：安全優先，對方不在房間時 LiveKit 回 404，忽略即可
      for (const s of revoke) await this.setRole(vs.room, `seat-${s}`, 'listen');
      for (const s of grant) if (`seat-${s}` in v.joined) await this.setRole(vs.room, `seat-${s}`, 'speak');
    });
  }

  private async setRole(room: string, identity: string, role: 'listen' | 'speak') {
    try {
      await this.lk!.setRole(room, identity, role);
    } catch (e) {
      // 參與者不在房間（已離開或還沒連上）：忽略
      if (e instanceof LiveKitError && (e.status === 404 || /not.?found/i.test(e.body))) return;
      console.error('voice setRole failed', role, identity, String(e));
    }
  }

  private meter(): DurableObjectStub | null {
    const ns = this.env.VOICE_METER;
    return ns ? ns.get(ns.idFromName('global')) : null;
  }

  async usedMinutes(): Promise<number> {
    const m = this.meter();
    if (!m) return 0;
    try {
      const r = await m.fetch(`https://meter/get?month=${monthKey(this.now())}`);
      return ((await r.json()) as { minutes: number }).minutes ?? 0;
    } catch { return 0; }
  }

  private async addMinutes(minutes: number) {
    const m = this.meter();
    if (!m || !(minutes > 0)) return;
    try {
      await m.fetch('https://meter/add', { method: 'POST', body: JSON.stringify({ month: monthKey(this.now()), minutes }) });
    } catch (e) { console.error('voice meter failed', String(e)); }
  }
}

/** 全站共用一個的語音分鐘計量器（Durable Object）。 */
export class VoiceMeter {
  constructor(private ctx: DurableObjectState) {}

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/get') {
      const month = url.searchParams.get('month') ?? '';
      return Response.json({ month, minutes: (await this.ctx.storage.get<number>(`m:${month}`)) ?? 0 });
    }
    if (url.pathname === '/add' && req.method === 'POST') {
      const b = await req.json() as { month: string; minutes: number };
      if (!/^\d{4}-\d{2}$/.test(b.month) || !(b.minutes > 0) || b.minutes > 24 * 60 * 8) return Response.json({ error: 'BAD_INPUT' }, { status: 400 });
      const key = `m:${b.month}`;
      const total = ((await this.ctx.storage.get<number>(key)) ?? 0) + b.minutes;
      await this.ctx.storage.put(key, total);
      return Response.json({ month: b.month, minutes: total });
    }
    return Response.json({ error: 'NOT_FOUND' }, { status: 404 });
  }
}
