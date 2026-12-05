// 遊戲畫面的共用元件：情報卡、線索紀錄、倒數、步驟標籤。
import type { ReactNode } from 'react';
import type { ClueEntry, ClueResult, MemberView } from '../../../packages/game-core/src/index.ts';

export const COLS = ['A', 'B', 'C', 'D'];

export function Board({ title, cells, answerIndex }: { title?: string; cells: string[]; answerIndex?: number }) {
  return (
    <>
      {title && <div className="deck-title">{title}</div>}
      <div className="board-wrap">
        <div className="board" role="grid" aria-label="4×4 情報卡">
          <div className="h corner">.</div>
          {COLS.map((c) => <div key={c} className="h">{c}</div>)}
          {[0, 1, 2, 3].map((r) => [
            <div key={`h${r}`} className="h">{r + 1}</div>,
            ...[0, 1, 2, 3].map((c) => {
              const i = r * 4 + c;
              return <div key={i} role="gridcell" aria-label={`${COLS[c]}${r + 1} ${cells[i]}`} className={`cell${i === answerIndex ? ' answer' : ''}`}>{cells[i]}</div>;
            }),
          ])}
        </div>
      </div>
    </>
  );
}

export function Countdown({ deadline, total, now }: { deadline: number; total: number; now: number }) {
  const left = Math.max(0, deadline - now);
  const sec = Math.ceil(left / 1000);
  const p = Math.max(0, Math.min(1, left / total));
  return (
    <div className={`countdown${sec <= 10 ? ' warn' : ''}`} role="timer" aria-label={`剩 ${sec} 秒`}>
      <div className="ring" style={{ ['--p' as string]: p.toFixed(3) }} /><b>{String(sec).padStart(2, '0')}</b>
    </div>
  );
}

export function StepPill({ n, children }: { n: number; children: ReactNode }) {
  return <div className="step-pill"><span className="num">{n}</span>{children}</div>;
}

export const seatName = (members: MemberView[], seat: number) => `${seat} ${members.find((m) => m.seat === seat)?.name ?? ''}`.trim();

const RESULT: Record<ClueResult, { text: string; cls: string }> = {
  text: { text: '已送出', cls: 'done' },
  spoken: { text: '已說完', cls: 'done' },
  skipped_host: { text: '主控略過', cls: 'miss' },
  timeout: { text: '逾時', cls: 'miss' },
  disconnected: { text: '斷線略過', cls: 'miss' },
  no_mic: { text: '無麥克風', cls: 'miss' },
};

/** 依發言順序列出線索；order 只在線索階段提供，之後只列已有紀錄。 */
export function ClueLog({ members, clues, order, currentSeat, secondsLeft, mySeat }: {
  members: MemberView[]; clues: ClueEntry[]; order?: number[]; currentSeat?: number | null; secondsLeft?: number; mySeat: number | null;
}) {
  const seats = order ?? clues.map((c) => c.seat);
  if (!seats.length) return null;
  return (
    <ul className="cluelog" aria-label="線索紀錄">
      {seats.map((seat) => {
        const c = clues.find((x) => x.seat === seat);
        const now = !c && seat === currentSeat;
        return (
          <li key={seat} className={c ? '' : now ? 'now' : 'pending'}>
            <span className="who">{seatName(members, seat)}{seat === mySeat ? '（你）' : ''}</span>
            <span className="txt">{c ? (c.result === 'text' ? c.text : '—') : now ? '輪到了…' : ''}</span>
            <span className={`tag ${c ? RESULT[c.result].cls : ''}`}>{c ? RESULT[c.result].text : now ? `剩 ${secondsLeft ?? '-'} 秒` : '等待中'}</span>
          </li>
        );
      })}
    </ul>
  );
}
