// 規則說明頁（規格附錄 A 定稿）：首頁、等待區、遊戲中都能打開。
import './game.css';
import { useState } from 'react';
import { Sheet } from '../ui/common.tsx';

export function RulesContent() {
  return (
    <div className="rules">
      <h2>606 情報局｜玩法說明</h2>

      <h3>遊戲目標</h3>
      <p>你們之中藏著一名<b>臥底</b>。<b>情報員</b>要找出臥底；臥底要混在大家之中，並猜出今晚的機密情報。</p>

      <h3>人數與角色</h3>
      <ul>
        <li>3–8 人，每輪隨機分配角色：<b>1 名臥底</b>，其他人都是<b>情報員</b>。</li>
        <li>角色只有你自己看得到，記得用手遮好螢幕，<b>按住才會顯示</b>。</li>
      </ul>

      <h3>一輪的流程</h3>
      <ol>
        <li><b>確認身分</b>：翻開你的身分卡，確認自己是情報員還是臥底。</li>
        <li><b>擲骰取得代號</b>：系統擲出兩顆骰子，查表得出本輪的<b>機密代號</b>，例如「B3」。
          <ul><li>情報員會收到代號。</li><li>臥底<b>收不到</b>代號，只能假裝自己知道。</li></ul>
        </li>
        <li><b>公開情報卡</b>：所有人看到同一張 4×4 情報卡，上面有 16 個詞。代號對應卡上的其中一格：字母代表欄，數字代表列。例如 B3 就是第 2 欄、第 3 列，這一格的詞就是<b>機密情報</b>。</li>
        <li><b>輪流給線索</b>：每輪重新隨機排定發言順序（上一輪第一個講的人，這輪不會再先講），每人給一個和機密情報有關的線索。
          <ul>
            <li>情報員：線索要讓夥伴知道你懂，但不能明顯到讓臥底猜中。</li>
            <li>臥底：聽前面的人怎麼說，給一個不會露出破綻的線索。</li>
            <li>輪到你時有時間限制，逾時就會跳過。</li>
          </ul>
        </li>
        <li><b>自由討論</b>：大家一起討論誰最可疑。</li>
        <li><b>秘密投票</b>：每人投一票指認臥底，不能投給自己。
          <ul>
            <li>最高票只有一人：指認這位玩家。</li>
            <li>最高票有並列：只在並列的人之中重新投票一次；再並列的話，<b>臥底直接獲勝</b>。</li>
          </ul>
        </li>
        <li><b>揭曉與臥底反擊</b>：公開臥底的身分。不論有沒有被指認，臥底都有一次機會，在情報卡上<b>猜出機密情報</b>是哪一格。</li>
      </ol>

      <h3>勝負</h3>
      <table className="rules-table">
        <thead><tr><th>結果</th><th>勝方</th></tr></thead>
        <tbody>
          <tr><td>指認到臥底，而且臥底猜錯</td><td><b>情報員勝利</b></td></tr>
          <tr><td>指認錯人</td><td><b>臥底勝利</b></td></tr>
          <tr><td>重新投票後仍然平手</td><td><b>臥底勝利</b></td></tr>
          <tr><td>指認到臥底，但臥底猜中</td><td><b>臥底反殺</b></td></tr>
        </tbody>
      </table>

      <h3>三種模式</h3>
      <table className="rules-table">
        <thead><tr><th>模式</th><th>線索和討論的方式</th></tr></thead>
        <tbody>
          <tr><td>文字</td><td>輪流打字給線索（30 字以內），在聊天室討論</td></tr>
          <tr><td>語音</td><td>輪到你時按「開始說」，用麥克風口述，討論時自由開麥</td></tr>
          <tr><td>現場</td><td>大家面對面，直接開口說線索和討論；投票和猜題用手機</td></tr>
        </tbody>
      </table>

      <h3>小提醒</h3>
      <ul>
        <li>線索送出就不能修改，想清楚再說。</li>
        <li>太明顯的線索會幫臥底猜中答案；太模糊的線索會讓夥伴懷疑你。</li>
        <li>輪到你時，畫面和音效都會提醒你。</li>
      </ul>
    </div>
  );
}

/** 開啟規則說明的按鈕；variant=corner 放在畫面右上角。 */
export function RulesButton({ variant = 'corner' }: { variant?: 'corner' | 'block' }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={variant === 'corner' ? 'corner-btn' : 'btn-line btn-block'} onClick={() => setOpen(true)}>
        {variant === 'corner' ? '📖 規則' : '📖 玩法說明'}
      </button>
      {open && (
        <Sheet onClose={() => setOpen(false)}>
          <RulesContent />
          <button type="button" className="btn-gold btn-block" onClick={() => setOpen(false)}>我知道了</button>
        </Sheet>
      )}
    </>
  );
}
