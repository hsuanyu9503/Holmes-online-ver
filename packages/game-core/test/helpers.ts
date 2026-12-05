import {
  createRoom, reduce, project, seededRng, type Command, type Rng, type Settings, type State, type Result, type Effect,
} from '../src/index.ts';

export const T0 = 1_000_000;

/** 測試用的房間驅動器：持有狀態、時鐘與亂數。 */
export class Game {
  s: State;
  now = T0;
  rng: Rng;
  lastEffects: Effect[] = [];

  constructor(opts: { hostPlays?: boolean; settings?: Partial<Settings>; seed?: number } = {}) {
    this.rng = seededRng(opts.seed ?? 42);
    this.s = createRoom(
      { roomId: 'room-1', code: 'K7Q3MX', hostId: 'h', hostName: '主控', hostPlays: opts.hostPlays ?? true, settings: opts.settings },
      this.now,
    );
  }

  /** 以 actor 身分送出指令；成功時更新狀態。 */
  send(actor: string, command: Command, extra: { requestId?: string; expectedVersion?: number; rng?: Rng } = {}): Result {
    const out = reduce(this.s, { actor, command, requestId: extra.requestId, expectedVersion: extra.expectedVersion },
      { now: this.now, rng: extra.rng ?? this.rng });
    this.s = out.state;
    this.lastEffects = out.effects;
    return out.result;
  }

  ok(actor: string, command: Command, extra: { rng?: Rng } = {}) {
    const r = this.send(actor, command, extra);
    if (!r.ok) throw new Error(`${actor} ${command.type} failed: ${r.error}`);
  }

  advance(ms: number, rng?: Rng) {
    this.now += ms;
    this.ok('system', { type: 'tick' }, { rng });
  }

  setTime(t: number, rng?: Rng) {
    this.now = t;
    this.ok('system', { type: 'tick' }, { rng });
  }

  view(id: string) {
    return project(this.s, id, this.now);
  }

  /** 加入 n 位玩家：p2, p3, ... */
  addPlayers(n: number, startIndex = 2) {
    for (let i = 0; i < n; i++) this.ok(`p${startIndex + i}`, { type: 'join', name: `玩家${startIndex + i}` });
  }

  playing() {
    return Object.values(this.s.members).filter((m) => m.status === 'playing' && m.seat !== null);
  }

  idOfSeat(seat: number): string {
    const m = Object.values(this.s.members).find((x) => x.seat === seat);
    if (!m) throw new Error(`no member at seat ${seat}`);
    return m.id;
  }

  readyAll() {
    for (const m of this.playing()) this.ok(m.id, { type: 'setReady', ready: true });
  }

  start() {
    this.readyAll();
    this.ok('h', { type: 'startRound' });
  }

  confirmAll() {
    for (const seat of this.s.round!.seats) this.ok(this.idOfSeat(seat), { type: 'confirmIdentity' });
  }

  /** 從 lobby 一路到 clue（自動主持）。startRng 決定起始座位。 */
  toClue(startRng?: Rng) {
    this.start();
    this.confirmAll();
    if (this.s.settings.hostMode === 'manual') this.ok('h', { type: 'rollDice' });
    this.advance(4_000, startRng);
  }

  currentSeat(): number {
    const r = this.s.round!;
    return r.clueOrder[r.clueIndex];
  }

  /** 依序讓每個人完成線索，直到進入討論。 */
  finishClues() {
    while (this.s.phase === 'clue') {
      const id = this.idOfSeat(this.currentSeat());
      if (this.s.settings.mode === 'text') this.ok(id, { type: 'submitTextClue', text: '線索' });
      else this.ok(id, { type: 'completeSpoken' });
    }
  }

  toDiscussion(startRng?: Rng) {
    this.toClue(startRng);
    this.finishClues();
  }

  toVote() {
    this.toDiscussion();
    this.ok('h', { type: 'controlDiscussion', action: 'end' });
    if (this.s.phase === 'vote_pending') this.ok('h', { type: 'startVote' });
  }

  /** 依 seat→target 對照投票。 */
  votes(map: Record<number, number>) {
    for (const [voter, target] of Object.entries(map)) {
      this.ok(this.idOfSeat(Number(voter)), { type: 'castVote', targetSeat: target });
    }
  }

  /** 全員指認 target（target 本人投給另一位），然後走到 guess。 */
  voteAllFor(target: number) {
    const seats = this.s.round!.seats;
    const other = seats.find((x) => x !== target)!;
    const map: Record<number, number> = {};
    for (const seat of seats) map[seat] = seat === target ? other : target;
    this.votes(map);
  }

  toGuessFromResult() {
    this.advance(6_000);
    this.advance(6_000);
  }

  undercoverSeat() { return this.s.round!.undercoverSeat; }
  undercoverId() { return this.idOfSeat(this.undercoverSeat()); }
  agentId() { return this.idOfSeat(this.s.round!.seats.find((x) => x !== this.undercoverSeat())!); }
}
