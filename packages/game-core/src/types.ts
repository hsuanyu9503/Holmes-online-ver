// 606 情報局 game-core — 型別定義（依 P0a 規則凍結文件 v1.0）

export type Mode = 'text' | 'voice' | 'onsite';
export type HostMode = 'auto' | 'manual';
export type Role = 'agent' | 'undercover';

export type Phase =
  | 'lobby'
  | 'identity'
  | 'dossier'
  | 'clue'
  | 'discussion'
  | 'vote_pending'
  | 'vote_1'
  | 'vote_2'
  | 'vote_result'
  | 'reveal'
  | 'guess'
  | 'answer'
  | 'closed';

export interface Settings {
  mode: Mode;
  hostMode: HostMode;
  /** null = 手動結束討論；否則為秒數 */
  discussionSeconds: 180 | 300 | 480 | 600 | null;
  /** 線索時限（秒）：30／45／60／90；null 表示用模式預設 */
  clueSeconds: 30 | 45 | 60 | 90 | null;
  voteSeconds: 60 | 90 | 120;
  guessSeconds: 30 | 60 | 90;
  /** 題庫來源（v1.2）：只用內建／內建＋自訂混抽／只用自訂 */
  deckSource: DeckSource;
}

export type DeckSource = 'builtin' | 'mixed' | 'custom';

/** 帶入房間的自訂題組（v1.2） */
export interface CustomDeck {
  id: string;
  title: string;
  words: string[];
}

export type MemberStatus = 'playing' | 'waiting' | 'host_only';

export interface Member {
  id: string;
  name: string;
  /** 座位 1–8；不兼任玩家的主控為 null */
  seat: number | null;
  status: MemberStatus;
  ready: boolean;
  joinedAt: number;
  online: boolean;
  /** 最近一次離線時間；在線時為 null */
  offlineSince: number | null;
  /** 語音模式：無麥克風或拒絕權限 */
  noMic: boolean;
  lastChatAt: number | null;
}

export type ClueResult = 'text' | 'spoken' | 'skipped_host' | 'timeout' | 'disconnected' | 'no_mic';

export interface ClueEntry {
  seat: number;
  result: ClueResult;
  text?: string;
  at: number;
}

export interface ChatMessage {
  id: number;
  seat: number;
  text: string;
  at: number;
}

export type VoteOutcomeType = 'identified' | 'tie' | 'no_votes';

export interface VoteResult {
  type: VoteOutcomeType;
  identifiedSeat: number | null;
  tally1: Record<number, number>;
  tally2: Record<number, number> | null;
}

export type Ending = 'agents' | 'undercover' | 'undercover_reverse';

export interface GuessState {
  cellIndex: number | null;
  /** submitted | skipped | timeout */
  how: 'submitted' | 'skipped' | 'timeout';
}

export interface RoundState {
  number: number;
  /** 本輪參與遊戲（playing）的座位，遞增排序 */
  seats: number[];
  undercoverSeat: number;
  codeMap: string[]; // 長度 48
  deckId: string;
  deckTitle: string;
  cells: string[]; // 洗牌後 16 格，列優先
  identityConfirmed: number[]; // 已確認座位
  /** 手動主持時逾時自動確認後設為 null */
  identityDeadline: number | null;
  dice: { d1: number; d2: number } | null;
  secretCode: string | null;
  diceRolledAt: number | null;
  /** 骰值已放行（擲骰 3 秒後由計時器設定，用來觸發推送） */
  diceShown?: boolean;
  clueOrder: number[];
  clueIndex: number;
  clues: ClueEntry[];
  turnStartedAt: number | null;
  speaking: boolean;
  discussion: {
    endsAt: number | null;
    paused: boolean;
    remainingMs: number | null;
  };
  chat: ChatMessage[];
  /** 秘密選票：voterId -> targetSeat（永不投影） */
  ballots1: Record<string, number>;
  ballots2: Record<string, number>;
  candidates: number[] | null;
  /** 第一輪得票（進入決選或計票完成後才有） */
  tally1: Record<number, number> | null;
  voteDeadline: number | null;
  voteResult: VoteResult | null;
  phaseEnteredAt: number;
  guess: GuessState | null;
  guessDeadline: number | null;
  ending: Ending | null;
}

export interface State {
  roomId: string;
  code: string;
  phase: Phase;
  version: number;
  settings: Settings;
  hostId: string;
  members: Record<string, Member>;
  /** 滿 3 名 playing 的時間點（強制開始用） */
  threePlayersSince: number | null;
  round: RoundState | null;
  roundCounter: number;
  /** 本循環已抽過的題組 */
  usedDecks: string[];
  /** 上一輪第一個發言的座位（避免連續兩輪同一人先講） */
  lastFirstSpeaker?: number | null;
  /** 主控帶入的自訂題組快照（不投影給任何人） */
  customDecks?: CustomDeck[];
  /** 帶入題組的帳號顯示名稱 */
  customDecksOwner?: string | null;
  /** 現場模式公共螢幕的連結金鑰（只給主控） */
  screenKey?: string | null;
  reclaims: Record<number, string>; // seat -> 申請的新身分 id
  requests: Record<string, Record<string, Result>>; // playerId -> requestId -> 結果
  lastActivityAt: number;
  allOfflineSince: number | null;
  createdAt: number;
}

export type ErrorCode =
  | 'STALE'
  | 'PHASE'
  | 'NOT_HOST'
  | 'NOT_MEMBER'
  | 'PLAYER_COUNT'
  | 'NOT_READY'
  | 'TOO_EARLY'
  | 'INVALID_SETTING'
  | 'TARGET_OFFLINE'
  | 'NOT_CONFIRMED'
  | 'NOT_YOUR_TURN'
  | 'WRONG_MODE'
  | 'LENGTH'
  | 'PAUSED'
  | 'RATE'
  | 'CHAT_FULL'
  | 'SELF_VOTE'
  | 'INVALID_TARGET'
  | 'ALREADY_VOTED'
  | 'NOT_CANDIDATE'
  | 'NOT_UNDERCOVER'
  | 'INVALID_CELL'
  | 'ALREADY_GUESSED'
  | 'NO_SUCH_SEAT'
  | 'NO_REQUEST'
  | 'ROOM_FULL'
  | 'NAME_TAKEN'
  | 'NOT_PLAYING'
  | 'NO_CUSTOM_DECKS'
  | 'INVALID_DECK';

export type Result = { ok: true } | { ok: false; error: ErrorCode };

export type Command =
  | { type: 'join'; name: string }
  | { type: 'leave' }
  | { type: 'setReady'; ready: boolean }
  | { type: 'startRound' }
  | { type: 'forceStart' }
  | { type: 'updateSettings'; settings: Partial<Settings>; hostPlays?: boolean }
  | { type: 'removePlayer'; targetId: string }
  | { type: 'transferHost'; targetId: string }
  | { type: 'confirmIdentity' }
  | { type: 'rollDice' }
  | { type: 'submitTextClue'; text: string }
  | { type: 'startSpeaking' }
  | { type: 'completeSpoken' }
  | { type: 'skipClue' }
  | { type: 'setNoMic'; noMic: boolean }
  | { type: 'sendChat'; text: string }
  | { type: 'sendQuickSignal'; signal: QuickSignal }
  | { type: 'controlDiscussion'; action: 'pause' | 'resume' | 'end' }
  | { type: 'startVote' }
  | { type: 'castVote'; targetSeat: number }
  | { type: 'finishVote' }
  | { type: 'submitGuess'; cellIndex: number }
  | { type: 'skipGuess' }
  | { type: 'nextRound' }
  | { type: 'closeRoom' }
  | { type: 'requestSeatReclaim'; name: string }
  | { type: 'approveSeatReclaim'; seat: number }
  | { type: 'rotateScreenKey' }
  /** 由伺服器在驗證主控帳號後代為送出（actor = 'system'） */
  | { type: 'setCustomDecks'; decks: CustomDeck[]; owner: string }
  // 系統指令（actor = 'system'）
  | { type: 'presence'; playerId: string; online: boolean }
  | { type: 'tick' };

export type QuickSignal = 'cant_hear' | 'mic_problem' | 'say_again' | 'brb';

export interface Envelope {
  actor: string; // playerId 或 'system'
  command: Command;
  requestId?: string;
  expectedVersion?: number;
}

export interface Rng {
  /** 0 ≤ 結果 < n 的整數 */
  int(n: number): number;
}

export interface Ctx {
  now: number;
  rng: Rng;
}

export type Effect =
  | { type: 'quickSignal'; seat: number; signal: QuickSignal }
  | { type: 'voiceEnd' }
  | { type: 'voiceSpeakers'; seats: number[] | 'all' | 'none' }
  | { type: 'closed' };

export interface ReduceOutput {
  state: State;
  result: Result;
  effects: Effect[];
}
