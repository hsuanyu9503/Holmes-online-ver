// 遊戲畫面的共用元件：情報卡、線索紀錄、倒數、步驟標籤。
import { useEffect, useState, type ReactNode } from 'react';
import type { ClueEntry, ClueResult, MemberView } from '../../../packages/game-core/src/index.ts';

export const COLS = ['A', 'B', 'C', 'D'];

export function Board({ title, cells, answerIndex, guessIndex, selected, onSelect }: {
  title?: string; cells: string[]; answerIndex?: number; guessIndex?: number | null;
  /** 可點選（臥底猜題）：目前選中的格子與點選時的處理 */
  selected?: number | null; onSelect?: (i: number) => void;
}) {
  return (
    <>
      {title && <div className="deck-title">{title}</div>}
      <div className="board-wrap">
        <div className="board" role={onSelect ? 'radiogroup' : 'grid'} aria-label="4×4 情報卡">
          <div className="h corner">.</div>
          {COLS.map((c) => <div key={c} className="h">{c}</div>)}
          {[0, 1, 2, 3].map((r) => [
            <div key={`h${r}`} className="h">{r + 1}</div>,
            ...[0, 1, 2, 3].map((c) => {
              const i = r * 4 + c;
              const style = { ['--i' as string]: i };
              const cls = `cell${i === answerIndex ? ' answer' : ''}${i === guessIndex ? ' guessed' : ''}${i === selected ? ' picked' : ''}`;
              const label = `${COLS[c]}${r + 1} ${cells[i]}`;
              const mark = i === guessIndex ? <span className="mark">臥底猜</span> : i === answerIndex ? <span className="mark ans">答案</span> : null;
              return onSelect
                ? <button key={i} type="button" role="radio" aria-checked={i === selected} aria-label={label} className={cls} style={style} onClick={() => onSelect(i)}>{cells[i]}</button>
                : <div key={i} role="gridcell" aria-label={label} className={cls} style={style}>{cells[i]}{mark}</div>;
            }),
          ])}
        </div>
      </div>
    </>
  );
}

export const cellCode = (i: number) => `${COLS[i % 4]}${Math.floor(i / 4) + 1}`;

/** 身分卡用男版或女版：依玩家與輪次決定，不透露任何秘密。 */
export function variant(id: string, round: number) {
  let h = round;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 2 ? 'f' : 'm';
}

/** 大字倒數（分:秒） */
export function Clock({ deadline, now, label }: { deadline: number; now: number; label: string }) {
  const left = Math.max(0, Math.ceil((deadline - now) / 1000));
  const mm = String(Math.floor(left / 60)).padStart(2, '0'), ss = String(left % 60).padStart(2, '0');
  return <div className={`clock${left <= 30 ? ' warn' : ''}`} role="timer" aria-label={`${label}剩 ${left} 秒`}><small>{label}</small><b>{mm}:{ss}</b></div>;
}

/** 各座位得票數（長條） */
export function Tally({ members, seats, tally, highlight }: { members: MemberView[]; seats: number[]; tally: Record<number, number>; highlight?: number | null }) {
  const max = Math.max(1, ...Object.values(tally));
  const rows = [...seats].sort((a, b) => (tally[b] ?? 0) - (tally[a] ?? 0) || a - b);
  return (
    <ul className="tally">
      {rows.map((s) => (
        <li key={s} className={s === highlight ? 'top' : ''}>
          <span className="who">{seatName(members, s)}</span>
          <span className="bar"><i style={{ width: `${((tally[s] ?? 0) / max) * 100}%` }} /></span>
          <b>{tally[s] ?? 0}</b>
        </li>
      ))}
    </ul>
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

/** 是否為寬螢幕（1000px 以上，左右兩欄） */
export function useWide() {
  const q = '(min-width: 1000px)';
  const [wide, setWide] = useState(() => typeof matchMedia === 'function' && matchMedia(q).matches);
  useEffect(() => {
    const m = matchMedia(q);
    const f = () => setWide(m.matches);
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, []);
  return wide;
}
