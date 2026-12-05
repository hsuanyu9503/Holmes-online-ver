import { useState } from 'react';
import { QrCode } from './common.tsx';

const isMobile = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

export function inviteUrl(code: string) {
  return `${location.origin}/r/${code}`;
}

export function inviteText(code: string) {
  return `來玩 606 情報局！房號 ${code}，點連結加入：${inviteUrl(code)}`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

/** 邀請分享：房號、QR Code、用 LINE 傳送、系統分享選單、複製連結（設計系統 ShareSheet）。 */
export function ShareSheet({ code, onToast }: { code: string; onToast: (text: string, ok?: boolean) => void }) {
  const [showQr, setShowQr] = useState(false);
  const canShare = typeof navigator.share === 'function';

  const shareLine = () => {
    if (isMobile()) {
      location.href = `https://line.me/R/share?text=${encodeURIComponent(inviteText(code))}`;
    } else {
      const url = `https://social-plugins.line.me/lineit/share?url=${encodeURIComponent(inviteUrl(code))}&text=${encodeURIComponent(inviteText(code))}`;
      window.open(url, '_blank', 'noopener,width=600,height=640');
    }
  };
  const shareMore = async () => {
    try { await navigator.share({ title: '606 情報局', text: inviteText(code), url: inviteUrl(code) }); } catch { /* 使用者取消 */ }
  };
  const copy = async () => onToast((await copyText(inviteUrl(code))) ? '邀請連結已複製' : '複製失敗，請手動複製網址', true);

  return (
    <div className="panel" aria-label="邀請朋友加入">
      <h3>邀請朋友加入</h3>
      <div className="hint" style={{ textAlign: 'center' }}>房號</div>
      <div className="code6">{code}</div>
      <button type="button" className="btn-line-app" onClick={shareLine}><span className="ic">LINE</span>用 LINE 傳送邀請</button>
      <div className="row">
        {canShare && <button type="button" className="btn-line" onClick={shareMore}>更多應用程式…</button>}
        <button type="button" className="btn-line" onClick={copy}>複製邀請連結</button>
        <button type="button" className="btn-line" onClick={() => setShowQr((v) => !v)}>{showQr ? '隱藏 QR Code' : '顯示 QR Code'}</button>
      </div>
      {showQr && (<><QrCode text={inviteUrl(code)} /><p className="hint" style={{ textAlign: 'center' }}>用另一支手機掃描加入</p></>)}
    </div>
  );
}
