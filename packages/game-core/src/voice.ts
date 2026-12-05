// 語音模式：由遊戲狀態推導「語音房是否開放」與「誰可以發言」。
// 伺服器每次狀態改變後拿這個結果和上一次比對，只對有變化的人更新 LiveKit 權限。

import type { Phase, State } from './types.ts';

/** 語音房開放的階段：身分確認到討論結束；進入投票即關閉。 */
export const VOICE_PHASES: Phase[] = ['identity', 'dossier', 'clue', 'discussion'];

export interface VoiceStatus {
  /** 語音房是否開放（只有語音模式、遊戲進行中） */
  open: boolean;
  /** 語音房名稱：每輪一個 */
  room: string | null;
  /** 現在可以發言的座位 */
  speakers: number[];
}

export function voiceRoomName(s: State): string | null {
  return s.round ? `${s.roomId}-r${s.round.number}` : null;
}

export function voiceStatus(s: State): VoiceStatus {
  const rd = s.round;
  const open = s.settings.mode === 'voice' && !!rd && VOICE_PHASES.includes(s.phase);
  if (!open || !rd) return { open: false, room: null, speakers: [] };
  let speakers: number[] = [];
  if (s.phase === 'clue' && rd.speaking) {
    const seat = rd.clueOrder[rd.clueIndex];
    if (seat !== undefined) speakers = [seat];
  } else if (s.phase === 'discussion' && !rd.discussion.paused) {
    speakers = [...rd.seats];
  }
  return { open: true, room: voiceRoomName(s), speakers };
}

/** LiveKit 參與者代號：座位玩家 seat-N；不佔座位的主控為 host。 */
export function voiceIdentity(s: State, playerId: string): string | null {
  const m = s.members[playerId];
  if (!m) return null;
  if (m.seat !== null) return `seat-${m.seat}`;
  return m.status === 'host_only' ? 'host' : null;
}

export function seatOfIdentity(identity: string): number | null {
  const m = /^seat-(\d)$/.exec(identity);
  return m ? Number(m[1]) : null;
}
