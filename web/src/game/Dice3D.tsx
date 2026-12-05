// 3D 擬真雙骰（設計系統 Dice 元件）：藍 d8（1–8）、紅 d6（1–6）。
// 伺服器在擲骰 3 秒後才送出點數：沒有點數時在空中翻滾，收到點數後落地並停在結果面。
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

const P = 35.264;
/** 每個點數朝向正面所需的 [rotateY, rotateX] */
const D8: Record<number, [number, number]> = { 1: [45, P], 3: [135, P], 5: [225, P], 7: [315, P], 8: [225, -P], 6: [315, -P], 4: [45, -P], 2: [135, -P] };
const D6: Record<number, [number, number]> = { 1: [0, 0], 2: [90, 0], 3: [0, 90], 4: [0, -90], 5: [-90, 0], 6: [180, 0] };
const PIPS: Record<number, number[]> = { 1: [5], 2: [3, 7], 3: [3, 5, 7], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };

function D8Faces() {
  return <>{Object.entries(D8).map(([v, [t, p]]) => {
    const rt = (t * Math.PI) / 180, rp = (p * Math.PI) / 180;
    const nx = Math.sin(rt) * Math.cos(rp), ny = -Math.sin(rp), nz = Math.cos(rt) * Math.cos(rp);
    const d = nx * -0.45 + ny * -0.75 + nz * 0.48;
    return (
      <div key={v} className={`f ${p > 0 ? 'up' : 'dn'}`}
        style={{ filter: `brightness(${(0.86 + 0.38 * Math.max(0, d)).toFixed(2)})`, transform: `rotateY(${t}deg) rotateX(${p}deg) translateZ(34.3px)` }}>
        <span>{v}</span>
      </div>
    );
  })}</>;
}

function D6Faces() {
  return <>
    <div className="core" />
    {Object.entries(D6).map(([v, [t, p]]) => (
      <div key={v} className="f" style={{ transform: `rotateY(${t}deg) rotateX(${p}deg) translateZ(36px)` }}>
        {Array.from({ length: 9 }, (_, i) => (
          <span key={i} className={PIPS[Number(v)].includes(i + 1) ? 'pip' : ''} style={{ gridArea: `${Math.ceil((i + 1) / 3)} / ${(i % 3) + 1}` }} />
        ))}
      </div>
    ))}
  </>;
}

function Die({ kind, value, instant }: { kind: 'd8' | 'd6'; value: number | null; instant: boolean }) {
  const body = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'spinning' | 'landing' | 'still'>(value === null ? 'spinning' : 'still');
  const map = kind === 'd8' ? D8 : D6;
  const target = value !== null ? `rotateX(${-map[value][1] + 720}deg) rotateY(${-map[value][0] + (kind === 'd8' ? 1080 : 720)}deg)` : '';

  useLayoutEffect(() => {
    if (value === null) { setState('spinning'); return; }
    const el = body.current;
    if (!el) return;
    if (instant || state === 'still') { el.style.transform = target; setState('still'); return; }
    // 從翻滾切換到落地：先回到起點，下一格畫面再轉到結果面（帶過渡）
    el.style.transform = 'rotateX(0deg) rotateY(0deg)';
    setState('landing');
    const raf = requestAnimationFrame(() => requestAnimationFrame(() => { el.style.transform = target; }));
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <div className={`die3d ${kind} ${state}`} aria-hidden="true">
      <div className="toss"><div className="tilt"><div className="body" ref={body}>{kind === 'd8' ? <D8Faces /> : <D6Faces />}</div></div></div>
      <div className="shadow" />
    </div>
  );
}

/** dice 為 null 時翻滾；有值時落地。instant：進入畫面時已經有點數（例如重新整理），直接顯示結果。 */
export function Dice3D({ dice }: { dice: { d1: number; d2: number } | null }) {
  const [instant] = useState(dice !== null);
  const [shown, setShown] = useState(dice !== null);
  useEffect(() => {
    if (!dice) { setShown(false); return; }
    if (instant) { setShown(true); return; }
    const t = setTimeout(() => setShown(true), 1000);
    return () => clearTimeout(t);
  }, [dice, instant]);
  return (
    <div>
      <div className="dice3d">
        <Die kind="d8" value={dice?.d1 ?? null} instant={instant} />
        <Die kind="d6" value={dice?.d2 ?? null} instant={instant} />
      </div>
      <div className="dice-result" aria-live="polite">{dice && shown ? `藍骰 ${dice.d1} · 紅骰 ${dice.d2}` : '擲骰中…'}</div>
    </div>
  );
}

export function MiniDice({ dice }: { dice: { d1: number; d2: number } }) {
  return <span className="mini-dice" aria-label={`藍骰 ${dice.d1}、紅骰 ${dice.d2}`}><i className="b">{dice.d1}</i><i className="r">{dice.d2}</i></span>;
}
