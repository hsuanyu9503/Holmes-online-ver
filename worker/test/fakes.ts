// 在 Node 中模擬 Durable Object 執行環境（儲存、Hibernation WebSocket、alarm），用來測試 GameRoom。

export class FakeSocket {
  readyState = 1;
  inbox: any[] = [];
  peer!: FakeSocket;
  private attachment: unknown = null;
  closedWith: number | null = null;

  send(data: string) {
    if (this.readyState !== 1) throw new Error('socket closed');
    this.peer.inbox.push(JSON.parse(data));
  }
  close(code = 1000) {
    this.readyState = 3; this.closedWith = code;
    if (this.peer.readyState === 1) { this.peer.readyState = 3; this.peer.closedWith = code; }
  }
  serializeAttachment(v: unknown) { this.attachment = structuredClone(v); }
  deserializeAttachment() { return this.attachment; }

  /** 最近一則某類型訊息 */
  last(t: string) { for (let i = this.inbox.length - 1; i >= 0; i--) if (this.inbox[i].t === t) return this.inbox[i]; return undefined; }
  view() { return this.last('state')?.view; }
}

export function installWebSocketPair() {
  (globalThis as any).WebSocketPair = class {
    0: FakeSocket; 1: FakeSocket;
    constructor() {
      const client = new FakeSocket(); const server = new FakeSocket();
      client.peer = server; server.peer = client;
      this[0] = client; this[1] = server;
    }
  };
}

export class FakeStorage {
  data = new Map<string, unknown>();
  alarm: number | null = null;
  async get<T>(k: string) { return structuredClone(this.data.get(k)) as T | undefined; }
  async put<T>(k: string, v: T) { this.data.set(k, structuredClone(v)); }
  async delete(k: string) { return this.data.delete(k); }
  async deleteAll() { this.data.clear(); }
  async getAlarm() { return this.alarm; }
  async setAlarm(t: number) { this.alarm = t; }
  async deleteAlarm() { this.alarm = null; }
}

export class FakeState {
  storage = new FakeStorage();
  sockets: { ws: FakeSocket; tags: string[] }[] = [];
  acceptWebSocket(ws: any, tags: string[] = []) { this.sockets.push({ ws, tags }); }
  getWebSockets(tag?: string): any[] {
    return this.sockets.filter((s) => s.ws.readyState === 1 && (!tag || s.tags.includes(tag))).map((s) => s.ws);
  }
  async blockConcurrencyWhile<T>(fn: () => Promise<T>) { return fn(); }
}
