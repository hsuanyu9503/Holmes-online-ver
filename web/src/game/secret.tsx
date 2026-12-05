// 按住才顯示的秘密內容：情報員看到代號，臥底看到「機密代號不對你公開」，兩者版面相同。
import type { View } from '../../../packages/game-core/src/index.ts';

export function SecretContent({ view, compact }: { view: View; compact?: boolean }) {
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
