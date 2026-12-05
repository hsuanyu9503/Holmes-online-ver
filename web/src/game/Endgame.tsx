// P3-3：討論、等待投票、秘密投票與決選、投票結果、揭曉臥底、臥底猜題、結算。
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Command, View } from '../../../packages/game-core/src/index.ts';
import { HoldBox } from './Hold.tsx';
import { SecretContent } from './secret.tsx';
import { Board, ClueLog, Clock, StepPill, Tally, cellCode, seatName, useWide, variant } from './parts.tsx';
import { MiniDice } from './Dice3D.tsx';
import { useTurnAlert } from './turn-alert.tsx';

type Send = (cmd: Command, okText?: string) => Promise<boolean>;
interface P { view: View; send: Send; now: number }

const CHAT_MAX = 100;
const len = (s: string) => [...s].length;
const inRound = (v: View) => v.you.role !== undefined;
/** 決選候選人：第一輪最高票的並列者 */
export const tiedOf = (t: Record<number, number>) => { const max = Math.max(0, ...Object.values(t)); return Object.keys(t).map(Number).filter((s) => t[s] === max).sort((a, b) => a - b); };

export function Endgame({ view, send, now }: P) {
  switch (view.phase) {
    case 'discussion': return <Discussion view={view} send={send} now={now} />;
    case 'vote_pending': return <VotePending view={view} send={send} now={now} />;
    case 'vote_1': case 'vote_2': return <Vote key={view.phase} view={view} send={send} now={now} />;
    case 'vote_result': return <VoteResultScreen view={view} now={now} />;
    case 'reveal': return <Reveal view={view} now={now} />;
    case 'guess': return <Guess view={view} send={send} now={now} />;
    case 'answer': return <Answer view={view} send={send} />;
    default: return null;
  }
}

/** 本輪參考資料：情報卡與線索紀錄（可收合）。 */
function Reference({ view, open = false }: { view: View; open?: boolean }) {
  const rd = view.round!;
  return (
    <details className="panel ref" open={open}>
      <summary>情報卡與線索紀錄</summary>
      <div className="ref-body">
        {rd.cells && <Board title={rd.deckTitle} cells={rd.cells} />}
        {rd.clues && rd.clues.length > 0 && <ClueLog members={view.members} clues={rd.clues} mySeat={view.you.seat} />}
      </div>
    </details>
  );
}

/** 左右兩欄：left 在寬螢幕時固定在左側；手機時與右欄依 o1…o9 混排。 */
function Stage({ left, children }: { left?: ReactNode; children: ReactNode }) {
  return <div className="stage"><div className="col sticky">{left}</div><div className="col">{children}</div></div>;
}

/** 寬螢幕左欄：情報卡與線索紀錄直接展開 */
function RefLeft({ view }: { view: View }) {
  const rd = view.round!;
  if (!useWide()) return null;
  return <>
    {rd.cells && <div className="o9" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}><Board title={rd.deckTitle} cells={rd.cells} /></div>}
    {rd.clues && rd.clues.length > 0 && <div className="panel o9"><h3>線索紀錄</h3><ClueLog members={view.members} clues={rd.clues} mySeat={view.you.seat} /></div>}
  </>;
}

/** 手機：可收合的參考資料 */
function RefPhone({ view, open = false, o = 'o9' }: { view: View; open?: boolean; o?: string }) {
  if (useWide()) return null;
  return <div className={o}><Reference view={view} open={open} /></div>;
}

function MySecret({ view }: { view: View }) {
  return inRound(view) ? <HoldBox size="slim" label="按住查看身分與代號"><SecretContent view={view} compact /></HoldBox> : null;
}

// ───────── 自由討論 ─────────

function Discussion({ view, send, now }: P) {
  const rd = view.round!;
  const d = rd.discussion!;
  const mode = view.settings.mode;
  return (
    <Stage left={<RefLeft view={view} />}>
      <div className="turnbar o1">
        <div className="who">
          <small>{d.paused ? '主控已暫停討論' : d.endsAt ? '討論時間' : '手動結束'}</small>
          <b>{d.paused ? '討論已暫停' : mode === 'text' ? '在聊天室討論誰最可疑' : mode === 'voice' ? '語音討論中' : '請大家面對面討論'}</b>
        </div>
        {d.endsAt && !d.paused && <Clock deadline={d.endsAt} now={now} label="剩餘" />}
        {d.paused && d.remainingMs !== null && <div className="clock"><small>剩餘</small><b>{fmt(d.remainingMs)}</b></div>}
      </div>
      {view.you.isHost && d.endsAt === null && !d.paused && (
        <button type="button" className="btn-gold btn-block o2" onClick={() => send({ type: 'controlDiscussion', action: 'end' })}>結束討論，開始投票</button>
      )}
      {mode === 'text' && <div className="o3"><Chat view={view} send={send} /></div>}
      <div className="o4"><MySecret view={view} /></div>
      <RefPhone view={view} open={mode !== 'text'} o="o5" />
    </Stage>
  );
}

const fmt = (ms: number) => { const s = Math.ceil(ms / 1000); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

function Chat({ view, send }: { view: View; send: Send }) {
  const rd = view.round!;
  const msgs = rd.chat ?? [];
  const paused = rd.discussion?.paused ?? false;
  const canSend = inRound(view);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const n = len(text.trim());

  useEffect(() => { const el = box.current; if (el && stick.current) el.scrollTop = el.scrollHeight; }, [msgs.length]);

  const submit = async () => {
    if (n < 1 || n > CHAT_MAX || busy) return;
    setBusy(true);
    stick.current = true;
    if (await send({ type: 'sendChat', text: text.trim() })) setText('');
    setBusy(false);
  };
  return (
    <div className="panel chat">
      <h3>聊天室</h3>
      <div className="msgs" ref={box} aria-live="polite"
        onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}>
        {msgs.length === 0 && <p className="hint" style={{ textAlign: 'center' }}>還沒有人發言</p>}
        {msgs.map((m) => (
          <div key={m.id} className={`bubble${m.seat === view.you.seat ? ' me' : ''}`}>
            {m.seat !== view.you.seat && <span className="n">{seatName(view.members, m.seat)}</span>}
            {m.text}
          </div>
        ))}
      </div>
      {canSend ? (
        <>
          <form className="clue-input" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
            <input className="input" value={text} onChange={(e) => setText(e.target.value)} disabled={paused}
              placeholder={paused ? '討論已暫停' : '輸入訊息（100 字內）'} aria-label="聊天訊息" enterKeyHint="send" />
            <button type="submit" className="btn-gold" disabled={paused || busy || n < 1 || n > CHAT_MAX}>送出</button>
          </form>
          <div className={`counter${n > CHAT_MAX ? ' over' : ''}`}>{n} / {CHAT_MAX}</div>
        </>
      ) : <p className="hint" style={{ textAlign: 'center' }}>你這一輪沒有參與，只能看聊天內容。</p>}
    </div>
  );
}

// ───────── 等待投票（手動主持） ─────────

function VotePending({ view, send }: P) {
  return (
    <Stage left={<RefLeft view={view} />}>
      <div className="o1" style={{ display: 'flex', justifyContent: 'center' }}><StepPill n={1}>討論結束，準備投票</StepPill></div>
      {view.you.isHost
        ? <button type="button" className="btn-gold btn-block o2" onClick={() => send({ type: 'startVote' })}>開始投票</button>
        : <div className="banner o2" style={{ textAlign: 'center' }}>等待主控開始投票…</div>}
      <div className="o3"><MySecret view={view} /></div>
      <RefPhone view={view} open o="o4" />
    </Stage>
  );
}

// ───────── 秘密投票／決選 ─────────

function Vote({ view, send, now }: P) {
  const rd = view.round!;
  const v = rd.vote!;
  const second = view.phase === 'vote_2';
  const me = view.you.seat;
  const voted = view.you.voted === true;
  const can = inRound(view) && !voted;
  const [pick, setPick] = useState<number | null>(null);
  const [mine, setMine] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const alert = useTurnAlert(can, `${rd.number}-${view.phase}`, second ? '平票決選' : '開始投票');

  const cast = async () => {
    if (pick === null) return;
    setBusy(true);
    if (await send({ type: 'castVote', targetSeat: pick })) setMine(pick);
    setBusy(false);
  };

  return (
    <Stage left={<RefLeft view={view} />}>
      {alert}
      <div className="turnbar o1">
        <div className="who">
          <small>{second ? '第一輪平手，只能在並列的人之中選' : '每人一票，不能投自己，投了不能改'}</small>
          <b className="progress">已投 {v.cast}／{v.expected}</b>
        </div>
        {v.deadline && <Clock deadline={v.deadline} now={now} label="投票" />}
      </div>

      {inRound(view) && (voted ? (
        <div className="banner voted o2" style={{ textAlign: 'center' }}>
          {mine !== null ? `你投給了 ${seatName(view.members, mine)}` : '你已經投票'}，等待其他人…
        </div>
      ) : (
        <div className="panel o2">
          <h3>{second ? '決選：選出臥底' : '你覺得誰是臥底？'}</h3>
          <div className="votes" role="radiogroup" aria-label="投票對象">
            {rd.seats.map((s) => {
              const disabled = s === me || (second && !v.candidates?.includes(s));
              return (
                <button key={s} type="button" className="vote" role="radio" aria-checked={pick === s} aria-pressed={pick === s} disabled={disabled} onClick={() => setPick(s)}>
                  {seatName(view.members, s)}{s === me ? '（你）' : ''}
                  {second && rd.tally1 && <span className="cnt">{rd.tally1[s] ?? 0}</span>}
                </button>
              );
            })}
          </div>
          <button type="button" className="btn-gold btn-block" disabled={pick === null || busy} onClick={cast}>
            {pick === null ? '先選一位玩家' : `確定投給 ${seatName(view.members, pick)}`}
          </button>
          <p className="hint" style={{ textAlign: 'center' }}>選票不會公開，大家只會看到各座位的得票數。</p>
        </div>
      ))}
      {!inRound(view) && <div className="banner o2" style={{ textAlign: 'center' }}>投票進行中，你這一輪沒有參與。</div>}
      {second && rd.tally1 && (
        <div className="panel o3"><h3>第一輪得票</h3><Tally members={view.members} seats={rd.seats} tally={rd.tally1} /></div>
      )}
      <div className="o4"><MySecret view={view} /></div>
      <RefPhone view={view} o="o5" />
    </Stage>
  );
}

// ───────── 投票結果 ─────────

export function outcomeText(view: View) {
  const r = view.round!.result!;
  if (r.type === 'identified') return `指認 ${seatName(view.members, r.identifiedSeat!)}`;
  if (r.type === 'tie') return '決選仍然平手';
  return '沒有人投票';
}

function VoteResultScreen({ view, now }: { view: View; now: number }) {
  const rd = view.round!;
  const r = rd.result!;
  return (
    <>
      <div className="verdict" role="status"><small>投票結果</small><b>{outcomeText(view)}</b></div>
      {r.type !== 'identified' && <p className="hint" style={{ textAlign: 'center' }}>沒有指認出任何人，臥底獲勝。臥底仍可猜題。</p>}
      <div className="panel">
        <h3>{rd.tally2 ? '第一輪得票' : '得票數'}</h3>
        <Tally members={view.members} seats={rd.seats} tally={rd.tally1 ?? {}} highlight={rd.tally2 ? null : r.identifiedSeat} />
      </div>
      {rd.tally2 && (
        <div className="panel">
          <h3>決選得票</h3>
          <Tally members={view.members} seats={tiedOf(rd.tally1 ?? {})} tally={rd.tally2} highlight={r.identifiedSeat} />
        </div>
      )}
      {rd.phaseDeadline && <NextIn deadline={rd.phaseDeadline} now={now} text="揭曉臥底" />}
    </>
  );
}

function NextIn({ deadline, now, text }: { deadline: number; now: number; text: string }) {
  const s = Math.max(0, Math.ceil((deadline - now) / 1000));
  return <p className="hint" style={{ textAlign: 'center' }}>{s} 秒後{text}</p>;
}

// ───────── 揭曉臥底 ─────────

function Reveal({ view, now }: { view: View; now: number }) {
  const rd = view.round!;
  const spySeat = rd.undercoverSeat!;
  const spy = view.members.find((m) => m.seat === spySeat);
  const r = rd.result!;
  const caught = r.type === 'identified' && r.identifiedSeat === spySeat;
  const [flipped, setFlipped] = useState(false);
  useEffect(() => { const t = setTimeout(() => setFlipped(true), 900); return () => clearTimeout(t); }, []);
  const img = `/img/spy-${variant(spy?.id ?? '', rd.number)}.webp`;
  const isMe = view.you.seat === spySeat && inRound(view);

  return (
    <>
      <div className={`flipcard reveal${flipped ? ' flipped' : ''}`} aria-hidden="true">
        <div className="inner">
          <div className="face back"><img src="/img/card-back.webp" alt="" /></div>
          <div className="face front"><img src={img} alt="" /></div>
        </div>
      </div>
      <div className={`verdict${flipped ? ' show' : ''}`} role="status">
        <small>臥底是</small>
        <b>{flipped ? seatName(view.members, spySeat) : '…'}</b>
      </div>
      {flipped && (
        <div className={`banner ${caught ? 'good' : 'bad'}`} style={{ textAlign: 'center' }}>
          {caught ? '情報員成功指認臥底！' : r.type === 'identified' ? `指認錯人（${seatName(view.members, r.identifiedSeat!)} 是情報員）` : '沒有指認出臥底'}
          <br />
          {isMe ? (caught ? '你被抓到了，猜中機密情報就能反殺！' : '你成功躲過了，接著猜猜看機密情報。') : '接下來由臥底猜機密情報。'}
        </div>
      )}
      {rd.phaseDeadline && <NextIn deadline={rd.phaseDeadline} now={now} text="臥底猜題" />}
    </>
  );
}

// ───────── 臥底猜題 ─────────

function Guess({ view, send, now }: P) {
  const rd = view.round!;
  const spySeat = rd.undercoverSeat!;
  const isSpy = view.you.seat === spySeat && view.you.role === 'undercover';
  const [pick, setPick] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const alert = useTurnAlert(isSpy, `${rd.number}-guess`, '輪到你猜題');
  const caught = rd.result?.type === 'identified' && rd.result.identifiedSeat === spySeat;
  const cells = rd.cells ?? [];
  const run = async (cmd: Command) => { setBusy(true); await send(cmd); setBusy(false); };

  return (
    <Stage left={isSpy ? (
      <div className="o3" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <Board title={rd.deckTitle} cells={cells} selected={pick} onSelect={setPick} />
      </div>
    ) : <RefLeft view={view} />}>
      {alert}
      <div className={`turnbar o1${isSpy ? ' mine' : ''}`}>
        <div className="who">
          <small>{caught ? '猜中就反殺' : '臥底已獲勝，猜猜看機密情報'}</small>
          <b>{isSpy ? '輪到你猜題' : `${seatName(view.members, spySeat)} 正在猜題`}</b>
        </div>
        {rd.guessDeadline && <Clock deadline={rd.guessDeadline} now={now} label="猜題" />}
      </div>
      {isSpy ? (
        <>
          <div className="o2" style={{ display: 'flex', justifyContent: 'center' }}><StepPill n={1}>點一格，猜出機密情報</StepPill></div>
          <div className="o4" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
          <button type="button" className="btn-gold btn-block" disabled={pick === null || busy}
            onClick={() => pick !== null && confirm(`確定猜 ${cellCode(pick)}「${cells[pick]}」？只能猜一次。`) && run({ type: 'submitGuess', cellIndex: pick })}>
            {pick === null ? '先點選一格' : `確定猜 ${cellCode(pick)}「${cells[pick]}」`}
          </button>
          <button type="button" className="btn-line btn-block" disabled={busy}
            onClick={() => confirm('確定放棄猜題？放棄等同猜錯。') && run({ type: 'skipGuess' })}>放棄猜題</button>
          </div>
          {rd.clues && <div className="panel o5"><h3>線索紀錄</h3><ClueLog members={view.members} clues={rd.clues} mySeat={view.you.seat} /></div>}
        </>
      ) : (
        <>
          <div className="banner o2" style={{ textAlign: 'center' }}>等待臥底猜題…</div>
          <div className="o3"><MySecret view={view} /></div>
          <RefPhone view={view} open o="o4" />
        </>
      )}
    </Stage>
  );
}

// ───────── 結算 ─────────

export const ENDING = {
  agents: { img: '/img/end-agents.webp', title: '情報員勝利', cls: 'good' },
  undercover: { img: '/img/end-spy.webp', title: '臥底勝利', cls: 'bad' },
  undercover_reverse: { img: '/img/end-spy-reverse.webp', title: '臥底反殺', cls: 'bad' },
} as const;

function Answer({ view, send }: { view: View; send: Send }) {
  const rd = view.round!;
  const end = ENDING[rd.ending ?? 'undercover'];
  const cells = rd.cells ?? [];
  const g = rd.guess;
  const ai = rd.answerIndex;
  const spySeat = rd.undercoverSeat!;
  const r = rd.result;
  const myWin = inRound(view) ? ((view.you.role === 'agent') === (rd.ending === 'agents')) : null;

  return (
    <Stage left={<>
      <div className="ending o1"><img src={end.img} alt={end.title} /></div>
      <div className={`verdict show o2 ${end.cls}`} role="status">
        <small>{myWin === null ? '本輪結果' : myWin ? '你們贏了' : '你們輸了'}</small>
        <b>{end.title}</b>
      </div>
      <div className="o5" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <Board title={rd.deckTitle} cells={cells} answerIndex={ai} guessIndex={g?.cellIndex ?? null} />
      </div>
    </>}>
      <div className="panel facts o3">
        <div><span>臥底</span><b>{seatName(view.members, spySeat)}</b></div>
        <div><span>機密代號</span><b>{rd.secretCode}{ai !== undefined ? `「${cells[ai]}」` : ''}</b></div>
        <div><span>骰值</span><b>{rd.dice ? <MiniDice dice={rd.dice} /> : '—'}</b></div>
        <div><span>投票</span><b>{r ? outcomeText(view) : '—'}</b></div>
        <div><span>臥底猜題</span><b>{!g || g.how === 'timeout' ? '逾時未猜' : g.how === 'skipped' ? '放棄' : `${cellCode(g.cellIndex!)}「${cells[g.cellIndex!]}」${g.cellIndex === ai ? ' ✓ 猜中' : ' ✗ 猜錯'}`}</b></div>
      </div>
      {view.you.isHost
        ? <button type="button" className="btn-gold btn-block o4" onClick={() => send({ type: 'nextRound' })}>下一輪</button>
        : <div className="banner o4" style={{ textAlign: 'center' }}>等待主控開始下一輪…</div>}
      {rd.tally1 && (
        <div className="panel o6">
          <h3>{rd.tally2 ? '第一輪得票' : '得票數'}</h3>
          <Tally members={view.members} seats={rd.seats} tally={rd.tally1} highlight={rd.tally2 ? null : r?.identifiedSeat} />
          {rd.tally2 && <><h3>決選得票</h3><Tally members={view.members} seats={tiedOf(rd.tally1)} tally={rd.tally2} highlight={r?.identifiedSeat} /></>}
        </div>
      )}
      {rd.clues && rd.clues.length > 0 && <div className="panel o7"><h3>線索回顧</h3><ClueLog members={view.members} clues={rd.clues} mySeat={view.you.seat} /></div>}
      {rd.chat && rd.chat.length > 0 && (
        <details className="panel ref o8"><summary>聊天紀錄（{rd.chat.length} 則）</summary>
          <div className="chat ref-body"><div className="msgs">{rd.chat.map((m) => (
            <div key={m.id} className={`bubble${m.seat === view.you.seat ? ' me' : ''}`}>{m.seat !== view.you.seat && <span className="n">{seatName(view.members, m.seat)}</span>}{m.text}</div>
          ))}</div></div>
        </details>
      )}
    </Stage>
  );
}
