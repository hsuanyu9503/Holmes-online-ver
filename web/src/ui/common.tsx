import { useEffect, useState, type ReactNode } from 'react';
import { encodeQr, qrToSvgPath } from '../lib/qr.ts';

export function Plaque({ children }: { children: ReactNode }) {
  return <div className="plaque">606 情報局<span className="sep" />{children}</div>;
}

export function Segmented<T extends string | number | null>({ value, options, onChange }: {
  value: T; options: { value: T; label: string; disabled?: boolean }[]; onChange: (v: T) => void;
}) {
  return (
    <div className="seg" role="group">
      {options.map((o) => (
        <button key={String(o.value)} type="button" aria-pressed={o.value === value} disabled={o.disabled} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function QrCode({ text }: { text: string }) {
  const { path, viewBox } = qrToSvgPath(encodeQr(text));
  return (
    <div className="qr" role="img" aria-label="邀請連結 QR Code">
      <svg viewBox={`0 0 ${viewBox} ${viewBox}`} shapeRendering="crispEdges"><path d={path} fill="#111" /></svg>
    </div>
  );
}

/** 畫面下方的短暫提示。 */
export function useToast() {
  const [toast, setToast] = useState<{ text: string; ok?: boolean; id: number } | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);
  const node = toast ? <div className={`toast${toast.ok ? ' ok' : ''}`} role="status">{toast.text}</div> : null;
  return { node, show: (text: string, ok = false) => setToast({ text, ok, id: Date.now() }) };
}

export function Sheet({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">{children}</div>
    </div>
  );
}

/** 每秒更新一次的「現在時間」（以伺服器時間為準）。 */
export function useNow(serverNow: () => number, active = true) {
  const [now, setNow] = useState(serverNow());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(serverNow()), 500);
    return () => clearInterval(t);
  }, [serverNow, active]);
  return now;
}
