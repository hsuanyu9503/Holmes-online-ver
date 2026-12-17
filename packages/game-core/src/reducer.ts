// 606 情報局 game-core — 權威狀態機（依 P0a 規則凍結文件 v1.0）
// reduce() 是純函式：不讀時鐘、不產生亂數，一律由 ctx 注入。

import type {
  Command, Ctx, Effect, Envelope, ErrorCode, Member, ReduceOutput, Result, Rng, RoundState, Settings, State, VoteResult,
} from './types.ts';
import { buildCodeMap, codeForDice, codeToIndex, rollDice } from './codes.ts';
import { DECK_RULES, deckPool, drawDeck, validateDeck } from './decks.ts';
import { shuffle } from './rng.ts';

export const T = {
  IDENTITY_TIMEOUT: 30_000,
  DICE_REVEAL: 3_000,
  DOSSIER_TO_CLUE: 4_000,
  DISCONNECT_SKIP: 30_000,
  VOTE_RESULT: 6_000,
  REVEAL: 6_000,
  FORCE_START_AFTER: 30_000,
  HOST_TRANSFER: 60_000,
  ALL_OFFLINE_CLOSE: 10 * 60_000,
  IDLE_CLOSE: 24 * 60 * 60_000,
  CHAT_RATE: 1_000,
} as const;

export const LIMITS = { MAX_SEATS: 8, MIN_PLAYERS: 3, NAME: 24, CLUE: 30, CHAT: 100, CHAT_PER_ROUND: 300 } as const;

const DEFAULT_SETTINGS: Settings = {
  mode: 'text', hostMode: 'auto', discussionSeconds: 300, clueSeconds: null, voteSeconds: 90, guessSeconds: 60,
  deckSource: 'builtin',
};

const len = (s: string) => [...s].length;

export function clueMs(settings: Settings): number {
  const sec = settings.clueSeconds ?? (settings.mode === 'text' ? 60 : 45);
  return sec * 1000;
}

// ───────────────────────── 建立房間 ─────────────────────────

export interface CreateRoomInput {
  roomId: string;
  code: string;
  hostId: string;
  hostName: string;
  hostPlays: boolean;
  settings?: Partial<Settings>;
}

export function createRoom(input: CreateRoomInput, now: number): State {
  const settings = { ...DEFAULT_SETTINGS, ...(input.settings ?? {}) };
  const host: Member = {
    id: input.hostId, name: input.hostName.trim(), seat: input.hostPlays ? 1 : null,
    status: input.hostPlays ? 'playing' : 'host_only', ready: false, joinedAt: now, online: true,
    offlineSince: null, noMic: false, lastChatAt: null,
  };
  return {
    roomId: input.roomId, code: input.code, phase: 'lobby', version: 1, settings, hostId: input.hostId,
    members: { [host.id]: host }, threePlayersSince: null, round: null, roundCounter: 0, usedDecks: [],
    reclaims: {}, requests: {}, lastActivityAt: now, allOfflineSince: null, createdAt: now,
  };
}

// ───────────────────────── 入口 ─────────────────────────

class Fail extends Error {
  code: ErrorCode;
  constructor(code: ErrorCode) { super(code); this.code = code; }
}
const fail = (code: ErrorCode): never => { throw new Fail(code); };

interface Run { s: State; ctx: Ctx; actor: string; effects: Effect[]; changed: boolean }

export function reduce(state: State, env: Envelope, ctx: Ctx): ReduceOutput {
  const { actor, command, requestId, expectedVersion } = env;
  const isSystem = actor === 'system';

  if (!isSystem && requestId && state.requests[actor]?.[requestId]) {
    return { state, result: state.requests[actor][requestId], effects: [] };
  }
  if (expectedVersion !== undefined && expectedVersion !== state.version) {
    return { state, result: { ok: false, error: 'STALE' }, effects: [] };
  }
  if (state.phase === 'closed' && command.type !== 'tick' && command.type !== 'presence') {
    return { state, result: { ok: false, error: 'PHASE' }, effects: [] };
  }

  const run: Run = { s: structuredClone(state), ctx, actor, effects: [], changed: true };
  try {
    handle(run, command);
  } catch (e) {
    if (e instanceof Fail) return { state, result: { ok: false, error: e.code }, effects: [] };
    throw e;
  }
  if (!run.changed) return { state, result: { ok: true }, effects: run.effects };

  const s = run.s;
  if (!isSystem) {
    s.lastActivityAt = ctx.now;
    if (requestId) (s.requests[actor] ??= {})[requestId] = { ok: true };
  }
  s.version = state.version + 1;
  return { state: s, result: { ok: true }, effects: run.effects };
}

// ───────────────────────── 共用工具 ─────────────────────────

function member(r: Run, id = r.actor): Member {
  return r.s.members[id] ?? fail('NOT_MEMBER');
}
function requireHost(r: Run) {
  member(r);
  if (r.s.hostId !== r.actor) fail('NOT_HOST');
}
function requirePhase(r: Run, ...phases: State['phase'][]) {
  if (!phases.includes(r.s.phase)) fail('PHASE');
}
function round(r: Run): RoundState {
  return r.s.round ?? fail('PHASE');
}
function playingMembers(s: State): Member[] {
  return Object.values(s.members).filter((m) => m.status === 'playing' && m.seat !== null);
}
function memberBySeat(s: State, seat: number): Member | undefined {
  return Object.values(s.members).find((m) => m.seat === seat);
}
function freeSeat(s: State): number | null {
  const used = new Set(Object.values(s.members).map((m) => m.seat).filter((x) => x !== null));
  for (let i = 1; i <= LIMITS.MAX_SEATS; i++) if (!used.has(i)) return i;
  return null;
}
function updateThree(s: State, now: number) {
  const n = playingMembers(s).length;
  if (n >= LIMITS.MIN_PLAYERS) s.threePlayersSince ??= now;
  else s.threePlayersSince = null;
}
function updateAllOffline(s: State, now: number) {
  const anyOnline = Object.values(s.members).some((m) => m.online);
  if (anyOnline) s.allOfflineSince = null;
  else s.allOfflineSince ??= now;
}
function voice(r: Run, e: Effect) {
  if (r.s.settings.mode === 'voice') r.effects.push(e);
}

// ───────────────────────── 指令分派 ─────────────────────────

function handle(r: Run, c: Command) {
  const now = r.ctx.now;
  switch (c.type) {
    case 'join': return join(r, c.name);
    case 'leave': return leave(r);
    case 'setReady': {
      requirePhase(r, 'lobby');
      const m = member(r);
      if (m.status !== 'playing') fail('NOT_PLAYING');
      m.ready = c.ready;
      return;
    }
    case 'startRound': {
      requireHost(r); requirePhase(r, 'lobby');
      const ps = playingMembers(r.s);
      if (ps.length < LIMITS.MIN_PLAYERS || ps.length > LIMITS.MAX_SEATS) fail('PLAYER_COUNT');
      if (ps.some((m) => !m.ready)) fail('NOT_READY');
      return startRound(r);
    }
    case 'forceStart': {
      requireHost(r); requirePhase(r, 'lobby');
      const ps = playingMembers(r.s);
      if (ps.length < LIMITS.MIN_PLAYERS) fail('PLAYER_COUNT');
      if (r.s.threePlayersSince === null || now - r.s.threePlayersSince < T.FORCE_START_AFTER) fail('TOO_EARLY');
      if (ps.filter((m) => m.ready).length < LIMITS.MIN_PLAYERS) fail('PLAYER_COUNT');
      for (const m of ps) if (!m.ready) m.status = 'waiting';
      return startRound(r);
    }
    case 'updateSettings': return updateSettings(r, c.settings, c.hostPlays);
    case 'removePlayer': {
      requireHost(r); requirePhase(r, 'lobby');
      if (c.targetId === r.actor) fail('PHASE');
      if (!r.s.members[c.targetId]) fail('NOT_MEMBER');
      delete r.s.members[c.targetId];
      updateThree(r.s, now); updateAllOffline(r.s, now);
      return;
    }
    case 'transferHost': {
      requireHost(r);
      const t = r.s.members[c.targetId] ?? fail('NOT_MEMBER');
      if (!t.online || t.id === r.actor) fail('TARGET_OFFLINE');
      return setHost(r.s, t.id, now);
    }
    case 'confirmIdentity': {
      requirePhase(r, 'identity');
      const rd = round(r); const m = member(r);
      if (m.seat === null || !rd.seats.includes(m.seat)) fail('NOT_PLAYING');
      if (!rd.identityConfirmed.includes(m.seat!)) rd.identityConfirmed.push(m.seat!);
      if (allConfirmed(rd) && r.s.settings.hostMode === 'auto') doRoll(r, now);
      return;
    }
    case 'rollDice': {
      requireHost(r); requirePhase(r, 'identity');
      if (!allConfirmed(round(r))) fail('NOT_CONFIRMED');
      return doRoll(r, now);
    }
    case 'submitTextClue': {
      requirePhase(r, 'clue');
      if (r.s.settings.mode !== 'text') fail('WRONG_MODE');
      const seat = currentTurnSeat(r);
      const text = c.text.trim();
      if (len(text) < 1 || len(text) > LIMITS.CLUE) fail('LENGTH');
      recordClue(r, { seat, result: 'text', text, at: now });
      return;
    }
    case 'startSpeaking': {
      requirePhase(r, 'clue');
      if (r.s.settings.mode === 'text') fail('WRONG_MODE');
      const seat = currentTurnSeat(r);
      round(r).speaking = true;
      voice(r, { type: 'voiceSpeakers', seats: [seat] });
      return;
    }
    case 'completeSpoken': {
      requirePhase(r, 'clue');
      if (r.s.settings.mode === 'text') fail('WRONG_MODE');
      const seat = currentTurnSeat(r);
      recordClue(r, { seat, result: 'spoken', at: now });
      return;
    }
    case 'skipClue': {
      requireHost(r); requirePhase(r, 'clue');
      const rd = round(r);
      recordClue(r, { seat: rd.clueOrder[rd.clueIndex], result: 'skipped_host', at: now });
      return;
    }
    case 'setNoMic': {
      const m = member(r);
      m.noMic = c.noMic;
      const rd = r.s.round;
      if (c.noMic && r.s.phase === 'clue' && rd && r.s.settings.mode === 'voice' && rd.clueOrder[rd.clueIndex] === m.seat) {
        recordClue(r, { seat: m.seat!, result: 'no_mic', at: now });
      }
      return;
    }
    case 'sendChat': {
      requirePhase(r, 'discussion');
      if (r.s.settings.mode !== 'text') fail('WRONG_MODE');
      const rd = round(r); const m = member(r);
      if (m.seat === null || !rd.seats.includes(m.seat)) fail('NOT_PLAYING');
      if (rd.discussion.paused) fail('PAUSED');
      const text = c.text.trim();
      if (len(text) < 1 || len(text) > LIMITS.CHAT) fail('LENGTH');
      if (m.lastChatAt !== null && now - m.lastChatAt < T.CHAT_RATE) fail('RATE');
      if (rd.chat.length >= LIMITS.CHAT_PER_ROUND) fail('CHAT_FULL');
      rd.chat.push({ id: rd.chat.length + 1, seat: m.seat!, text, at: now });
      m.lastChatAt = now;
      return;
    }
    case 'sendQuickSignal': {
      if (r.s.settings.mode !== 'voice') fail('WRONG_MODE');
      const m = member(r);
      if (m.seat === null) fail('NOT_PLAYING');
      r.effects.push({ type: 'quickSignal', seat: m.seat!, signal: c.signal });
      r.changed = false; // 不改變狀態，只廣播
      return;
    }
    case 'controlDiscussion': {
      requireHost(r); requirePhase(r, 'discussion');
      const d = round(r).discussion;
      if (c.action === 'pause') {
        if (d.paused) return;
        d.remainingMs = d.endsAt !== null ? Math.max(0, d.endsAt - now) : null;
        d.endsAt = null; d.paused = true;
        voice(r, { type: 'voiceSpeakers', seats: 'none' });
      } else if (c.action === 'resume') {
        if (!d.paused) return;
        d.endsAt = d.remainingMs !== null ? now + d.remainingMs : null;
        d.remainingMs = null; d.paused = false;
        voice(r, { type: 'voiceSpeakers', seats: 'all' });
      } else {
        endDiscussion(r, now);
      }
      return;
    }
    case 'startVote': {
      requireHost(r); requirePhase(r, 'vote_pending');
      return startVote1(r, now);
    }
    case 'castVote': return castVote(r, c.targetSeat, now);
    case 'finishVote': {
      requireHost(r); requirePhase(r, 'vote_1', 'vote_2');
      return finalizeVote(r, now);
    }
    case 'submitGuess': {
      requirePhase(r, 'guess');
      requireUndercover(r);
      const rd = round(r);
      if (rd.guess) fail('ALREADY_GUESSED');
      if (!Number.isInteger(c.cellIndex) || c.cellIndex < 0 || c.cellIndex > 15) fail('INVALID_CELL');
      rd.guess = { cellIndex: c.cellIndex, how: 'submitted' };
      return enterAnswer(r, now);
    }
    case 'skipGuess': {
      requirePhase(r, 'guess');
      requireUndercover(r);
      const rd = round(r);
      if (rd.guess) fail('ALREADY_GUESSED');
      rd.guess = { cellIndex: null, how: 'skipped' };
      return enterAnswer(r, now);
    }
    case 'nextRound': {
      requireHost(r); requirePhase(r, 'answer');
      return enterLobby(r.s, now);
    }
    case 'closeRoom': {
      requireHost(r);
      return close(r);
    }
    case 'requestSeatReclaim': {
      if (r.s.members[r.actor]) fail('PHASE');
      const target = Object.values(r.s.members).find((m) => m.name === c.name.trim() && m.seat !== null);
      if (!target) fail('NO_SUCH_SEAT');
      r.s.reclaims[target!.seat!] = r.actor;
      return;
    }
    case 'approveSeatReclaim': return approveReclaim(r, c.seat, now);
    case 'rotateScreenKey': {
      requireHost(r);
      if (r.s.settings.mode !== 'onsite') fail('WRONG_MODE');
      const A = 'abcdefghijkmnpqrstuvwxyz23456789';
      r.s.screenKey = Array.from({ length: 24 }, () => A[r.ctx.rng.int(A.length)]).join('');
      return;
    }
    case 'setCustomDecks': {
      if (r.actor !== 'system') fail('NOT_HOST');
      requirePhase(r, 'lobby');
      if (!Array.isArray(c.decks) || c.decks.length > DECK_RULES.PER_ACCOUNT) fail('INVALID_DECK');
      const decks = c.decks.map((d, i) => {
        const v = validateDeck(d);
        if (!v.ok || typeof d.id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(d.id)) fail('INVALID_DECK');
        return { id: d.id, title: (v as any).title as string, words: (v as any).words as string[] };
      });
      r.s.customDecks = decks;
      r.s.customDecksOwner = decks.length ? String(c.owner ?? '').slice(0, 40) : null;
      // 換了題組：清掉本循環的自訂抽題紀錄；沒有自訂題組時退回只用內建
      r.s.usedDecks = r.s.usedDecks.filter((id) => !id.startsWith('c:'));
      if (!decks.length) r.s.settings = { ...r.s.settings, deckSource: 'builtin' };
      return;
    }
    case 'presence': {
      if (r.actor !== 'system') fail('NOT_MEMBER');
      const m = r.s.members[c.playerId];
      if (!m || m.online === c.online) { r.changed = false; return; }
      m.online = c.online;
      m.offlineSince = c.online ? null : now;
      updateAllOffline(r.s, now);
      return;
    }
    case 'tick': {
      if (r.actor !== 'system') fail('NOT_MEMBER');
      r.changed = processTimers(r);
      return;
    }
  }
}

// ───────────────────────── 等待區 ─────────────────────────

function join(r: Run, rawName: string) {
  const s = r.s; const now = r.ctx.now;
  if (s.members[r.actor]) { r.changed = false; return; }
  const name = rawName.trim();
  if (len(name) < 1 || len(name) > LIMITS.NAME) fail('LENGTH');
  if (Object.values(s.members).some((m) => m.name === name)) fail('NAME_TAKEN');
  const seat = freeSeat(s);
  if (seat === null) fail('ROOM_FULL');
  s.members[r.actor] = {
    id: r.actor, name, seat, status: s.phase === 'lobby' ? 'playing' : 'waiting', ready: false, joinedAt: now,
    online: true, offlineSince: null, noMic: false, lastChatAt: null,
  };
  updateThree(s, now); updateAllOffline(s, now);
}

function leave(r: Run) {
  const s = r.s; const now = r.ctx.now; const m = member(r);
  if (s.phase !== 'lobby') {
    // 對局中離開＝離線，座位保留到下一輪
    m.online = false; m.offlineSince ??= now;
    updateAllOffline(s, now);
    return;
  }
  delete s.members[m.id];
  if (s.hostId === m.id) {
    const next = earliestOnline(s, m.id);
    if (!next) return close(r);
    s.hostId = next.id;
  }
  updateThree(s, now); updateAllOffline(s, now);
}

function updateSettings(r: Run, patch: Partial<Settings>, hostPlays: boolean | undefined) {
  requireHost(r); requirePhase(r, 'lobby');
  const ok = {
    mode: ['text', 'voice', 'onsite'], hostMode: ['auto', 'manual'], discussionSeconds: [180, 300, 480, 600, null],
    clueSeconds: [30, 45, 60, 90, null], voteSeconds: [60, 90, 120], guessSeconds: [30, 60, 90],
    deckSource: ['builtin', 'mixed', 'custom'],
  } as Record<string, unknown[]>;
  for (const [k, v] of Object.entries(patch)) if (!ok[k] || !ok[k].includes(v)) fail('INVALID_SETTING');
  if (patch.deckSource && patch.deckSource !== 'builtin' && !(r.s.customDecks?.length)) fail('NO_CUSTOM_DECKS');
  const prevMode = r.s.settings.mode;
  r.s.settings = { ...r.s.settings, ...patch };
  if (prevMode === 'voice' && r.s.settings.mode !== 'voice') r.effects.push({ type: 'voiceEnd' });
  if (hostPlays !== undefined) {
    const h = member(r);
    if (hostPlays && h.seat === null) {
      const seat = freeSeat(r.s);
      if (seat === null) fail('ROOM_FULL');
      h.seat = seat; h.status = 'playing'; h.ready = false;
    } else if (!hostPlays && h.seat !== null) {
      h.seat = null; h.status = 'host_only'; h.ready = false;
    }
  }
  updateThree(r.s, r.ctx.now);
}

function earliestOnline(s: State, exclude: string): Member | undefined {
  return Object.values(s.members)
    .filter((m) => m.online && m.id !== exclude)
    .sort((a, b) => a.joinedAt - b.joinedAt)[0];
}

function setHost(s: State, newHostId: string, now: number) {
  const old = s.members[s.hostId];
  s.hostId = newHostId;
  if (old && old.status === 'host_only') {
    // 原主控成為一般玩家：有空位就入座
    const seat = freeSeat(s);
    old.seat = seat;
    old.status = seat !== null && s.phase === 'lobby' ? 'playing' : 'waiting';
    old.ready = false;
  }
  updateThree(s, now);
}

function approveReclaim(r: Run, seat: number, now: number) {
  const s = r.s;
  const actor = member(r);
  const host = s.members[s.hostId];
  const hostAway = !host || !host.online;
  if (s.hostId !== actor.id && !(hostAway && actor.online)) fail('NOT_HOST');
  const newId = s.reclaims[seat];
  if (!newId) fail('NO_REQUEST');
  const old = memberBySeat(s, seat) ?? fail('NO_SUCH_SEAT');
  delete s.members[old.id];
  s.members[newId] = { ...old, id: newId, online: true, offlineSince: null };
  if (s.hostId === old.id) s.hostId = newId;
  const rd = s.round;
  if (rd) {
    for (const b of [rd.ballots1, rd.ballots2]) if (old.id in b) { b[newId] = b[old.id]; delete b[old.id]; }
  }
  delete s.reclaims[seat];
  updateAllOffline(s, now);
}

// ───────────────────────── 回合流程 ─────────────────────────

function startRound(r: Run) {
  const s = r.s; const now = r.ctx.now; const rng = r.ctx.rng;
  const seats = playingMembers(s).map((m) => m.seat!).sort((a, b) => a - b);
  const undercoverSeat = seats[rng.int(seats.length)];
  const codeMap = buildCodeMap(rng);
  const drawn = drawDeck(s.usedDecks, rng, deckPool(s.settings.deckSource ?? 'builtin', s.customDecks));
  s.usedDecks = drawn.used;
  const cells = shuffle(drawn.deck.words, rng);
  s.roundCounter += 1;
  s.round = {
    number: s.roundCounter, seats, undercoverSeat, codeMap, deckId: drawn.deck.id, deckTitle: drawn.deck.title, cells,
    identityConfirmed: [], identityDeadline: now + T.IDENTITY_TIMEOUT, dice: null, secretCode: null, diceRolledAt: null,
    clueOrder: [], clueIndex: 0, clues: [], turnStartedAt: null, speaking: false,
    discussion: { endsAt: null, paused: false, remainingMs: null }, chat: [], ballots1: {}, ballots2: {},
    candidates: null, tally1: null, voteDeadline: null, voteResult: null, phaseEnteredAt: now, guess: null,
    guessDeadline: null, ending: null,
  };
  for (const m of Object.values(s.members)) m.lastChatAt = null;
  s.phase = 'identity';
  updateThree(s, now);
}

function allConfirmed(rd: RoundState) {
  return rd.seats.every((x) => rd.identityConfirmed.includes(x));
}

function doRoll(r: Run, now: number) {
  const rd = round(r);
  rd.dice = rollDice(r.ctx.rng);
  rd.secretCode = codeForDice(rd.codeMap, rd.dice.d1, rd.dice.d2);
  rd.diceRolledAt = now;
  rd.diceShown = false;
  rd.phaseEnteredAt = now;
  r.s.phase = 'dossier';
}

function enterClue(r: Run, now: number) {
  const rd = round(r);
  rd.clueOrder = clueOrderFor(rd.seats, r.s.lastFirstSpeaker ?? null, r.ctx.rng);
  r.s.lastFirstSpeaker = rd.clueOrder[0];
  rd.clueIndex = 0;
  rd.phaseEnteredAt = now;
  r.s.phase = 'clue';
  startTurn(r, now);
}

/**
 * 每輪整個打亂發言順序；上一輪第一個發言的人，這一輪不會再第一個講（只有一人時例外）。
 * 首位不同就保證整體順序和上一輪不同。
 */
export function clueOrderFor(seats: readonly number[], lastFirst: number | null, rng: Rng): number[] {
  const candidates = seats.length > 1 ? seats.filter((x) => x !== lastFirst) : [...seats];
  const first = candidates[rng.int(candidates.length)];
  return [first, ...shuffle(seats.filter((x) => x !== first), rng)];
}

function currentTurnSeat(r: Run): number {
  const rd = round(r);
  const seat = rd.clueOrder[rd.clueIndex];
  if (member(r).seat !== seat) fail('NOT_YOUR_TURN');
  return seat;
}

function startTurn(r: Run, now: number) {
  const rd = round(r);
  while (rd.clueIndex < rd.clueOrder.length) {
    const seat = rd.clueOrder[rd.clueIndex];
    const m = memberBySeat(r.s, seat);
    rd.turnStartedAt = now; rd.speaking = false;
    if (r.s.settings.mode === 'voice' && m?.noMic) {
      rd.clues.push({ seat, result: 'no_mic', at: now });
      rd.clueIndex += 1;
      continue;
    }
    voice(r, { type: 'voiceSpeakers', seats: 'none' });
    return;
  }
  enterDiscussion(r, now);
}

function recordClue(r: Run, entry: RoundState['clues'][number]) {
  const rd = round(r);
  rd.clues.push(entry);
  rd.clueIndex += 1;
  startTurn(r, entry.at);
}

function enterDiscussion(r: Run, now: number) {
  const rd = round(r);
  const sec = r.s.settings.discussionSeconds;
  rd.discussion = { endsAt: sec ? now + sec * 1000 : null, paused: false, remainingMs: null };
  rd.turnStartedAt = null;
  rd.phaseEnteredAt = now;
  r.s.phase = 'discussion';
  voice(r, { type: 'voiceSpeakers', seats: 'all' });
}

function endDiscussion(r: Run, now: number) {
  voice(r, { type: 'voiceEnd' });
  if (r.s.settings.hostMode === 'manual') {
    round(r).phaseEnteredAt = now;
    r.s.phase = 'vote_pending';
  } else {
    startVote1(r, now);
  }
}

function startVote1(r: Run, now: number) {
  const rd = round(r);
  rd.ballots1 = {}; rd.ballots2 = {}; rd.candidates = null; rd.tally1 = null;
  rd.voteDeadline = r.s.settings.hostMode === 'auto' ? now + r.s.settings.voteSeconds * 1000 : null;
  rd.phaseEnteredAt = now;
  r.s.phase = 'vote_1';
}

function castVote(r: Run, target: number, now: number) {
  requirePhase(r, 'vote_1', 'vote_2');
  const rd = round(r); const m = member(r);
  if (m.seat === null || !rd.seats.includes(m.seat)) fail('NOT_PLAYING');
  const ballots = r.s.phase === 'vote_1' ? rd.ballots1 : rd.ballots2;
  if (m.id in ballots) fail('ALREADY_VOTED');
  if (target === m.seat) fail('SELF_VOTE');
  if (!rd.seats.includes(target)) fail('INVALID_TARGET');
  if (r.s.phase === 'vote_2' && !rd.candidates!.includes(target)) fail('NOT_CANDIDATE');
  ballots[m.id] = target;
  if (Object.keys(ballots).length >= rd.seats.length) finalizeVote(r, now);
}

function tally(ballots: Record<string, number>): Record<number, number> {
  const t: Record<number, number> = {};
  for (const seat of Object.values(ballots)) t[seat] = (t[seat] ?? 0) + 1;
  return t;
}

function topSeats(t: Record<number, number>): number[] {
  const max = Math.max(0, ...Object.values(t));
  if (max === 0) return [];
  return Object.entries(t).filter(([, n]) => n === max).map(([s]) => Number(s)).sort((a, b) => a - b);
}

function finalizeVote(r: Run, now: number) {
  const rd = round(r);
  if (r.s.phase === 'vote_1') {
    const t1 = tally(rd.ballots1);
    rd.tally1 = t1;
    const top = topSeats(t1);
    if (top.length === 0) return enterVoteResult(r, { type: 'no_votes', identifiedSeat: null, tally1: t1, tally2: null }, now);
    if (top.length === 1) return enterVoteResult(r, { type: 'identified', identifiedSeat: top[0], tally1: t1, tally2: null }, now);
    rd.candidates = top;
    rd.ballots2 = {};
    rd.voteDeadline = r.s.settings.hostMode === 'auto' ? now + r.s.settings.voteSeconds * 1000 : null;
    rd.phaseEnteredAt = now;
    r.s.phase = 'vote_2';
    return;
  }
  const t2 = tally(rd.ballots2);
  const top = topSeats(t2);
  const result: VoteResult = top.length === 0
    ? { type: 'no_votes', identifiedSeat: null, tally1: rd.tally1!, tally2: t2 }
    : top.length === 1
      ? { type: 'identified', identifiedSeat: top[0], tally1: rd.tally1!, tally2: t2 }
      : { type: 'tie', identifiedSeat: null, tally1: rd.tally1!, tally2: t2 };
  enterVoteResult(r, result, now);
}

function enterVoteResult(r: Run, result: VoteResult, now: number) {
  const rd = round(r);
  rd.voteResult = result;
  rd.voteDeadline = null;
  rd.phaseEnteredAt = now;
  r.s.phase = 'vote_result';
}

function requireUndercover(r: Run) {
  const m = member(r);
  if (m.seat === null || m.seat !== round(r).undercoverSeat) fail('NOT_UNDERCOVER');
}

function enterAnswer(r: Run, now: number) {
  const rd = round(r);
  const identified = rd.voteResult?.type === 'identified' && rd.voteResult.identifiedSeat === rd.undercoverSeat;
  const correct = rd.guess?.cellIndex !== null && rd.guess?.cellIndex !== undefined
    && codeToIndex(rd.secretCode!) === rd.guess.cellIndex;
  rd.ending = identified ? (correct ? 'undercover_reverse' : 'agents') : 'undercover';
  rd.guessDeadline = null;
  rd.phaseEnteredAt = now;
  r.s.phase = 'answer';
}

function enterLobby(s: State, now: number) {
  s.round = null;
  s.phase = 'lobby';
  for (const m of Object.values(s.members)) {
    if (m.status === 'waiting' && m.seat !== null) m.status = 'playing';
    m.ready = false;
  }
  s.threePlayersSince = null;
  updateThree(s, now);
}

function close(r: Run) {
  r.s.phase = 'closed';
  r.s.round = null;
  voice(r, { type: 'voiceEnd' });
  r.effects.push({ type: 'closed' });
}

// ───────────────────────── 計時推進（tick） ─────────────────────────

/** 下一個需要伺服器喚醒處理的時間點（供 Durable Object alarm 使用）。 */
export function nextDeadline(s: State): number | null {
  const c = candidateTimers(s).map((t) => t.at);
  return c.length ? Math.min(...c) : null;
}

interface Timer { at: number; fire: (r: Run, at: number) => void }

function candidateTimers(s: State): Timer[] {
  const out: Timer[] = [];
  if (s.phase === 'closed') return out;
  if (s.allOfflineSince !== null) out.push({ at: s.allOfflineSince + T.ALL_OFFLINE_CLOSE, fire: (r) => close(r) });
  out.push({ at: s.lastActivityAt + T.IDLE_CLOSE, fire: (r) => close(r) });
  const host = s.members[s.hostId];
  if (host && !host.online && host.offlineSince !== null && earliestOnline(s, host.id)) {
    out.push({
      at: host.offlineSince + T.HOST_TRANSFER,
      fire: (r, at) => { const n = earliestOnline(r.s, r.s.hostId); if (n) setHost(r.s, n.id, at); },
    });
  }
  const rd = s.round;
  if (!rd) return out;
  switch (s.phase) {
    case 'identity':
      if (rd.identityDeadline !== null) {
        out.push({
          at: rd.identityDeadline,
          fire: (r, at) => {
            const x = round(r);
            x.identityConfirmed = [...x.seats];
            x.identityDeadline = null;
            if (r.s.settings.hostMode === 'auto') doRoll(r, at);
          },
        });
      }
      break;
    case 'dossier':
      if (!rd.diceShown) out.push({ at: rd.diceRolledAt! + T.DICE_REVEAL, fire: (r) => { round(r).diceShown = true; } });
      out.push({ at: rd.diceRolledAt! + T.DOSSIER_TO_CLUE, fire: (r, at) => enterClue(r, at) });
      break;
    case 'clue': {
      const seat = rd.clueOrder[rd.clueIndex];
      const m = memberBySeat(s, seat);
      out.push({ at: rd.turnStartedAt! + clueMs(s.settings), fire: (r, at) => recordClue(r, { seat, result: 'timeout', at }) });
      if (m && !m.online && m.offlineSince !== null) {
        out.push({ at: Math.max(m.offlineSince + T.DISCONNECT_SKIP, rd.turnStartedAt!), fire: (r, at) => recordClue(r, { seat, result: 'disconnected', at }) });
      }
      break;
    }
    case 'discussion':
      if (!rd.discussion.paused && rd.discussion.endsAt !== null) {
        out.push({ at: rd.discussion.endsAt, fire: (r, at) => endDiscussion(r, at) });
      }
      break;
    case 'vote_1':
    case 'vote_2':
      if (rd.voteDeadline !== null) out.push({ at: rd.voteDeadline, fire: (r, at) => finalizeVote(r, at) });
      break;
    case 'vote_result':
      out.push({
        at: rd.phaseEnteredAt + T.VOTE_RESULT,
        fire: (r, at) => { const x = round(r); x.phaseEnteredAt = at; r.s.phase = 'reveal'; },
      });
      break;
    case 'reveal':
      out.push({
        at: rd.phaseEnteredAt + T.REVEAL,
        fire: (r, at) => {
          const x = round(r);
          x.phaseEnteredAt = at;
          x.guessDeadline = at + r.s.settings.guessSeconds * 1000;
          r.s.phase = 'guess';
        },
      });
      break;
    case 'guess':
      if (rd.guessDeadline !== null) {
        out.push({
          at: rd.guessDeadline,
          fire: (r, at) => { round(r).guess = { cellIndex: null, how: 'timeout' }; enterAnswer(r, at); },
        });
      }
      break;
  }
  return out.filter((t) => Number.isFinite(t.at));
}

/** 依時間順序處理所有已到期的計時，每個轉換以其到期時間為準。回傳是否有改變。 */
function processTimers(r: Run): boolean {
  let changed = false;
  for (let guard = 0; guard < 64; guard++) {
    const due = candidateTimers(r.s).filter((t) => t.at <= r.ctx.now).sort((a, b) => a.at - b.at)[0];
    if (!due) break;
    due.fire(r, due.at);
    changed = true;
    if (r.s.phase === 'closed') break;
  }
  return changed;
}
