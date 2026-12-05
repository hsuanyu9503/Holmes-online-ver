// 房間的 WebSocket 連線：自動重連、心跳、指令回覆（ack）對應、伺服器時鐘校正。

import type { Command, Result, View } from '../../../packages/game-core/src/index.ts';
import { getSession } from './api.ts';

export type ConnStatus = 'connecting' | 'open' | 'reconnecting' | 'room_closed' | 'not_found';

export interface RoomSnapshot {
  status: ConnStatus;
  view: View | null;
  /** 伺服器時間 − 本機時間（毫秒），用來顯示倒數 */
  clockOffset: number;
  signals: { seat: number; signal: string; at: number }[];
}

type Listener = () => void;

export class RoomConnection {
  private ws: WebSocket | null = null;
  private listeners = new Set<Listener>();
  private pendingAcks = new Map<string, (r: Result) => void>();
  private pendingVoice = new Map<string, (r: any) => void>();
  private retry = 0;
  private stopped = false;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private reqSeq = 0;
  private generation = 0;
  snapshot: RoomSnapshot = { status: 'connecting', view: null, clockOffset: 0, signals: [] };

  constructor(public code: string) {}

  subscribe = (fn: Listener) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getSnapshot = () => this.snapshot;

  private update(patch: Partial<RoomSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const fn of this.listeners) fn();
  }

  async start() {
    this.stopped = false;
    const gen = ++this.generation;
    const { token } = await getSession();
    if (this.stopped || gen !== this.generation) return;
    this.ws?.close();
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws/${this.code}?token=${encodeURIComponent(token)}`);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.update({ status: 'open' });
      this.heartbeat = setInterval(() => this.raw({ t: 'ping' }), 25_000);
    };
    ws.onmessage = (e) => this.onMessage(typeof e.data === 'string' ? e.data : '');
    ws.onclose = (e) => {
      if (ws !== this.ws) return; // 已被新的連線取代
      if (this.heartbeat) clearInterval(this.heartbeat);
      this.heartbeat = null;
      for (const resolve of this.pendingAcks.values()) resolve({ ok: false, error: 'STALE' });
      this.pendingAcks.clear();
      for (const resolve of this.pendingVoice.values()) resolve({ ok: false, error: 'OFFLINE' });
      this.pendingVoice.clear();
      if (this.stopped || this.snapshot.status === 'room_closed') return;
      if (e.code === 4000) return this.update({ status: 'room_closed' });
      this.update({ status: 'reconnecting' });
      const wait = Math.min(10_000, 500 * 2 ** this.retry++);
      setTimeout(() => { if (!this.stopped) void this.start().catch(() => this.update({ status: 'reconnecting' })); }, wait);
    };
  }

  stop() {
    this.stopped = true;
    this.generation++;
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.ws?.close();
    this.ws = null;
  }

  private onMessage(text: string) {
    let m: any;
    try { m = JSON.parse(text); } catch { return; }
    if (m.t === 'state') {
      this.update({ view: m.view as View, clockOffset: m.view.serverNow - Date.now() });
    } else if (m.t === 'ack') {
      const resolve = m.requestId ? this.pendingAcks.get(m.requestId) : undefined;
      if (resolve) { this.pendingAcks.delete(m.requestId); resolve(m.result); }
    } else if (m.t === 'voice') {
      const resolve = m.id ? this.pendingVoice.get(m.id) : undefined;
      if (resolve) { this.pendingVoice.delete(m.id); resolve(m); }
    } else if (m.t === 'signal') {
      this.update({ signals: [...this.snapshot.signals.slice(-9), { seat: m.seat, signal: m.signal, at: Date.now() }] });
    } else if (m.t === 'pong') {
      this.update({ clockOffset: m.serverNow - Date.now() });
    } else if (m.t === 'closed') {
      this.update({ status: 'room_closed' });
    }
  }

  private raw(msg: unknown): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  /** 送出指令；以伺服器回覆的結果完成。 */
  send(cmd: Command): Promise<Result> {
    const requestId = `r${Date.now().toString(36)}${(this.reqSeq++).toString(36)}`;
    return new Promise((resolve) => {
      const ok = this.raw({ t: 'cmd', cmd, requestId, expectedVersion: undefined });
      if (!ok) return resolve({ ok: false, error: 'STALE' });
      this.pendingAcks.set(requestId, resolve);
      setTimeout(() => {
        if (this.pendingAcks.delete(requestId)) resolve({ ok: false, error: 'STALE' });
      }, 8_000);
    });
  }

  /** 語音：取得加入 token、回報已加入／已離開。 */
  voice(op: 'token' | 'joined' | 'left'): Promise<{ ok: boolean; error?: string; [k: string]: any }> {
    const id = `v${Date.now().toString(36)}${(this.reqSeq++).toString(36)}`;
    return new Promise((resolve) => {
      if (!this.raw({ t: 'voice', op, id })) return resolve({ ok: false, error: 'OFFLINE' });
      this.pendingVoice.set(id, resolve);
      setTimeout(() => { if (this.pendingVoice.delete(id)) resolve({ ok: false, error: 'TIMEOUT' }); }, 10_000);
    });
  }

  /** 伺服器現在時間（毫秒） */
  serverNow(): number {
    return Date.now() + this.snapshot.clockOffset;
  }
}
