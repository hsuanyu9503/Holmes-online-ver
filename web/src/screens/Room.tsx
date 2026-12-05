import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { Command, Settings, View } from '../../../packages/game-core/src/index.ts';
import { ApiError, joinRoom, loadRoomDecks, rememberedName, requestReclaim, roomInfo, type RoomInfo } from '../net/api.ts';
import { RoomConnection } from '../net/room-connection.ts';
import { DECK_SOURCE_NAME, HOST_MODE_NAME, MODE_NAME, discussionText, errorText } from '../net/messages.ts';
import { Plaque, QrCode, Sheet, useNow, useToast } from '../ui/common.tsx';
import { ShareSheet } from '../ui/ShareSheet.tsx';
import { SettingsForm, useDeckAccess } from '../ui/SettingsForm.tsx';
import { navigate } from '../router.ts';
import { InGame } from '../game/InGame.tsx';
import { RulesButton } from '../game/Rules.tsx';
import { SoundToggle } from '../game/turn-alert.tsx';

const FORCE_START_AFTER = 30_000;

export function Room({ code }: { code: string }) {
  const [info, setInfo] = useState<RoomInfo | 'missing' | null>(null);
  const conn = useMemo(() => new RoomConnection(code), [code]);
  const snap = useSyncExternalStore(conn.subscribe, conn.getSnapshot);
  const toast = useToast();

  useEffect(() => {
    let alive = true;
    roomInfo(code)
      .then((i) => { if (alive) { setInfo(i); void conn.start(); } })
      .catch(() => { if (alive) setInfo('missing'); });
    return () => { alive = false; conn.stop(); };
  }, [code, conn]);

  const send = useCallback(async (cmd: Command, okText?: string) => {
    const r = await conn.send(cmd);
    if (!r.ok) toast.show(errorText(r.error));
    else if (okText) toast.show(okText, true);
    return r.ok;
  }, [conn, toast]);

  if (info === 'missing') return <Message title="找不到這個房間" text={`房號 ${code} 不存在，或房間已經關閉。`} />;
  if (snap.status === 'room_closed') return <Message title="房間已關閉" text="主控已關閉房間，或房間閒置太久。" />;
  const view = snap.view;
  if (!view) return <div className="screen center"><Plaque>連線中</Plaque><div className="dots"><i /><i /><i /></div></div>;

  const connBadge = <div className={`conn${snap.status === 'open' ? '' : ' off'}`}>{snap.status === 'open' ? '已連線' : '重新連線中…'}</div>;

  if (view.you.status === 'outsider') {
    return <>{connBadge}<JoinPanel code={code} view={view} mode={info?.mode} />{toast.node}</>;
  }
  return (
    <>
      {connBadge}
      <div className="corner-bar"><RulesButton />{view.phase !== 'lobby' && <SoundToggle />}</div>
      {view.phase === 'lobby'
        ? <Lobby view={view} send={send} serverNow={conn.serverNow.bind(conn)} toast={toast.show} />
        : <InGame view={view} send={send} serverNow={conn.serverNow.bind(conn)} conn={conn} signals={snap.signals} />}
      <ReclaimRequests view={view} send={send} />
      {view.you.isHost && <HostToolbar view={view} send={send} />}
      {toast.node}
    </>
  );
}

function Message({ title, text }: { title: string; text: string }) {
  return (
    <div className="screen center">
      <Plaque>{title}</Plaque>
      <p>{text}</p>
      <button type="button" className="btn-gold" onClick={() => navigate('/')}>回到首頁</button>
    </div>
  );
}

// ───────── 加入 ─────────

function JoinPanel({ code, view, mode }: { code: string; view: View; mode?: Settings['mode'] }) {
  const [name, setName] = useState(rememberedName());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [nameTaken, setNameTaken] = useState(false);
  const [reclaimSent, setReclaimSent] = useState(false);
  const seatsTaken = view.members.filter((m) => m.seat !== null).length;
  const valid = [...name.trim()].length >= 1 && [...name.trim()].length <= 24;

  const join = async () => {
    setBusy(true); setError(''); setNameTaken(false);
    try { await joinRoom(code, name.trim()); }
    catch (e) {
      const c = e instanceof ApiError ? e.code : 'NETWORK';
      setError(errorText(c));
      setNameTaken(c === 'NAME_TAKEN');
    } finally { setBusy(false); }
  };
  const reclaim = async () => {
    setBusy(true); setError('');
    try { await requestReclaim(code, name.trim()); setReclaimSent(true); }
    catch (e) { setError(errorText(e instanceof ApiError ? e.code : 'NETWORK')); }
    finally { setBusy(false); }
  };

  return (
    <div className="screen">
      <Plaque>加入房間</Plaque>
      <div className="panel">
        <div className="code6">{code}</div>
        <div className="summary">
          {mode && <span>{MODE_NAME[mode]}</span>}
          <span>{seatsTaken} / 8 人</span>
          <span>{view.phase === 'lobby' ? '等待開始' : '遊戲進行中（加入後下一輪開始玩）'}</span>
        </div>
        {reclaimSent ? (
          <div className="banner">已送出回座申請，等待主控核准（主控不在線時，其他玩家也可以核准）…</div>
        ) : (
          <>
            <label className="field"><span>你的暱稱（1–24 字）</span>
              <input className="input" maxLength={24} value={name} onChange={(e) => setName(e.target.value)} placeholder="例如：阿華" />
            </label>
            {error && <p className="error">{error}</p>}
            <button type="button" className="btn-gold btn-block" disabled={!valid || busy} onClick={join}>加入</button>
            {nameTaken && (
              <>
                <p className="hint">如果你換了手機或瀏覽器，原本就在這個房間，可以申請回到原座位。</p>
                <button type="button" className="btn-line btn-block" disabled={busy} onClick={reclaim}>申請回到「{name.trim()}」的座位</button>
              </>
            )}
          </>
        )}
      </div>
      <button type="button" className="btn-link" onClick={() => navigate('/')}>回到首頁</button>
    </div>
  );
}

// ───────── 等待區 ─────────

type Send = (cmd: Command, okText?: string) => Promise<boolean>;

function Lobby({ view, send, serverNow, toast }: { view: View; send: Send; serverNow: () => number; toast: (t: string, ok?: boolean) => void }) {
  const me = view.members.find((m) => m.id === view.you.id)!;
  const playing = view.members.filter((m) => m.status === 'playing');
  const allReady = playing.length >= 3 && playing.length <= 8 && playing.every((m) => m.ready);
  const forceAt = view.threePlayersSince !== null ? view.threePlayersSince + FORCE_START_AFTER : null;
  const now = useNow(serverNow, view.you.isHost && forceAt !== null && !allReady);
  const forceLeft = forceAt !== null ? Math.max(0, Math.ceil((forceAt - now) / 1000)) : null;
  const s = view.settings;

  const seats = Array.from({ length: 8 }, (_, i) => view.members.find((m) => m.seat === i + 1) ?? null);
  const hostOnly = view.members.find((m) => m.status === 'host_only');

  return (
    <div className="screen mid">
      <Plaque>等待區</Plaque>
      <div className="summary">
        <span>{MODE_NAME[s.mode]}</span><span>{HOST_MODE_NAME[s.hostMode]}</span><span>討論 {discussionText(s.discussionSeconds)}</span>
        {s.deckSource && s.deckSource !== 'builtin' && <span>{DECK_SOURCE_NAME[s.deckSource]}</span>}
      </div>


      <div className="stage">
      <div className="col">
      <div className="panel o1">
        <h3>座位（{playing.length} / 8）</h3>
        <div className="seats">
          {seats.map((m, i) => m ? (
            <div key={i} className={`seat${m.online ? '' : ' off'}${m.id === view.you.id ? ' me' : ''}`}>
              <span className="no">{i + 1}</span>
              <span className="nm">{m.name}{m.id === view.you.id && <span className="hint">（你）</span>}</span>
              <span className="tags">
                {m.isHost && <span className="tag host">主控</span>}
                {m.status === 'waiting' ? <span className="tag wait">等待</span> : m.ready ? <span className="tag ok">已準備</span> : <span className="tag wait">未準備</span>}
              </span>
            </div>
          ) : null)}
          {seats.some((m) => !m) && <div className="seat empty">還有 {seats.filter((m) => !m).length} 個空位</div>}
        </div>
        {hostOnly && <p className="hint">主控：{hostOnly.name}（只主持，不參與遊戲）</p>}
      </div>

      {me.status === 'playing' && (
        <button type="button" className={`${me.ready ? 'btn-line' : 'btn-gold'} btn-block o2`}
          onClick={() => send({ type: 'setReady', ready: !me.ready })}>{me.ready ? '取消準備' : '準備好了'}</button>
      )}
      {me.status === 'waiting' && <div className="banner o2">座位已滿或遊戲已開始，你會在下一輪加入遊戲。</div>}
      </div>
      <div className="col">
      {view.you.isHost && (
        <div className="panel o3">
          <h3>開始遊戲</h3>
          {allReady ? (
            <button type="button" className="btn-gold btn-block" onClick={() => send({ type: 'startRound' })}>開始任務</button>
          ) : (
            <>
              <p className="hint">需要 3–8 名玩家，且全員按下準備。</p>
              {playing.length >= 3 && forceLeft !== null && (
                <button type="button" className="btn-line btn-block" disabled={forceLeft > 0}
                  onClick={() => { if (confirm('未準備的人會轉為等待，下一輪才加入。確定強制開始？')) void send({ type: 'forceStart' }); }}>
                  {forceLeft > 0 ? `強制開始（${forceLeft} 秒後可用）` : '強制開始'}
                </button>
              )}
            </>
          )}
        </div>
      )}

      {view.you.isHost && <div className="o4"><HostExtras view={view} send={send} toast={toast} /></div>}
      <div className="o5"><ShareSheet code={view.code} onToast={toast} /></div>
      </div>
      </div>
    </div>
  );
}

// ───────── 主控額外功能：自訂題組重新帶入、現場模式公共螢幕（v1.2） ─────────

function HostExtras({ view, send, toast }: { view: View; send: Send; toast: (t: string, ok?: boolean) => void }) {
  const [screen, setScreen] = useState(false);
  const cd = view.customDecks;
  const usingCustom = view.settings.deckSource && view.settings.deckSource !== 'builtin';
  const onsite = view.settings.mode === 'onsite';
  if (!usingCustom && !onsite) return null;
  return (
    <div className="panel">
      {usingCustom && (
        <>
          <h3>自訂題組</h3>
          <p className="hint">{cd ? `已帶入 ${cd.owner ?? ''} 的 ${cd.count} 組：${cd.titles.slice(0, 6).join('、')}${cd.count > 6 ? '…' : ''}` : '尚未帶入題組'}</p>
          <button type="button" className="btn-line btn-block" onClick={async () => {
            try { await loadRoomDecks(view.code); toast('已帶入最新題組', true); }
            catch (e) { toast(errorText(e instanceof ApiError ? e.code : 'NETWORK')); }
          }}>重新帶入最新題組</button>
        </>
      )}
      {onsite && (
        <>
          <h3>公共螢幕</h3>
          <p className="hint">用一台平板或電視當大家共看的大螢幕，顯示情報卡、輪到誰與倒數，看不到任何秘密。</p>
          <button type="button" className="btn-line btn-block" onClick={() => { if (!view.screenKey) void send({ type: 'rotateScreenKey' }); setScreen(true); }}>📺 開啟公共螢幕</button>
        </>
      )}
      {screen && <ScreenSheet view={view} send={send} onClose={() => setScreen(false)} toast={toast} />}
    </div>
  );
}

function ScreenSheet({ view, send, onClose, toast }: { view: View; send: Send; onClose: () => void; toast: (t: string, ok?: boolean) => void }) {
  const url = view.screenKey ? `${location.origin}/r/${view.code}/screen?k=${view.screenKey}` : '';
  return (
    <Sheet onClose={onClose}>
      <h3 style={{ margin: 0, color: 'var(--gold-hi)' }}>公共螢幕</h3>
      <p className="hint">用平板或電視掃描 QR Code，或在大螢幕的瀏覽器開啟連結。建議橫放並全螢幕。</p>
      {url ? <div className="qr-box"><QrCode text={url} /></div> : <div className="dots"><i /><i /><i /></div>}
      {url && <input className="input" readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label="公共螢幕連結" />}
      <div className="row">
        <button type="button" className="btn-line" disabled={!url} onClick={async () => {
          try { await navigator.clipboard.writeText(url); toast('已複製連結', true); } catch { toast('無法複製，請手動選取'); }
        }}>複製連結</button>
        <button type="button" className="btn-line" onClick={() => { if (confirm('重新產生後，舊的公共螢幕連結會立即失效。確定？')) void send({ type: 'rotateScreenKey' }, '已重新產生'); }}>重新產生</button>
      </div>
      <button type="button" className="btn-link" onClick={onClose}>關閉</button>
    </Sheet>
  );
}

// ───────── 回座申請（所有畫面都顯示，給主控；主控離線時給在線玩家） ─────────

function ReclaimRequests({ view, send }: { view: View; send: Send }) {
  const seats = view.pendingReclaims ?? [];
  if (!seats.length) return null;
  return (
    <div className="reclaim-pop" role="alert">
      {seats.map((seat) => {
        const name = view.members.find((m) => m.seat === seat)?.name ?? '';
        return (
          <div key={seat} className="reclaim-item">
            <div>
              <b>有人申請回到 {seat} 號座位（{name}）</b>
              <small>{view.you.isHost ? '確認是本人換了裝置再核准。' : '主控不在線，由你代為核准。確認是本人再按。'}</small>
            </div>
            <button type="button" className="btn-gold" onClick={() => send({ type: 'approveSeatReclaim', seat }, '已核准回座')}>核准</button>
          </div>
        );
      })}
    </div>
  );
}

// ───────── 主控工具列 ─────────

function HostToolbar({ view, send }: { view: View; send: Send }) {
  const [sheet, setSheet] = useState<null | 'settings' | 'transfer' | 'remove'>(null);
  const others = view.members.filter((m) => m.id !== view.you.id);
  const inLobby = view.phase === 'lobby';
  const rd = view.round;
  const current = view.phase === 'clue' ? rd?.clue?.currentSeat ?? null : null;
  const canRoll = view.phase === 'identity' && view.settings.hostMode === 'manual' && !!rd && rd.seats.every((s) => rd.identity?.confirmedSeats.includes(s));
  const skip = () => {
    if (current === null) return;
    const who = view.members.find((m) => m.seat === current)?.name ?? '';
    if (confirm(`確定略過 ${current} 號 ${who} 的線索？`)) void send({ type: 'skipClue' }, '已略過');
  };
  const closeRoom = () => { if (confirm('確定要關閉房間？所有人都會回到首頁。')) void send({ type: 'closeRoom' }); };
  const ph = view.phase;
  const disc = ph === 'discussion' ? rd?.discussion : undefined;
  const voting = ph === 'vote_1' || ph === 'vote_2';
  const finishVote = () => {
    const v = rd?.vote;
    if (confirm(`目前已投 ${v?.cast ?? 0}／${v?.expected ?? 0}，確定提前結束投票？將以已投的選票計票。`)) void send({ type: 'finishVote' });
  };
  const endDiscussion = () => { if (confirm('確定結束討論、進入投票？')) void send({ type: 'controlDiscussion', action: 'end' }); };
  const phaseActs = canRoll || current !== null || !!disc || ph === 'vote_pending' || voting || ph === 'answer';

  return (
    <>
      <div className="hostbar">
        <details>
          <summary>主控工具列</summary>
          <div className="acts">
            {phaseActs && (
              <div className="row">
                {canRoll && <button type="button" className="btn-gold" onClick={() => send({ type: 'rollDice' })}>擲骰</button>}
                {current !== null && <button type="button" className="btn-line" onClick={skip}>略過目前玩家（{current} 號）</button>}
                {disc && (disc.paused
                  ? <button type="button" className="btn-line" onClick={() => send({ type: 'controlDiscussion', action: 'resume' }, '已恢復討論')}>恢復討論</button>
                  : <button type="button" className="btn-line" onClick={() => send({ type: 'controlDiscussion', action: 'pause' }, '已暫停討論')}>暫停討論</button>)}
                {disc && <button type="button" className="btn-gold" onClick={endDiscussion}>結束討論</button>}
                {ph === 'vote_pending' && <button type="button" className="btn-gold" onClick={() => send({ type: 'startVote' })}>開始投票</button>}
                {voting && <button type="button" className="btn-line" onClick={finishVote}>提前結束投票</button>}
                {ph === 'answer' && <button type="button" className="btn-gold" onClick={() => send({ type: 'nextRound' })}>下一輪</button>}
              </div>
            )}
            <div className="row">
              {inLobby && <button type="button" className="btn-line" onClick={() => setSheet('settings')}>修改設定</button>}
              {inLobby && <button type="button" className="btn-line" disabled={others.length === 0} onClick={() => setSheet('remove')}>移除玩家</button>}
              <button type="button" className="btn-line" disabled={!others.some((m) => m.online)} onClick={() => setSheet('transfer')}>移交主控</button>
              <button type="button" className="btn-line btn-danger" onClick={closeRoom}>關閉房間</button>
            </div>
          </div>
        </details>
      </div>
      {sheet === 'settings' && <SettingsSheet view={view} send={send} onClose={() => setSheet(null)} />}
      {sheet && sheet !== 'settings' && (
        <Sheet onClose={() => setSheet(null)}>
          <h3 style={{ margin: 0, color: 'var(--gold-hi)' }}>{sheet === 'transfer' ? '移交主控給…' : '移除玩家'}</h3>
          {others.filter((m) => sheet === 'remove' || m.online).map((m) => (
            <button key={m.id} type="button" className={`btn-line btn-block${sheet === 'remove' ? ' btn-danger' : ''}`}
              onClick={async () => {
                const ok = sheet === 'transfer'
                  ? await send({ type: 'transferHost', targetId: m.id }, `已將主控移交給 ${m.name}`)
                  : await send({ type: 'removePlayer', targetId: m.id }, `已移除 ${m.name}`);
                if (ok) setSheet(null);
              }}>
              {m.seat ?? '–'} 號　{m.name}
            </button>
          ))}
          <button type="button" className="btn-link" onClick={() => setSheet(null)}>取消</button>
        </Sheet>
      )}
    </>
  );
}

function SettingsSheet({ view, send, onClose }: { view: View; send: Send; onClose: () => void }) {
  const [settings, setSettings] = useState<Settings>(view.settings);
  const meSeat = view.members.find((m) => m.id === view.you.id)?.seat ?? null;
  const [hostPlays, setHostPlays] = useState(meSeat !== null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const decks = useDeckAccess();
  const save = async () => {
    setBusy(true); setError('');
    try {
      // 改用自訂題組：先把帳號裡的題組帶入房間
      if (settings.deckSource && settings.deckSource !== 'builtin' && (settings.deckSource !== view.settings.deckSource || !view.customDecks)) {
        await loadRoomDecks(view.code);
      }
      if (await send({ type: 'updateSettings', settings, hostPlays }, '設定已更新')) onClose();
    } catch (e) {
      setError(errorText(e instanceof ApiError ? e.code : 'NETWORK'));
    } finally { setBusy(false); }
  };
  return (
    <Sheet onClose={onClose}>
      <h3 style={{ margin: 0, color: 'var(--gold-hi)' }}>修改設定</h3>
      <SettingsForm value={settings} onChange={setSettings} hostPlays={hostPlays} onHostPlays={setHostPlays} decks={decks} />
      {error && <p className="error" role="alert">{error}</p>}
      <button type="button" className="btn-gold btn-block" disabled={busy} onClick={save}>儲存</button>
      <button type="button" className="btn-link" onClick={onClose}>取消</button>
    </Sheet>
  );
}
