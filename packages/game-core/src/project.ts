// 606 情報局 game-core — 可見範圍投影（依 P0a 第 6 節可見範圍矩陣）
// 伺服器推送給每個連線的資料，一律經過 project()。秘密只在這裡決定給或不給。

import type { ClueEntry, ChatMessage, Ending, GuessState, MemberStatus, Phase, Role, Settings, State, VoteOutcomeType } from './types.ts';
import { codeToIndex } from './codes.ts';
import { T, clueMs } from './reducer.ts';

export interface MemberView {
  id: string;
  name: string;
  seat: number | null;
  status: MemberStatus;
  ready: boolean;
  online: boolean;
  noMic: boolean;
  isHost: boolean;
}

export interface YouView {
  id: string;
  seat: number | null;
  status: MemberStatus | 'outsider';
  isHost: boolean;
  /** 只有本輪 playing 的人有角色 */
  role?: Role;
  /** 只有情報員 */
  codeMap?: string[];
  /** 只有情報員，且骰子動畫結束（擲骰 3 秒）後 */
  secretCode?: string;
  /** 自己是否已確認身分／已投票 */
  identityConfirmed?: boolean;
  voted?: boolean;
  /** 臥底自己提交的猜題（answer 之前只有臥底看得到） */
  myGuess?: GuessState;
}

export interface RoundView {
  number: number;
  seats: number[];
  identity?: { confirmedSeats: number[]; deadline: number | null };
  dice?: { d1: number; d2: number };
  diceRevealAt?: number;
  deckTitle?: string;
  cells?: string[];
  clue?: { order: number[]; currentSeat: number | null; turnDeadline: number | null; speaking: boolean };
  clues?: ClueEntry[];
  discussion?: { endsAt: number | null; paused: boolean; remainingMs: number | null };
  chat?: ChatMessage[];
  vote?: { cast: number; expected: number; candidates: number[] | null; deadline: number | null };
  tally1?: Record<number, number>;
  tally2?: Record<number, number> | null;
  result?: { type: VoteOutcomeType; identifiedSeat: number | null };
  phaseDeadline?: number;
  undercoverSeat?: number;
  guessDeadline?: number | null;
  guess?: GuessState;
  ending?: Ending;
  secretCode?: string;
  answerIndex?: number;
}

export interface View {
  roomId: string;
  code: string;
  phase: Phase;
  version: number;
  serverNow: number;
  settings: Settings;
  hostId: string;
  threePlayersSince: number | null;
  members: MemberView[];
  you: YouView;
  pendingReclaims?: number[];
  /** 只給主控：公共螢幕金鑰（現場模式）與已帶入的自訂題組摘要 */
  screenKey?: string;
  customDecks?: { count: number; owner: string | null; titles: string[] };
  round?: RoundView;
}

const AFTER_REVEAL: Phase[] = ['reveal', 'guess', 'answer'];
const AT_OR_AFTER_CLUE: Phase[] = ['clue', 'discussion', 'vote_pending', 'vote_1', 'vote_2', 'vote_result', 'reveal', 'guess', 'answer'];
const RESULT_PHASES: Phase[] = ['vote_result', 'reveal', 'guess', 'answer'];

export function project(s: State, viewerId: string, now: number): View {
  const me = s.members[viewerId];
  const rd = s.round;
  const isHost = s.hostId === viewerId;

  const you: YouView = {
    id: viewerId,
    seat: me?.seat ?? null,
    status: me?.status ?? 'outsider',
    isHost,
  };

  const view: View = {
    roomId: s.roomId,
    code: s.code,
    phase: s.phase,
    version: s.version,
    serverNow: now,
    settings: s.settings,
    hostId: s.hostId,
    threePlayersSince: s.threePlayersSince,
    members: Object.values(s.members)
      .sort((a, b) => (a.seat ?? 99) - (b.seat ?? 99) || a.joinedAt - b.joinedAt)
      .map((m) => ({
        id: m.id, name: m.name, seat: m.seat, status: m.status, ready: m.ready, online: m.online, noMic: m.noMic,
        isHost: m.id === s.hostId,
      })),
    you,
  };
  // 回座申請：給主控；主控離線時給所有在線成員（任一人可核准，與 approveSeatReclaim 規則一致）
  const host = s.members[s.hostId];
  const canApprove = isHost || (!!me && me.online && (!host || !host.online));
  if (canApprove && Object.keys(s.reclaims).length) view.pendingReclaims = Object.keys(s.reclaims).map(Number);
  if (isHost && s.settings.mode === 'onsite' && s.screenKey) view.screenKey = s.screenKey;
  if (isHost && s.customDecks?.length) view.customDecks = { count: s.customDecks.length, owner: s.customDecksOwner ?? null, titles: s.customDecks.map((d) => d.title) };

  if (!rd || s.phase === 'lobby' || s.phase === 'closed') return view;

  const inRound = me?.seat != null && rd.seats.includes(me.seat);
  const diceRevealed = rd.diceRolledAt !== null && (rd.diceShown === true || now >= rd.diceRolledAt + T.DICE_REVEAL);

  // ── 私人資料 ──
  if (inRound) {
    const role: Role = me!.seat === rd.undercoverSeat ? 'undercover' : 'agent';
    you.role = role;
    if (role === 'agent') {
      you.codeMap = [...rd.codeMap];
      if (diceRevealed && rd.secretCode) you.secretCode = rd.secretCode;
    }
    you.identityConfirmed = rd.identityConfirmed.includes(me!.seat!);
    if (s.phase === 'vote_1') you.voted = me!.id in rd.ballots1;
    if (s.phase === 'vote_2') you.voted = me!.id in rd.ballots2;
    if (role === 'undercover' && rd.guess && s.phase !== 'answer') you.myGuess = rd.guess;
  }

  // ── 公開資料 ──
  const rv: RoundView = { number: rd.number, seats: [...rd.seats] };
  if (s.phase === 'identity') rv.identity = { confirmedSeats: [...rd.identityConfirmed], deadline: rd.identityDeadline };
  if (rd.diceRolledAt !== null) {
    rv.diceRevealAt = rd.diceRolledAt + T.DICE_REVEAL;
    if (diceRevealed && rd.dice) rv.dice = { ...rd.dice };
  }
  if (AT_OR_AFTER_CLUE.includes(s.phase)) {
    rv.deckTitle = rd.deckTitle;
    rv.cells = [...rd.cells];
    rv.clues = rd.clues.map((c) => ({ ...c }));
  }
  if (s.phase === 'clue') {
    const current = rd.clueOrder[rd.clueIndex] ?? null;
    rv.clue = {
      order: [...rd.clueOrder], currentSeat: current,
      turnDeadline: rd.turnStartedAt !== null ? rd.turnStartedAt + clueMs(s.settings) : null, speaking: rd.speaking,
    };
  }
  if (s.phase === 'discussion') rv.discussion = { ...rd.discussion };
  if (s.settings.mode === 'text' && AT_OR_AFTER_CLUE.includes(s.phase)) rv.chat = rd.chat.map((c) => ({ ...c }));
  if (s.phase === 'vote_1' || s.phase === 'vote_2') {
    const ballots = s.phase === 'vote_1' ? rd.ballots1 : rd.ballots2;
    rv.vote = { cast: Object.keys(ballots).length, expected: rd.seats.length, candidates: rd.candidates ? [...rd.candidates] : null, deadline: rd.voteDeadline };
  }
  if ((s.phase === 'vote_2' || RESULT_PHASES.includes(s.phase)) && rd.tally1) rv.tally1 = { ...rd.tally1 };
  if (RESULT_PHASES.includes(s.phase) && rd.voteResult) {
    rv.tally2 = rd.voteResult.tally2 ? { ...rd.voteResult.tally2 } : null;
    rv.result = { type: rd.voteResult.type, identifiedSeat: rd.voteResult.identifiedSeat };
  }
  if (s.phase === 'vote_result') rv.phaseDeadline = rd.phaseEnteredAt + T.VOTE_RESULT;
  if (s.phase === 'reveal') rv.phaseDeadline = rd.phaseEnteredAt + T.REVEAL;
  if (AFTER_REVEAL.includes(s.phase)) rv.undercoverSeat = rd.undercoverSeat;
  if (s.phase === 'guess') rv.guessDeadline = rd.guessDeadline;
  if (s.phase === 'answer') {
    if (rd.guess) rv.guess = { ...rd.guess };
    if (rd.ending) rv.ending = rd.ending;
    if (rd.secretCode) {
      rv.secretCode = rd.secretCode;
      rv.answerIndex = codeToIndex(rd.secretCode);
    }
  }
  view.round = rv;
  return view;
}
