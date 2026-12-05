// 語音模式（P4）：加入 LiveKit 語音房、開關麥、按住說話、說話指示、快捷訊號、無麥克風。
// 發言權完全由伺服器決定：瀏覽器只拿到「只能聽」的 token，伺服器依遊戲狀態即時開放或收回。
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { QuickSignal, View } from '../../../packages/game-core/src/index.ts';
import { VOICE_PHASES } from '../../../packages/game-core/src/index.ts';
import type { RoomConnection } from '../net/room-connection.ts';
import { seatName } from './parts.tsx';

/** LiveKit 瀏覽器 SDK（版本固定，已在 P4-spike 實機驗證） */
export const LIVEKIT_SDK = 'https://cdn.jsdelivr.net/npm/livekit-client@2.22.3/+esm';

export const SIGNALS: { id: QuickSignal; text: string }[] = [
  { id: 'cant_hear', text: '聽不到' },
  { id: 'mic_problem', text: '麥克風有問題' },
  { id: 'say_again', text: '請再說一次' },
  { id: 'brb', text: '我先離開一下' },
];
export const signalText = (id: string) => SIGNALS.find((s) => s.id === id)?.text ?? id;

const ERRORS: Record<string, string> = {
  VOICE_NOT_CONFIGURED: '伺服器尚未設定語音服務',
  VOICE_CLOSED: '目前不是語音時間',
  VOICE_QUOTA: '本月免費語音額度快用完了，請改用文字或現場模式',
  NOT_MEMBER: '你不在這個房間',
  OFFLINE: '連線中斷，請稍後再試',
  TIMEOUT: '伺服器沒有回應，請再試一次',
  SDK: '語音元件載入失敗，請檢查網路後再試',
  MIC_DENIED: '沒有麥克風權限，已改為「只聽」。若要發言，請在瀏覽器網址列允許麥克風，再取消勾選「我沒有麥克風」',
  MIC_MISSING: '找不到可用的麥克風，已改為「只聽」',
};
export const voiceError = (code: string) => ERRORS[code] ?? `語音連線失敗（${code}）`;

export type VoiceState = 'idle' | 'joining' | 'connected' | 'error';

export interface VoiceApi {
  state: VoiceState;
  error: string | null;
  canPublish: boolean;
  micOn: boolean;
  /** 正在說話的座位 */
  speaking: Set<number>;
  /** 已在語音房裡的座位 */
  present: Set<number>;
  audioBlocked: boolean;
  usage: { used: number; limit: number } | null;
  join: () => Promise<void>;
  leave: () => Promise<void>;
  setMic: (on: boolean) => Promise<void>;
  /** 按了「開始說」：一拿到發言權就自動開麥 */
  wantMic: () => void;
  cancelWant: () => void;
  unlockAudio: () => void;
}

const VoiceCtx = createContext<VoiceApi | null>(null);
export const useVoiceApi = () => useContext(VoiceCtx);

const seatOf = (identity: string) => { const m = /^seat-(\d)$/.exec(identity); return m ? Number(m[1]) : null; };

export function VoiceProvider({ conn, view, send, children }: { conn: RoomConnection; view: View; send: (cmd: any, okText?: string) => Promise<boolean>; children: ReactNode }) {
  const open = view.settings.mode === 'voice' && VOICE_PHASES.includes(view.phase);
  const [state, setState] = useState<VoiceState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [canPublish, setCanPublish] = useState(false);
  const [micOn, setMicOn] = useState(false);
  const [speaking, setSpeaking] = useState<Set<number>>(new Set());
  const [present, setPresent] = useState<Set<number>>(new Set());
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [usage, setUsage] = useState<{ used: number; limit: number } | null>(null);
  const room = useRef<any>(null);
  const lk = useRef<any>(null);
  const autoMic = useRef(false);
  const audios = useRef<HTMLDivElement | null>(null);
  const roomKey = useRef<string | null>(null);
  const sendRef = useRef(send); sendRef.current = send;
  const inRoundRef = useRef(false); inRoundRef.current = view.you.role !== undefined;

  const refreshPresent = useCallback(() => {
    const r = room.current;
    if (!r) return setPresent(new Set());
    const seats = [...r.remoteParticipants.values()].map((p: any) => seatOf(p.identity)).filter((x: number | null): x is number => x !== null);
    const me = seatOf(r.localParticipant?.identity ?? '');
    if (me !== null) seats.push(me);
    setPresent(new Set(seats));
  }, []);

  const micEnabled = useCallback(() => {
    const r = room.current, L = lk.current;
    if (!r || !L) return false;
    const pub = r.localParticipant.getTrackPublication(L.Track.Source.Microphone);
    return !!pub && !pub.isMuted && !!pub.track;
  }, []);

  const setMic = useCallback(async (on: boolean) => {
    const r = room.current;
    if (!r) return;
    if (on && !r.localParticipant.permissions?.canPublish) return;
    try {
      await r.startAudio?.().catch(() => undefined);
      await r.localParticipant.setMicrophoneEnabled(on);
      setMicOn(on);
      setError(null);
    } catch (e: any) {
      setMicOn(false);
      // 拒絕麥克風權限或沒有麥克風：自動改為「只聽」（輪到時自動略過）
      if (e?.name === 'NotAllowedError' || e?.name === 'NotFoundError' || e?.name === 'NotReadableError') {
        setError(voiceError(e.name === 'NotAllowedError' ? 'MIC_DENIED' : 'MIC_MISSING'));
        if (inRoundRef.current) void sendRef.current({ type: 'setNoMic', noMic: true });
      } else {
        setError(voiceError(String(e?.message ?? e)));
      }
    }
  }, []);

  const cleanup = useCallback(() => {
    room.current?.removeAllListeners?.();
    room.current = null;
    roomKey.current = null;
    audios.current?.replaceChildren();
    setCanPublish(false); setMicOn(false); setSpeaking(new Set()); setPresent(new Set()); setAudioBlocked(false);
  }, []);

  const leave = useCallback(async () => {
    const r = room.current;
    cleanup();
    setState('idle');
    if (r) {
      try { await r.disconnect(); } catch { /* 已斷線 */ }
      void conn.voice('left');
    }
  }, [cleanup, conn]);

  const join = useCallback(async () => {
    if (room.current || state === 'joining') return;
    setState('joining'); setError(null);
    const res = await conn.voice('token');
    if (!res.ok) { setState('error'); setError(voiceError(res.error ?? 'UNKNOWN')); return; }
    setUsage({ used: res.usedMinutes, limit: res.limitMinutes });
    try {
      lk.current ??= await import(/* @vite-ignore */ LIVEKIT_SDK);
    } catch { setState('error'); setError(voiceError('SDK')); return; }
    const L = lk.current;
    const r = new L.Room({ adaptiveStream: false, dynacast: false });
    room.current = r;
    const E = L.RoomEvent;
    r.on(E.ParticipantPermissionsChanged, (_prev: any, p: any) => {
      if (p !== r.localParticipant) return;
      const can = !!p.permissions?.canPublish;
      setCanPublish(can);
      if (!can) setMicOn(false);
      if (can && autoMic.current) { autoMic.current = false; void setMic(true); }
    })
      .on(E.TrackSubscribed, (track: any) => {
        if (track.kind !== 'audio') return;
        const el = track.attach();
        audios.current?.appendChild(el);
      })
      .on(E.TrackUnsubscribed, (track: any) => { for (const el of track.detach()) el.remove(); })
      .on(E.ActiveSpeakersChanged, (list: any[]) => setSpeaking(new Set(list.map((p) => seatOf(p.identity)).filter((x): x is number => x !== null))))
      .on(E.ParticipantConnected, refreshPresent)
      .on(E.ParticipantDisconnected, refreshPresent)
      .on(E.LocalTrackUnpublished, () => setMicOn(false))
      .on(E.TrackMuted, () => setMicOn(micEnabled()))
      .on(E.TrackUnmuted, () => setMicOn(micEnabled()))
      .on(E.AudioPlaybackStatusChanged, () => setAudioBlocked(!r.canPlaybackAudio))
      .on(E.Disconnected, (reason: number) => {
        if (room.current !== r) return;
        cleanup();
        setState('idle');
        // 同一身分在另一個分頁加入語音（LiveKit 踢掉舊連線）：不要回報離開，避免伺服器以為這個座位不在語音房
        const dup = L.DisconnectReason && reason === L.DisconnectReason.DUPLICATE_IDENTITY;
        if (dup) setError('你在另一個分頁或裝置加入了語音，這裡已中斷。');
        else void conn.voice('left');
      });
    try {
      await r.connect(res.url, res.token, { autoSubscribe: true });
      roomKey.current = `${view.roomId}-r${view.round?.number}`;
      await r.startAudio?.().catch(() => undefined);
      setAudioBlocked(r.canPlaybackAudio === false);
      setState('connected');
      refreshPresent();
      // 回報已連上：伺服器依現在狀態開放或不開放發言權
      await conn.voice('joined');
    } catch (e: any) {
      cleanup();
      setState('error');
      setError(voiceError(String(e?.message ?? e)));
    }
  }, [cleanup, conn, micEnabled, refreshPresent, setMic, state, view.roomId, view.round?.number]);

  // 語音時間結束（進入投票、換輪）就離開
  const wantRoom = open ? `${view.roomId}-r${view.round?.number}` : null;
  useEffect(() => {
    if (room.current && roomKey.current && roomKey.current !== wantRoom) void leave();
    if (!open && state === 'error') { setState('idle'); setError(null); }
  }, [wantRoom, open, leave, state]);

  // 離開頁面時斷線
  useEffect(() => () => { try { room.current?.disconnect(); } catch { /* */ } }, []);

  const api: VoiceApi = {
    state, error, canPublish, micOn, speaking, present, audioBlocked, usage,
    join, leave, setMic,
    wantMic: () => { autoMic.current = true; if (room.current?.localParticipant.permissions?.canPublish) { autoMic.current = false; void setMic(true); } },
    cancelWant: () => { autoMic.current = false; },
    unlockAudio: () => { void room.current?.startAudio?.().then(() => setAudioBlocked(false)); },
  };
  return (
    <VoiceCtx.Provider value={api}>
      {children}
      <div ref={audios} hidden />
    </VoiceCtx.Provider>
  );
}

// ───────── 語音面板 ─────────

export function VoicePanel({ view, send, signals }: {
  view: View; send: (cmd: any, okText?: string) => Promise<boolean>; signals: { seat: number; signal: string; at: number }[];
}) {
  const v = useVoiceApi();
  const [ptt, setPtt] = useState(false);
  const me = view.members.find((m) => m.id === view.you.id);
  const noMic = me?.noMic ?? false;
  const inRound = view.you.role !== undefined;
  const discussion = view.phase === 'discussion';
  const paused = discussion && view.round?.discussion?.paused;
  const recent = signals.filter((s) => Date.now() - s.at < 6000).slice(-3);
  const [, tick] = useState(0);
  useEffect(() => { if (!recent.length) return; const t = setTimeout(() => tick((x) => x + 1), 6100); return () => clearTimeout(t); }, [recent.length, signals.length]);

  if (!v || view.settings.mode !== 'voice' || !VOICE_PHASES.includes(view.phase)) return null;
  const seats = view.round?.seats ?? [];
  const usageWarn = v.usage && v.usage.used >= v.usage.limit * 0.8;

  const pttDown = () => { if (!v.canPublish || v.micOn) return; setPtt(true); void v.setMic(true); };
  const pttUp = () => { if (!ptt) return; setPtt(false); void v.setMic(false); };

  return (
    <section className="voice-panel" aria-label="語音">
      {recent.map((s) => (
        <div key={s.at + s.signal} className="signal-pop" role="status">{seatName(view.members, s.seat)}：{signalText(s.signal)}</div>
      ))}

      {v.state !== 'connected' ? (
        <div className="voice-join">
          <button type="button" className="btn-gold btn-block" disabled={v.state === 'joining'} onClick={() => void v.join()}>
            {v.state === 'joining' ? '連線中…' : '🎧 點擊加入語音'}
          </button>
          {v.error && <p className="error" role="alert">{v.error}</p>}
          <p className="hint">加入後預設靜音；輪到你或自由討論時才能開麥。</p>
        </div>
      ) : (
        <>
          <div className="voice-row">
            <span className="live-dot" aria-hidden="true" />
            <b>語音中</b>
            <span className="hint">{paused ? '討論已暫停，全員靜音' : v.canPublish ? '你現在可以說話' : '你現在只能聽'}</span>
            <button type="button" className="btn-line btn-sm" onClick={() => void v.leave()}>離開</button>
          </div>
          <ul className="voice-seats">
            {seats.map((s) => (
              <li key={s} className={`${v.speaking.has(s) ? 'talking' : ''}${v.present.has(s) ? '' : ' away'}`}>
                <span>{seatName(view.members, s)}{s === view.you.seat ? '（你）' : ''}</span>
                {view.members.find((m) => m.seat === s)?.noMic && <small>只聽</small>}
              </li>
            ))}
          </ul>
          {inRound && !noMic && (
            <div className="voice-mic">
              <button type="button" className={`mic-btn${v.micOn ? ' on' : ''}`} disabled={!v.canPublish}
                aria-pressed={v.micOn} onClick={() => void v.setMic(!v.micOn)}>
                {v.micOn ? '🎙️ 麥克風開' : '🔇 麥克風關'}
              </button>
              {discussion && (
                <button type="button" className={`ptt-btn${ptt ? ' on' : ''}`} disabled={!v.canPublish || (v.micOn && !ptt)}
                  onPointerDown={(e) => { e.preventDefault(); pttDown(); }} onPointerUp={pttUp} onPointerLeave={pttUp} onPointerCancel={pttUp}
                  onContextMenu={(e) => e.preventDefault()}>
                  {ptt ? '說話中…' : '按住說話'}
                </button>
              )}
            </div>
          )}
          {v.audioBlocked && <button type="button" className="btn-line btn-block" onClick={v.unlockAudio}>🔈 點這裡播放聲音</button>}
          {v.error && <p className="error" role="alert">{v.error}</p>}
          {inRound && (
            <div className="signals" role="group" aria-label="快捷訊號">
              {SIGNALS.map((s) => <button key={s.id} type="button" className="chip-btn" onClick={() => send({ type: 'sendQuickSignal', signal: s.id }, '已送出')}>{s.text}</button>)}
            </div>
          )}
        </>
      )}

      {inRound && (
        <label className="nomic">
          <input type="checkbox" checked={noMic} onChange={(e) => send({ type: 'setNoMic', noMic: e.target.checked })} />
          我沒有麥克風（只聽；輪到我時自動略過）
        </label>
      )}
      {usageWarn && <p className="hint">本月語音已用約 {v.usage!.used}／{v.usage!.limit} 分鐘。</p>}
    </section>
  );
}
