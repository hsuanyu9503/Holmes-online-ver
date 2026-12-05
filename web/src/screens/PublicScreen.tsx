// 現場模式公共螢幕（規格 v1.2）：平板或電視橫放，大家共看。
// 以主控產生的金鑰唯讀連線；伺服器只送公開資料（與房外觀看者相同）。
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { View } from '../../../packages/game-core/src/index.ts';
import { RoomConnection } from '../net/room-connection.ts';
import { PHASE_NAME } from '../net/messages.ts';
import { Plaque, QrCode, useNow } from '../ui/common.tsx';
import { Board, ClueLog, Clock, Countdown, Tally, cellCode, seatName, variant } from '../game/parts.tsx';
import { Dice3D, MiniDice } from '../game/Dice3D.tsx';
import { ENDING, outcomeText, tiedOf } from '../game/Endgame.tsx';
import { SoundToggle, playChime } from '../game/turn-alert.tsx';
import { clueMs } from '../../../packages/game-core/src/index.ts';
import '../game/game.css';

export function PublicScreen({ code }: { code: string }) {
  const key = new URLSearchParams(location.search).get('k') ?? '';
  const conn = useMemo(() => new RoomConnection(code, key), [code, key]);
  useEffect(() => { void conn.start(); return () => conn.stop(); }, [conn]);
  const snap = useSyncExternalStore(conn.subscribe, conn.getSnapshot);
  const [started, setStarted] = useState(false);
  const serverNow = useMemo(() => conn.serverNow.bind(conn), [conn]);
  const now = useNow(serverNow, !!snap.view && snap.view.phase !== 'lobby' && snap.view.phase !== 'answer');
  const view = snap.view;

  // 與玩家畫面相同：看過骰子翻滾的話，在骰子畫面多停 2.6 秒讓落地動畫播完
  const sawSpin = useRef(false);
  const [holdOver, setHoldOver] = useState(false);
  if (view?.phase === 'dossier' && view.round && !view.round.dice) sawSpin.current = true;
  const diceKey = view?.round?.dice ? `${view.round.number}-${view.round.dice.d1}-${view.round.dice.d2}` : 'none';
  useEffect(() => {
    if (diceKey === 'none' || !sawSpin.current) return;
    sawSpin.current = false;
    setHoldOver(true);
    const t = setTimeout(() => setHoldOver(false), 2600);
    return () => clearTimeout(t);
  }, [diceKey]);

  // 換人時提示音
  const lastTurn = useRef<string | null>(null);
  const turnKey = view?.phase === 'clue' ? `${view.round?.number}-${view.round?.clue?.currentSeat}` : view?.phase === 'guess' ? 'guess' : null;
  useEffect(() => {
    if (turnKey && lastTurn.current !== null && turnKey !== lastTurn.current) playChime();
    lastTurn.current = turnKey;
  }, [turnKey]);

  if (!key) return <TvMessage title="缺少公共螢幕金鑰" text="請由主控在等待區按「開啟公共螢幕」，掃描 QR Code 開啟。" />;
  if (snap.status === 'screen_revoked') return <TvMessage title="這個公共螢幕連結已失效" text="主控重新產生了連結，或房間已不存在。請重新掃描主控畫面上的 QR Code。" />;
  if (snap.status === 'room_closed') return <TvMessage title="房間已關閉" text="主控已關閉房間。" />;
  if (!view) return <TvMessage title="連線中…" text="" dots />;
  if (view.settings.mode !== 'onsite') return <TvMessage title="目前不是現場模式" text="公共螢幕只在現場模式使用。主控切回現場模式後會自動恢復。" />;

  const shown = holdOver && (view.phase === 'dossier' || view.phase === 'clue') ? 'dossier' : view.phase;
  return (
    <div className="tv" onPointerDown={() => setStarted(true)}>
      {!started && (
        <button type="button" className="tv-start" onClick={() => { setStarted(true); void document.documentElement.requestFullscreen?.().catch(() => undefined); }}>
          點一下開始（啟用提示音與全螢幕）
        </button>
      )}
      <div className="tv-top">
        <div className={`conn${snap.status === 'open' ? '' : ' off'}`}>{snap.status === 'open' ? '已連線' : '重新連線中…'}</div>
        <Plaque>{PHASE_NAME[shown] ?? shown}</Plaque>
        <div className="tv-corner"><span className="tv-code">房號 {view.code}</span><SoundToggle /></div>
      </div>
      <div className="tv-body phase-in" key={shown}>
        <TvPhase view={view} now={now} phase={shown} />
      </div>
    </div>
  );
}

function TvMessage({ title, text, dots }: { title: string; text: string; dots?: boolean }) {
  return (
    <div className="tv tv-msg">
      <Plaque>公共螢幕</Plaque>
      <h2>{title}</h2>
      {text && <p>{text}</p>}
      {dots && <div className="dots"><i /><i /><i /></div>}
    </div>
  );
}

function TvPhase({ view, now, phase }: { view: View; now: number; phase: string }) {
  const rd = view.round;
  const m = view.members;
  const board = rd?.cells ? <Board title={rd.deckTitle} cells={rd.cells} /> : null;

  switch (phase) {
    case 'lobby': {
      const playing = m.filter((x) => x.seat !== null);
      return (
        <div className="tv-split">
          <div className="tv-card tv-center">
            <small>掃描加入房間</small>
            <div className="tv-qr"><QrCode text={`${location.origin}/r/${view.code}`} /></div>
            <div className="tv-bigcode">{view.code}</div>
          </div>
          <div className="tv-card">
            <h3>座位（{playing.length} / 8）</h3>
            <ul className="tv-seats">
              {playing.map((x) => (
                <li key={x.id} className={x.ready ? 'ok' : ''}><b>{x.seat}</b>{x.name}<span>{x.status === 'waiting' ? '等待' : x.ready ? '已準備' : '未準備'}</span></li>
              ))}
            </ul>
            <p className="hint">需要 3–8 人，全員準備後由主控開始。</p>
          </div>
        </div>
      );
    }
    case 'identity': {
      const done = rd?.identity?.confirmedSeats ?? [];
      return (
        <div className="tv-center tv-stack">
          <div className="tv-headline">請在自己的手機上確認身分</div>
          <div className="tv-progress">{done.length} / {rd?.seats.length}</div>
          <div className="confirm-dots tv-dots">{rd?.seats.map((s) => <span key={s} className={done.includes(s) ? 'ok' : ''}>{seatName(m, s)}{done.includes(s) ? ' ✓' : ''}</span>)}</div>
        </div>
      );
    }
    case 'dossier':
      return <div className="tv-center tv-dice"><Dice3D dice={rd?.dice ?? null} /><p className="tv-sub">情報員請在手機上按住查看機密代號</p></div>;
    case 'clue': {
      const c = rd!.clue!;
      const left = c.turnDeadline ? Math.max(0, Math.ceil((c.turnDeadline - now) / 1000)) : undefined;
      return (
        <div className="tv-split">
          <div className="tv-board">{board}{rd?.dice && <p className="hint tv-dice-line">本輪骰值 <MiniDice dice={rd.dice} /></p>}</div>
          <div className="tv-side">
            <div className="tv-card tv-turn">
              <small>第 {Math.min((rd?.clues?.length ?? 0) + 1, c.order.length)} / {c.order.length} 位　輪到</small>
              <b>{c.currentSeat !== null ? seatName(m, c.currentSeat) : '—'}</b>
              {c.turnDeadline && <Countdown deadline={c.turnDeadline} total={clueMs(view.settings)} now={now} />}
            </div>
            <div className="tv-card"><ClueLog members={m} clues={rd?.clues ?? []} order={c.order} currentSeat={c.currentSeat} secondsLeft={left} mySeat={null} /></div>
          </div>
        </div>
      );
    }
    case 'discussion': {
      const d = rd!.discussion!;
      return (
        <div className="tv-split">
          <div className="tv-board">{board}</div>
          <div className="tv-side">
            <div className="tv-card tv-turn">
              <small>{d.paused ? '主控已暫停' : '自由討論'}</small>
              {d.endsAt && !d.paused ? <Clock deadline={d.endsAt} now={now} label="剩餘" /> : <b>{d.paused ? '暫停中' : '由主控結束'}</b>}
            </div>
            <div className="tv-card"><ClueLog members={m} clues={rd?.clues ?? []} mySeat={null} /></div>
          </div>
        </div>
      );
    }
    case 'vote_pending':
      return <div className="tv-center tv-stack"><div className="tv-headline">討論結束，等待主控開始投票</div></div>;
    case 'vote_1': case 'vote_2': {
      const v = rd!.vote!;
      return (
        <div className="tv-center tv-stack">
          <div className="tv-headline">{view.phase === 'vote_2' ? '平票決選中' : '秘密投票中'}</div>
          <div className="tv-progress">已投 {v.cast} / {v.expected}</div>
          {v.deadline && <Clock deadline={v.deadline} now={now} label="投票" />}
          {view.phase === 'vote_2' && rd?.tally1 && <div className="tv-card tv-narrow"><h3>第一輪得票</h3><Tally members={m} seats={rd.seats} tally={rd.tally1} /></div>}
          <p className="tv-sub">請在自己的手機上投票，選票不會公開</p>
        </div>
      );
    }
    case 'vote_result': {
      return (
        <div className="tv-center tv-stack">
          <div className="verdict show"><small>投票結果</small><b>{outcomeText(view)}</b></div>
          <div className="tv-card tv-narrow">
            <h3>{rd?.tally2 ? '第一輪得票' : '得票數'}</h3>
            <Tally members={m} seats={rd!.seats} tally={rd?.tally1 ?? {}} highlight={rd?.tally2 ? null : rd?.result?.identifiedSeat} />
            {rd?.tally2 && <><h3>決選得票</h3><Tally members={m} seats={tiedOf(rd.tally1 ?? {})} tally={rd.tally2} highlight={rd.result?.identifiedSeat} /></>}
          </div>
        </div>
      );
    }
    case 'reveal':
      return <TvReveal view={view} />;
    case 'guess':
      return (
        <div className="tv-split">
          <div className="tv-board">{board}</div>
          <div className="tv-side">
            <div className="tv-card tv-turn">
              <small>臥底 {seatName(m, rd!.undercoverSeat!)}</small>
              <b>猜題中…</b>
              {rd?.guessDeadline && <Clock deadline={rd.guessDeadline} now={now} label="猜題" />}
            </div>
          </div>
        </div>
      );
    case 'answer': {
      const end = ENDING[rd?.ending ?? 'undercover'];
      const g = rd?.guess; const ai = rd?.answerIndex; const cells = rd?.cells ?? [];
      return (
        <div className="tv-split">
          <div className="tv-side">
            <div className="ending"><img src={end.img} alt={end.title} /></div>
            <div className={`verdict show ${end.cls}`}><b>{end.title}</b></div>
            <div className="tv-card facts">
              <div><span>臥底</span><b>{seatName(m, rd!.undercoverSeat!)}</b></div>
              <div><span>機密代號</span><b>{rd?.secretCode}{ai !== undefined ? `「${cells[ai]}」` : ''}</b></div>
              <div><span>臥底猜題</span><b>{!g || g.how === 'timeout' ? '逾時未猜' : g.how === 'skipped' ? '放棄' : `${cellCode(g.cellIndex!)}「${cells[g.cellIndex!]}」${g.cellIndex === ai ? ' ✓' : ' ✗'}`}</b></div>
            </div>
          </div>
          <div className="tv-board"><Board title={rd?.deckTitle} cells={cells} answerIndex={ai} guessIndex={g?.cellIndex ?? null} /></div>
        </div>
      );
    }
    default:
      return null;
  }
}

function TvReveal({ view }: { view: View }) {
  const rd = view.round!;
  const spySeat = rd.undercoverSeat!;
  const spy = view.members.find((x) => x.seat === spySeat);
  const [flipped, setFlipped] = useState(false);
  useEffect(() => { const t = setTimeout(() => setFlipped(true), 900); return () => clearTimeout(t); }, []);
  const caught = rd.result?.type === 'identified' && rd.result.identifiedSeat === spySeat;
  return (
    <div className="tv-center tv-stack">
      <div className={`flipcard reveal tv-flip${flipped ? ' flipped' : ''}`} aria-hidden="true">
        <div className="inner">
          <div className="face back"><img src="/img/card-back.webp" alt="" /></div>
          <div className="face front"><img src={`/img/spy-${variant(spy?.id ?? '', rd.number)}.webp`} alt="" /></div>
        </div>
      </div>
      <div className={`verdict${flipped ? ' show' : ''}`}><small>臥底是</small><b>{flipped ? seatName(view.members, spySeat) : '…'}</b></div>
      {flipped && <p className="tv-sub">{caught ? '情報員成功指認臥底！接下來由臥底猜機密情報。' : '沒有指認出臥底。臥底仍可猜機密情報。'}</p>}
    </div>
  );
}
