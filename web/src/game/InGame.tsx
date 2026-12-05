// 遊戲中畫面（P3-2）：身分確認、擲骰取得代號、輪流線索。討論之後的階段於 P3-3 完成。
import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import type { Command, View } from '../../../packages/game-core/src/index.ts';
import { clueMs, T } from '../../../packages/game-core/src/index.ts';
import { PHASE_NAME } from '../net/messages.ts';
import { Plaque, useNow } from '../ui/common.tsx';
import { Dice3D, MiniDice } from './Dice3D.tsx';
import { HoldBox, IdentityCard } from './Hold.tsx';
import { Board, ClueLog, Countdown, StepPill, seatName } from './parts.tsx';
import { SoundToggle, useTurnAlert } from './turn-alert.tsx';
import './game.css';

type Send = (cmd: Command, okText?: string) => Promise<boolean>;
interface Props { view: View; send: Send; serverNow: () => number }

const CLUE_MAX = 30;
const len = (s: string) => [...s].length;

/** 身分卡用男版或女版：依玩家與輪次決定，不透露任何秘密。 */
function variant(id: string, round: number) {
  let h = round;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 2 ? 'f' : 'm';
}

export function InGame({ view, send, serverNow }: Props) {
  const rd = view.round;
  const you = view.you;
  const inRound = you.role !== undefined;
  const now = useNow(serverNow, view.phase === 'identity' || view.phase === 'clue');

  // 骰值在擲骰 3 秒後才公布，4 秒就進入線索階段。看過翻滾的人多停留在骰子畫面約 2.6 秒，讓落地動畫播完。
  const sawSpin = useRef(false);
  const [holdOver, setHoldOver] = useState(false);
  if (view.phase === 'dossier' && rd && !rd.dice) sawSpin.current = true;
  const diceKey = rd?.dice ? `${rd.number}-${rd.dice.d1}-${rd.dice.d2}` : 'none';
  useEffect(() => {
    if (diceKey === 'none' || !sawSpin.current) return;
    sawSpin.current = false;
    setHoldOver(true);
    const t = setTimeout(() => setHoldOver(false), 2600);
    return () => clearTimeout(t);
  }, [diceKey]);
  const shownPhase = holdOver && (view.phase === 'dossier' || view.phase === 'clue') ? 'dossier' : view.phase;

  const notice = !inRound && (
    <div className="banner spectator">
      {you.status === 'host_only' ? '你只主持、不參與遊戲，看不到任何人的身分與代號。' : '這一輪已經開始，你會在下一輪加入遊戲。'}
    </div>
  );

  let body: ReactNode;
  if (!rd) body = null;
  else if (shownPhase === 'dossier') body = <Dossier view={view} />;
  else if (view.phase === 'identity') body = <Identity view={view} send={send} now={now} />;
  else if (view.phase === 'clue') body = <Clue view={view} send={send} now={now} />;
  else body = <AfterClue view={view} />;

  return (
    <div className="screen">
      <SoundToggle />
      <Plaque>{PHASE_NAME[shownPhase] ?? shownPhase}</Plaque>
      {rd && <div className="summary"><span>第 {rd.number} 輪</span><span>{rd.seats.length} 人參與</span></div>}
      {notice}
      {body}
    </div>
  );
}

// ───────── 身分確認 ─────────

function Identity({ view, send, now }: { view: View; send: Send; now: number }) {
  const rd = view.round!;
  const you = view.you;
  const [peeked, setPeeked] = useState(false);
  const [busy, setBusy] = useState(false);
  const confirmed = rd.identity?.confirmedSeats ?? [];
  const deadline = rd.identity?.deadline ?? null;
  const allConfirmed = rd.seats.every((s) => confirmed.includes(s));
  const manual = view.settings.hostMode === 'manual';

  const role = you.role;
  const img = role ? `/img/${role === 'agent' ? 'agent' : 'spy'}-${variant(you.id, rd.number)}.webp` : '';

  return (
    <>
      {role && (
        <>
          <StepPill n={1}>{you.identityConfirmed ? '已確認身分' : '按住卡片，查看你的身分'}</StepPill>
          <IdentityCard img={img} alt={role === 'agent' ? '情報員' : '臥底'} onReveal={() => setPeeked(true)} />
          <p className="hint" style={{ textAlign: 'center' }}>放開手指，卡片就會蓋回去。</p>
          {you.identityConfirmed ? (
            <div className="banner" style={{ textAlign: 'center' }}>已確認，等待其他人…</div>
          ) : (
            <button type="button" className="btn-gold btn-block" disabled={!peeked || busy}
              onClick={async () => { setBusy(true); await send({ type: 'confirmIdentity' }); setBusy(false); }}>
              {peeked ? '我已確認身分' : '先按住卡片看過身分'}
            </button>
          )}
        </>
      )}

      <div className="panel">
        <h3>確認進度（{confirmed.length} / {rd.seats.length}）</h3>
        <div className="confirm-dots">
          {rd.seats.map((s) => <span key={s} className={confirmed.includes(s) ? 'ok' : ''}>{seatName(view.members, s)}{confirmed.includes(s) ? ' ✓' : ''}</span>)}
        </div>
        {deadline !== null && !allConfirmed && (
          <div className="row" style={{ alignItems: 'center', justifyContent: 'center', gap: 10 }}>
            <Countdown deadline={deadline} total={T.IDENTITY_TIMEOUT} now={now} />
            <span className="hint" style={{ flex: '0 1 auto' }}>時間到會自動確認</span>
          </div>
        )}
        {manual && allConfirmed && (
          view.you.isHost
            ? <button type="button" className="btn-gold btn-block" onClick={() => send({ type: 'rollDice' })}>擲骰</button>
            : <p className="hint" style={{ textAlign: 'center' }}>全員已確認，等待主控擲骰。</p>
        )}
      </div>
    </>
  );
}

// ───────── 擲骰 ─────────

function SecretContent({ view, compact }: { view: View; compact?: boolean }) {
  const you = view.you;
  const diceOut = !!view.round?.dice;
  if (you.role === 'agent') {
    return <>
      <div className="role">情報員{compact ? '' : '｜機密代號'}</div>
      {you.secretCode
        ? <div className="code gold-text">{you.secretCode}</div>
        : <div className="msg"><b>骰子落定後公布</b></div>}
    </>;
  }
  return <>
    <div className="role">臥底</div>
    {diceOut
      ? <div className="msg"><b>機密代號不對你公開</b>{!compact && <span>請保持自然，假裝正在確認情報；<br />仔細聆聽其他情報員的發言。</span>}{compact && <span>仔細聆聽，找出機密情報。</span>}</div>
      : <div className="msg"><b>骰子落定後公布</b></div>}
  </>;
}

function Dossier({ view }: { view: View }) {
  const rd = view.round!;
  return (
    <>
      <StepPill n={2}>{rd.dice ? '按住下方方框，查看機密代號' : '擲骰中，等待骰子落定'}</StepPill>
      <Dice3D dice={rd.dice ?? null} />
      {view.you.role && <HoldBox size="big" label="按住查看機密代號"><SecretContent view={view} /></HoldBox>}
      <p className="hint" style={{ textAlign: 'center' }}>情報卡即將公開。</p>
    </>
  );
}

// ───────── 輪流線索 ─────────

function Clue({ view, send, now }: { view: View; send: Send; now: number }) {
  const rd = view.round!;
  const c = rd.clue!;
  const mySeat = view.you.seat;
  const mine = view.you.role !== undefined && c.currentSeat !== null && c.currentSeat === mySeat;
  const total = clueMs(view.settings);
  const secondsLeft = c.turnDeadline ? Math.max(0, Math.ceil((c.turnDeadline - now) / 1000)) : undefined;
  const alert = useTurnAlert(mine, `${rd.number}-${c.turnDeadline}`);

  return (
    <>
      {alert}
      <div className={`turnbar${mine ? ' mine' : ''}`} aria-live="polite">
        <div className="who">
          <small>第 {Math.min(rd.clues!.length + 1, c.order.length)} / {c.order.length} 位</small>
          <b>{c.currentSeat === null ? '—' : mine ? '輪到你了' : `輪到 ${seatName(view.members, c.currentSeat)}`}</b>
        </div>
        {c.turnDeadline && <Countdown deadline={c.turnDeadline} total={total} now={now} />}
      </div>

      {mine && <ClueAction key={c.turnDeadline} view={view} send={send} seconds={total / 1000} />}

      {view.you.role && (
        <div className="row" style={{ alignItems: 'center', flexWrap: 'nowrap' }}>
          <HoldBox size="slim" label="按住查看身分與代號"><SecretContent view={view} compact /></HoldBox>
        </div>
      )}

      <div className="ingame-grid">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Board title={rd.deckTitle} cells={rd.cells ?? []} />
          {rd.dice && <p className="hint" style={{ textAlign: 'center' }}>本輪骰值 <MiniDice dice={rd.dice} /></p>}
        </div>
        <div className="panel">
          <h3>線索紀錄</h3>
          <ClueLog members={view.members} clues={rd.clues ?? []} order={c.order} currentSeat={c.currentSeat} secondsLeft={secondsLeft} mySeat={mySeat} />
        </div>
      </div>
    </>
  );
}

function ClueAction({ view, send, seconds }: { view: View; send: Send; seconds: number }) {
  const mode = view.settings.mode;
  const speaking = view.round?.clue?.speaking ?? false;
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const n = len(text.trim());
  const run = async (cmd: Command) => { setBusy(true); const ok = await send(cmd); setBusy(false); return ok; };

  if (mode === 'text') {
    const submit = async () => { if (n >= 1 && n <= CLUE_MAX && await run({ type: 'submitTextClue', text: text.trim() })) setText(''); };
    return (
      <div className="panel">
        <h3>送出你的線索</h3>
        <p className="hint">用 1–{CLUE_MAX} 字描述機密情報，送出後立刻公開，不能修改。限時 {seconds} 秒。</p>
        <form className="clue-input" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="輸入線索" autoFocus enterKeyHint="send" aria-label="線索" />
          <button type="submit" className="btn-gold" disabled={busy || n < 1 || n > CLUE_MAX}>送出</button>
        </form>
        <div className={`counter${n > CLUE_MAX ? ' over' : ''}`}>{n} / {CLUE_MAX}</div>
      </div>
    );
  }
  if (mode === 'voice') {
    return (
      <div className="panel">
        <h3>口述你的線索</h3>
        <p className="hint">{speaking ? '其他人正在聽你說，說完請按「說完了」。' : '按「開始說」後開麥口述，限時從輪到你時開始計算。'}</p>
        {speaking
          ? <button type="button" className="btn-gold btn-block" disabled={busy} onClick={() => run({ type: 'completeSpoken' })}>說完了</button>
          : <button type="button" className="btn-gold btn-block" disabled={busy} onClick={() => run({ type: 'startSpeaking' })}>開始說</button>}
      </div>
    );
  }
  return (
    <div className="panel">
      <h3>直接說出你的線索</h3>
      <p className="hint">面對大家口述線索，說完按下面的按鈕換下一位。</p>
      <button type="button" className="btn-gold btn-block" disabled={busy} onClick={() => run({ type: 'completeSpoken' })}>說完了</button>
    </div>
  );
}

// ───────── 討論之後（P3-3） ─────────

function AfterClue({ view }: { view: View }) {
  const rd = view.round!;
  return (
    <>
      <div className="banner" style={{ textAlign: 'center' }}>{PHASE_NAME[view.phase]}畫面將於 P3-3 完成。目前可用 <a href="/dev.html">連線測試頁</a> 繼續操作。</div>
      {view.you.role && <HoldBox size="slim" label="按住查看身分與代號"><SecretContent view={view} compact /></HoldBox>}
      {rd.cells && <Board title={rd.deckTitle} cells={rd.cells} answerIndex={rd.answerIndex} />}
      {rd.clues && rd.clues.length > 0 && (
        <div className="panel"><h3>線索紀錄</h3><ClueLog members={view.members} clues={rd.clues} mySeat={view.you.seat} /></div>
      )}
    </>
  );
}
