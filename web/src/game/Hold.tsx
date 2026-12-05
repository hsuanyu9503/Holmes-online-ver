// 按住才顯示（設計系統 HoldReveal、FlipCard 元件）：按下顯示，放開、手指滑出或切到背景就蓋回。
import { useEffect, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react';

export function useHold(onFirstReveal?: () => void) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const off = () => setOn(false);
    document.addEventListener('visibilitychange', off);
    window.addEventListener('blur', off);
    window.addEventListener('pointerup', off);
    return () => { document.removeEventListener('visibilitychange', off); window.removeEventListener('blur', off); window.removeEventListener('pointerup', off); };
  }, []);
  const show = () => { setOn(true); onFirstReveal?.(); };
  const hide = () => setOn(false);
  const props = {
    onPointerDown: (e: PointerEvent) => { e.preventDefault(); show(); },
    onPointerUp: hide,
    onPointerLeave: hide,
    onPointerCancel: hide,
    onContextMenu: (e: MouseEvent) => e.preventDefault(),
    onKeyDown: (e: KeyboardEvent) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); show(); } },
    onKeyUp: (e: KeyboardEvent) => { if (e.key === ' ' || e.key === 'Enter') hide(); },
    onBlur: hide,
  };
  return { on, props };
}

/** 身分卡：按住翻面看角色，放開蓋回。 */
export function IdentityCard({ img, alt, onReveal }: { img: string; alt: string; onReveal?: () => void }) {
  const { on, props } = useHold(onReveal);
  return (
    <button type="button" className={`flipcard${on ? ' flipped' : ''}`} aria-label="按住查看身分卡" aria-pressed={on} {...props}>
      <div className="inner">
        <div className="face back"><img src="/img/card-back.webp" alt="身分卡背面" draggable={false} /></div>
        <div className="face front"><img src={img} alt={on ? alt : ''} draggable={false} /></div>
      </div>
    </button>
  );
}

/** 遮住的秘密框：size=big（擲骰畫面）或 slim（線索畫面）。 */
export function HoldBox({ size, label, children }: { size: 'big' | 'slim'; label: string; children: ReactNode }) {
  const { on, props } = useHold();
  return (
    <button type="button" className={`hold ${size}${on ? ' on' : ''}`} aria-label={label} aria-pressed={on} {...props}>
      <div className="cover">按住查看{label.replace('按住查看', '')}<small>放開即自動蓋回</small></div>
      <div className="secret">{on && children}</div>
    </button>
  );
}
