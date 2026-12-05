// 隱私權政策與服務條款（P6；供 Google 登入「發布應用程式」使用）。
import type { ReactNode } from 'react';
import { Plaque } from '../ui/common.tsx';
import { navigate } from '../router.ts';
import '../game/game.css';

const UPDATED = '2026-12-05';

function Page({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="screen">
      <Plaque>{title}</Plaque>
      <div className="panel rules legal">{children}<p className="hint">最後更新：{UPDATED}</p></div>
      <button type="button" className="btn-link" onClick={() => navigate('/')}>← 回首頁</button>
    </div>
  );
}

export function Privacy() {
  return (
    <Page title="隱私權政策">
      <h2>606 情報局｜隱私權政策</h2>
      <p>606 情報局是朋友之間私下遊玩的多人推理遊戲，不投放廣告、不使用追蹤或分析工具、不販售或分享任何資料。</p>

      <h3>我們保存哪些資料</h3>
      <ul>
        <li><b>玩家身分</b>：第一次進站時，伺服器產生一組隨機代號，存在你的瀏覽器裡，用來在重新整理後回到原座位。它不含你的姓名或聯絡方式。</li>
        <li><b>房間與遊戲資料</b>：你輸入的暱稱、座位、線索、聊天訊息與投票結果。這些資料只存在該房間，房間關閉（主控關房、所有人離線 10 分鐘或閒置 24 小時）時一併刪除；聊天與線索在進入下一輪時即刪除。個別選票永遠不公開。</li>
        <li><b>Google 帳號（只有使用「我的題組」的人）</b>：Google 提供的帳號代號與顯示名稱，以及你建立的自訂題組。我們不取得你的 email、通訊錄或其他 Google 資料。</li>
        <li><b>語音</b>：語音模式的聲音即時傳送給房內其他玩家（透過 LiveKit Cloud），<b>不錄音、不保存</b>。伺服器只記錄每月使用的分鐘數，用來避免超過免費額度。</li>
      </ul>

      <h3>使用的服務</h3>
      <ul>
        <li>Cloudflare：網站與遊戲伺服器。</li>
        <li>LiveKit Cloud：語音模式的即時通話。</li>
        <li>Google：只用於「我的題組」的登入。</li>
      </ul>

      <h3>你的權利</h3>
      <ul>
        <li>清除瀏覽器的網站資料，即可移除玩家身分。</li>
        <li>在「我的題組」按「刪除帳號」，會立即刪除你的帳號資料與所有自訂題組。</li>
        <li>有任何問題，請聯絡網站管理者（邀請你來玩的朋友）。</li>
      </ul>
    </Page>
  );
}

export function Terms() {
  return (
    <Page title="服務條款">
      <h2>606 情報局｜服務條款</h2>
      <ol>
        <li>本網站提供朋友之間私下遊玩的推理遊戲，免費使用，不提供任何形式的保證；服務可能隨時調整或停止。</li>
        <li>請以友善的方式遊玩。不得在暱稱、線索、聊天、自訂題組中輸入違法、騷擾或侵害他人權益的內容；主控可以移除玩家或關閉房間。</li>
        <li>自訂題組的內容由建立者自行負責，僅供自己開的房間使用。</li>
        <li>語音模式請先取得同房玩家同意再開麥；本網站不錄音。</li>
        <li>為維持免費運作，語音每月有使用上限，達上限時暫停語音模式，請改用文字或現場模式。</li>
        <li>使用本網站即表示同意本條款與<a href="/privacy" onClick={(e) => { e.preventDefault(); navigate('/privacy'); }}>隱私權政策</a>。</li>
      </ol>
    </Page>
  );
}
