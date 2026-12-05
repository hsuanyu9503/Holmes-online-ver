// 輪到你提示（設計系統 TurnAlert）：音效（可靜音，記住選擇）＋畫面邊框光暈＋上方滑入橫幅＋分頁標題閃爍＋Android 震動。
import { useEffect, useState, useSyncExternalStore } from 'react';

const MUTE_KEY = '606.mute';
const muteListeners = new Set<() => void>();
let muted = (() => { try { return localStorage.getItem(MUTE_KEY) === '1'; } catch { return false; } })();

export function setMuted(v: boolean) {
  muted = v;
  try { localStorage.setItem(MUTE_KEY, v ? '1' : '0'); } catch { /* 無痕模式 */ }
  for (const fn of muteListeners) fn();
}
export function useMuted() {
  return useSyncExternalStore((fn) => { muteListeners.add(fn); return () => { muteListeners.delete(fn); }; }, () => muted);
}

// 瀏覽器要求使用者先互動才能出聲：第一次點畫面時建立並解鎖 AudioContext。
let audio: AudioContext | null = null;
function unlock() {
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') void audio.resume();
  } catch { /* 不支援 */ }
}
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock);
}

/** 兩聲上揚的鈴聲（不需要音檔）。 */
export function playChime() {
  if (muted || !audio || audio.state !== 'running') return;
  const t0 = audio.currentTime;
  for (const [i, freq] of [[0, 880], [1, 1318.5]] as const) {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    const t = t0 + i * 0.16;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    osc.connect(gain).connect(audio.destination);
    osc.start(t);
    osc.stop(t + 0.55);
  }
}

/** active 由 false 變 true 時觸發一次提示；key 不同（換輪）時可再次觸發。 */
export function useTurnAlert(active: boolean, key: string, text = '輪到你了') {
  const [banner, setBanner] = useState(false);

  useEffect(() => {
    if (!active) { setBanner(false); return; }
    playChime();
    try { navigator.vibrate?.([180, 90, 180]); } catch { /* iPhone 不支援 */ }
    setBanner(true);
    const t = setTimeout(() => setBanner(false), 2800);
    return () => clearTimeout(t);
  }, [active, key]);

  // 分頁標題閃爍（只在輪到你時）
  useEffect(() => {
    if (!active) return;
    const base = document.title;
    let flip = false;
    const t = setInterval(() => { flip = !flip; document.title = flip ? '【輪到你了】606 情報局' : base; }, 1000);
    return () => { clearInterval(t); document.title = base; };
  }, [active]);

  if (!active) return null;
  return <>
    <div className="turn-glow" aria-hidden="true" />
    {banner && <div className="turn-banner" role="alert">{text}</div>}
  </>;
}

export function SoundToggle() {
  const m = useMuted();
  return <button type="button" className="corner-btn" onClick={() => setMuted(!m)} aria-pressed={!m}>{m ? '🔕 音效關' : '🔔 音效開'}</button>;
}
