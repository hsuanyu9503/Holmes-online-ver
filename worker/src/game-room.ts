// GameRoom：每個房間一個 Durable Object，是該房間唯一可信任的遊戲伺服器。
// - 狀態只存在這裡（記憶體 + Durable Object 儲存），秘密永遠不離開。
// - 每個連線只收到 project() 過濾後、屬於自己的那一份畫面資料。
// - 使用 WebSocket Hibernation API：閒置時不計執行時間，喚醒後從儲存讀回狀態。

import {
  createRoom, nextDeadline, project, reduce,
  type Command, type Effect, type Result, type Settings, type State,
} from '../../packages/game-core/src/index.ts';
import { cryptoRng } from './crypto-rng.ts';
import { VoiceController } from './voice/controller.ts';
import type { Env } from './index.ts';

/** 允許玩家從 WebSocket 送出的指令（系統指令與加入流程不在此列）。 */
const CLIENT_COMMANDS = new Set<Command['type']>([
  'leave', 'setReady', 'startRound', 'forceStart', 'updateSettings', 'removePlayer', 'transferHost', 'confirmIdentity',
  'rollDice', 'submitTextClue', 'startSpeaking', 'completeSpoken', 'skipClue', 'setNoMic', 'sendChat', 'sendQuickSignal',
  'controlDiscussion', 'startVote', 'castVote', 'finishVote', 'submitGuess', 'skipGuess', 'nextRound', 'closeRoom',
  'approveSeatReclaim', 'rotateScreenKey',
]);
/** 公共螢幕連線的固定代號（不是成員，project() 只給公開資料） */
export const SCREEN_ID = '__screen__';

const MAX_MESSAGE_BYTES = 4096;
const MAX_MSGS_PER_SECOND = 20;
const MAX_REQUESTS_KEPT = 50;

export type ClientMessage =
  | { t: 'cmd'; cmd: Command; requestId?: string; expectedVersion?: number }
  | { t: 'voice'; op: 'token' | 'joined' | 'left'; id?: string }
  | { t: 'ping' };

export type ServerMessage =
  | { t: 'state'; view: ReturnType<typeof project> }
  | { t: 'ack'; requestId?: string; result: Result }
  | { t: 'signal'; seat: number; signal: string }
  | { t: 'voice'; id?: string; [k: string]: unknown }
  | { t: 'pong'; serverNow: number }
  | { t: 'error'; error: string }
  | { t: 'closed' };

interface Attachment { playerId: string; screen?: boolean; key?: string }

export class GameRoom {
  private ctx: DurableObjectState;
  private env: Env;
  private state: State | null = null;
  private loaded = false;
  private rate = new Map<WebSocket, { windowStart: number; count: number }>();
  /** 測試可替換時鐘 */
  now: () => number = () => Date.now();
  voice: VoiceController;

  constructor(ctx: DurableObjectState, env: Env) {
    this.ctx = ctx;
    this.env = env;
    this.voice = new VoiceController(ctx.storage, env, () => this.now());
    void this.ctx.blockConcurrencyWhile(() => this.load());
  }

  private async load() {
    if (this.loaded) return;
    this.state = (await this.ctx.storage.get<State>('state')) ?? null;
    this.loaded = true;
  }

  // ───────── HTTP（只由 Worker 呼叫） ─────────

  async fetch(req: Request): Promise<Response> {
    await this.load();
    const url = new URL(req.url);
    const json = (body: unknown, status = 200) => Response.json(body, { status });

    if (url.pathname === '/init' && req.method === 'POST') {
      if (this.state && this.state.phase !== 'closed') return json({ error: 'EXISTS' }, 409);
      const b = await req.json() as { code: string; roomId: string; hostId: string; hostName: string; hostPlays: boolean; settings?: Partial<Settings> };
      const now = this.now();
      let s = createRoom({ roomId: b.roomId, code: b.code, hostId: b.hostId, hostName: b.hostName, hostPlays: b.hostPlays }, now);
      if (b.settings && Object.keys(b.settings).length) {
        const out = reduce(s, { actor: b.hostId, command: { type: 'updateSettings', settings: b.settings } }, { now, rng: cryptoRng });
        if (!out.result.ok) return json({ error: out.result.error }, 400);
        s = out.state;
      }
      this.state = s;
      await this.persist();
      return json({ ok: true, code: b.code });
    }

    if (url.pathname === '/info') {
      const s = this.state;
      if (!s || s.phase === 'closed') return json({ exists: false }, 404);
      return json({
        exists: true, code: s.code, phase: s.phase, mode: s.settings.mode,
        seatsTaken: Object.values(s.members).filter((m) => m.seat !== null).length,
      });
    }

    if (url.pathname === '/cmd' && req.method === 'POST') {
      if (!this.state || this.state.phase === 'closed') return json({ error: 'NO_ROOM' }, 404);
      const b = await req.json() as { playerId: string; command: Command };
      if (b.command.type !== 'join' && b.command.type !== 'requestSeatReclaim') return json({ error: 'FORBIDDEN' }, 403);
      const result = await this.apply(b.playerId, b.command);
      return json({ result }, result.ok ? 200 : 400);
    }

    if (url.pathname === '/decks' && req.method === 'POST') {
      if (!this.state || this.state.phase === 'closed') return json({ error: 'NO_ROOM' }, 404);
      const b = await req.json() as { playerId: string; decks: unknown[]; owner: string; deckSource?: Settings['deckSource'] };
      if (this.state.hostId !== b.playerId) return json({ result: { ok: false, error: 'NOT_HOST' } }, 403);
      let result = await this.apply('system', { type: 'setCustomDecks', decks: b.decks as any, owner: b.owner });
      if (result.ok && b.deckSource) result = await this.apply(b.playerId, { type: 'updateSettings', settings: { deckSource: b.deckSource } });
      return json({ result }, result.ok ? 200 : 400);
    }

    if (url.pathname === '/ws') {
      if (req.headers.get('Upgrade') !== 'websocket') return json({ error: 'EXPECTED_WEBSOCKET' }, 426);
      const screenKey = req.headers.get('X-Screen-Key');
      if (screenKey) {
        const s = this.state;
        if (!s || s.phase === 'closed' || !s.screenKey || s.screenKey !== screenKey || s.settings.mode !== 'onsite') return json({ error: 'UNAUTHORIZED' }, 401);
        return new Response(null, { status: 101, webSocket: await this.acceptScreen(screenKey) });
      }
      const playerId = req.headers.get('X-Player-Id');
      if (!playerId) return json({ error: 'UNAUTHORIZED' }, 401);
      if (!this.state || this.state.phase === 'closed') return json({ error: 'NO_ROOM' }, 404);
      const client = await this.acceptPlayer(playerId);
      return new Response(null, { status: 101, webSocket: client });
    }

    return json({ error: 'NOT_FOUND' }, 404);
  }

  /** 建立 WebSocket 並交給 Hibernation API；回傳給瀏覽器的一端。 */
  async acceptPlayer(playerId: string): Promise<WebSocket> {
    await this.load();
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server, [playerId]);
    server.serializeAttachment({ playerId } satisfies Attachment);
    const m = this.state?.members[playerId];
    if (m && !m.online) {
      await this.apply('system', { type: 'presence', playerId, online: true });
    } else {
      this.sendTo(server, playerId);
    }
    return client;
  }

  /** 公共螢幕：只看公開資料，不能送指令。 */
  async acceptScreen(key: string): Promise<WebSocket> {
    await this.load();
    const pair = new WebSocketPair();
    const server = pair[1];
    this.ctx.acceptWebSocket(server, [SCREEN_ID]);
    server.serializeAttachment({ playerId: SCREEN_ID, screen: true, key } satisfies Attachment);
    this.sendTo(server, SCREEN_ID);
    return pair[0];
  }

  // ───────── WebSocket 事件 ─────────

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    await this.load();
    const { playerId, screen } = ws.deserializeAttachment() as Attachment;
    const text = typeof raw === 'string' ? raw : new TextDecoder().decode(raw);
    if (text.length > MAX_MESSAGE_BYTES) return this.send(ws, { t: 'error', error: 'TOO_LARGE' });
    if (!this.allowRate(ws)) return this.send(ws, { t: 'error', error: 'RATE' });

    let msg: ClientMessage;
    try { msg = JSON.parse(text); } catch { return this.send(ws, { t: 'error', error: 'BAD_JSON' }); }

    if (msg.t === 'ping') return this.send(ws, { t: 'pong', serverNow: this.now() });
    if (screen) return this.send(ws, { t: 'error', error: 'READ_ONLY' });
    if (msg.t === 'voice') return this.onVoice(ws, playerId, msg);
    if (msg.t !== 'cmd' || !msg.cmd || typeof msg.cmd.type !== 'string' || !CLIENT_COMMANDS.has(msg.cmd.type)) {
      return this.send(ws, { t: 'error', error: 'BAD_COMMAND' });
    }
    const requestId = typeof msg.requestId === 'string' ? msg.requestId.slice(0, 64) : undefined;
    const expectedVersion = typeof msg.expectedVersion === 'number' ? msg.expectedVersion : undefined;
    // 先回覆 ack，再處理效果（例如關房會關閉連線，必須讓發出者先收到結果）
    const { result, effects, changed } = await this.applyDeferred(playerId, msg.cmd, requestId, expectedVersion);
    this.send(ws, { t: 'ack', requestId, result });
    if (!result.ok && result.error === 'STALE') this.sendTo(ws, playerId);
    if (changed) await this.syncVoice();
    await this.handleEffects(effects);
  }

  // ───────── 語音 ─────────

  private async onVoice(ws: WebSocket, playerId: string, msg: { op: string; id?: string }) {
    const id = typeof msg.id === 'string' ? msg.id.slice(0, 32) : undefined;
    const s = this.state;
    if (!s || !s.members[playerId]) return this.send(ws, { t: 'voice', id, ok: false, error: 'NOT_MEMBER' });
    if (msg.op === 'token') {
      const res = await this.voice.issueToken(s, playerId, s.members[playerId].name);
      return this.send(ws, { t: 'voice', id, ...res });
    }
    if (msg.op === 'joined') { await this.voice.joined(s, playerId); return this.send(ws, { t: 'voice', id, ok: true }); }
    if (msg.op === 'left') { await this.voice.left(s, playerId); return this.send(ws, { t: 'voice', id, ok: true }); }
    this.send(ws, { t: 'voice', id, ok: false, error: 'BAD_OP' });
  }

  /** 語音模式（或剛離開語音模式）時，讓 LiveKit 權限跟上遊戲狀態。 */
  private voiceTouched = false;
  private async syncVoice() {
    const s = this.state;
    if (!s || s.settings.mode === 'voice' || this.voiceTouched) {
      this.voiceTouched = !!s && s.settings.mode === 'voice';
      await this.voice.sync(s).catch((e) => console.error('voice sync failed', String(e)));
    }
  }

  async webSocketClose(ws: WebSocket) {
    await this.onSocketGone(ws);
  }

  async webSocketError(ws: WebSocket) {
    await this.onSocketGone(ws);
  }

  private async onSocketGone(ws: WebSocket) {
    await this.load();
    this.rate.delete(ws);
    const att = ws.deserializeAttachment() as Attachment | null;
    if (!att || !this.state) return;
    const others = this.ctx.getWebSockets(att.playerId).filter((x) => x !== ws && x.readyState === 1);
    if (others.length === 0 && this.state.members[att.playerId]?.online) {
      if (this.state.settings.mode === 'voice') await this.voice.left(this.state, att.playerId).catch(() => undefined);
      await this.apply('system', { type: 'presence', playerId: att.playerId, online: false });
    }
  }

  // ───────── 計時 ─────────

  async alarm() {
    await this.load();
    if (!this.state) return;
    await this.apply('system', { type: 'tick' });
  }

  // ───────── 核心：套用指令 → 儲存 → 推送 → 重設計時 ─────────

  private async apply(actor: string, command: Command, requestId?: string, expectedVersion?: number): Promise<Result> {
    const { result, effects, changed } = await this.applyDeferred(actor, command, requestId, expectedVersion);
    if (changed) await this.syncVoice();
    await this.handleEffects(effects);
    return result;
  }

  private async applyDeferred(actor: string, command: Command, requestId?: string, expectedVersion?: number): Promise<{ result: Result; effects: Effect[]; changed: boolean }> {
    if (!this.state) return { result: { ok: false, error: 'PHASE' }, effects: [], changed: false };
    const before = this.state;
    const out = reduce(before, { actor, command, requestId, expectedVersion }, { now: this.now(), rng: cryptoRng });
    if (out.state !== before) {
      this.state = out.state;
      this.trimRequests();
      await this.persist();
      this.broadcast();
    }
    return { result: out.result, effects: out.effects, changed: out.state !== before };
  }

  private async handleEffects(effects: Effect[]) {
    for (const e of effects) {
      if (e.type === 'quickSignal') {
        for (const ws of this.ctx.getWebSockets()) this.send(ws, { t: 'signal', seat: e.seat, signal: e.signal });
      } else if (e.type === 'closed') {
        for (const ws of this.ctx.getWebSockets()) {
          this.send(ws, { t: 'closed' });
          try { ws.close(4000, 'room closed'); } catch { /* 已關閉 */ }
        }
        await this.ctx.storage.deleteAlarm();
        await this.ctx.storage.deleteAll();
        this.state = null;
      }
      // voiceSpeakers / voiceEnd：改由 syncVoice() 依狀態推導，不依賴效果事件
    }
  }

  private async persist() {
    if (!this.state) return;
    await this.ctx.storage.put('state', this.state);
    const at = nextDeadline(this.state);
    if (at === null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(Math.max(at, this.now() + 50));
  }

  private trimRequests() {
    const s = this.state!;
    for (const [pid, reqs] of Object.entries(s.requests)) {
      const keys = Object.keys(reqs);
      if (keys.length > MAX_REQUESTS_KEPT) {
        for (const k of keys.slice(0, keys.length - MAX_REQUESTS_KEPT)) delete reqs[k];
      }
      if (!s.members[pid]) delete s.requests[pid];
    }
  }

  private broadcast() {
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as Attachment | null;
      if (!att) continue;
      // 主控重新產生連結後，舊的公共螢幕立即斷線
      if (att.screen && att.key !== this.state?.screenKey) {
        this.send(ws, { t: 'error', error: 'SCREEN_REVOKED' });
        try { ws.close(4001, 'screen revoked'); } catch { /* 已關閉 */ }
        continue;
      }
      this.sendTo(ws, att.playerId);
    }
  }

  private sendTo(ws: WebSocket, playerId: string) {
    if (!this.state) return;
    this.send(ws, { t: 'state', view: project(this.state, playerId, this.now()) });
  }

  private send(ws: WebSocket, msg: ServerMessage) {
    try { ws.send(JSON.stringify(msg)); } catch { /* 連線已斷，交給 close 事件處理 */ }
  }

  private allowRate(ws: WebSocket): boolean {
    const now = this.now();
    const r = this.rate.get(ws);
    if (!r || now - r.windowStart >= 1000) { this.rate.set(ws, { windowStart: now, count: 1 }); return true; }
    r.count += 1;
    return r.count <= MAX_MSGS_PER_SECOND;
  }
}
