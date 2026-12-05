# P4 語音技術驗證（LiveKit Cloud）— 詳細部署與測試流程

**目的**：在做語音模式之前，先確認 LiveKit 能不能做到「只有輪到的人能說話」，並在**通話中**即時切換發言權（由伺服器控制，玩家改不了）。

**為什麼是 LiveKit**：Cloudflare RealtimeKit 啟用時要求綁信用卡（用量計費、沒有上限），不符合「全部免費、不綁卡」。LiveKit Cloud 的免費 **Build** 方案不用信用卡，每月 5,000 分鐘的 WebRTC 用量，**用完會直接停止服務，不會扣款**。

**需要**：一台電腦（控制端＋參與者 A）、一支手機（參與者 B），兩邊都要有麥克風；建議戴耳機避免回音。
**時間**：設定約 15 分鐘，測試約 20 分鐘。

---

## 第 0 步：合併語音驗證的 PR 並部署

1. 打開 GitHub 上標題為「P4-spike：語音驗證改用 LiveKit Cloud」的 Pull Request → 最下面 **Merge pull request** → **Confirm merge**。
2. 在終端機進入專案資料夾，依序執行：

   ```bash
   cd Holmes-online-ver
   git checkout main
   git pull
   npm install
   npm run deploy
   ```

3. 成功時最後會顯示網址，例如 `https://606-online.你的子網域.workers.dev`。
4. 打開 `https://606-online.你的子網域.workers.dev/spike.html`，標題應該是「P4 語音技術驗證（**LiveKit**）」。

> 如果你之前已經照舊版教學設定過 `RTK_ACCOUNT_ID`、`RTK_APP_ID`、`RTK_API_TOKEN`，現在用不到了，可以刪掉：`cd worker` 後執行 `npx wrangler secret delete RTK_API_TOKEN`（另外兩個同理）。沒設過就跳過。
> Cloudflare Realtime 那個要填卡的頁面直接關掉就好，不會有任何影響。

---

## 第 1 步：註冊 LiveKit Cloud（免費、不綁卡）

1. 打開 https://cloud.livekit.io
2. 按 **Sign up**，用 Google 或 GitHub 帳號登入最快。
3. 第一次登入會請你建立專案（Project）。名稱填 `606-online`（隨意）。
4. 如果有選方案的畫面，選 **Build**（免費）。**任何時候出現要填信用卡的畫面，都不要填，先停下來截圖給我。**

---

## 第 2 步：取得三個值

進入專案後，左側選單找到 **Settings**（設定）。畫面名稱可能和這裡略有不同，以實際畫面為準。

### 2-1　Project URL
在 Settings 的專案資訊（Project）區塊，會看到一個 `wss://` 開頭的網址，例如：

```
wss://606-online-ab12cd34.livekit.cloud
```

**完整複製**，記為 `LIVEKIT_URL`。

### 2-2　API Key 與 API Secret
1. 在 Settings 找到 **API Keys** → 按 **Create key**（或 Add new key）。
2. 說明欄填 `606 worker`。
3. 建立後會顯示：
   - **API Key**：`API` 開頭的一串，例如 `APIxxxxxxxxxxxx` → 記為 `LIVEKIT_API_KEY`
   - **API Secret**：一長串英數字 → 記為 `LIVEKIT_API_SECRET`
4. **API Secret 可能只會顯示這一次**，先貼到記事本暫存，設定完再刪掉記事本內容。

> API Secret 等同密碼：只會存在 Cloudflare Worker 裡，絕不會送到玩家的瀏覽器。不要貼到聊天、LINE 或 GitHub。

---

## 第 3 步：把四個值設定到 Worker

在終端機進入 `worker` 資料夾，依序執行四行。每一行執行後會出現 `Enter a secret value:`，**貼上對應的值，按 Enter**，看到 `Success` 再執行下一行。

```bash
cd worker
npx wrangler secret put LIVEKIT_URL
npx wrangler secret put LIVEKIT_API_KEY
npx wrangler secret put LIVEKIT_API_SECRET
npx wrangler secret put SPIKE_KEY
```

| 名稱 | 貼上什麼 |
|---|---|
| `LIVEKIT_URL` | 2-1 的 `wss://…livekit.cloud`（結尾不要有 `/` 或空白） |
| `LIVEKIT_API_KEY` | 2-2 的 API Key |
| `LIVEKIT_API_SECRET` | 2-2 的 API Secret |
| `SPIKE_KEY` | 自己產生的測試密碼（見下方） |

產生 `SPIKE_KEY`（另開一個終端機或先執行，再複製結果）：

```bash
node -e "console.log(require('crypto').randomBytes(9).toString('hex'))"
```

會得到 18 個字元的英數字，**記下來**，等一下要貼到測試頁。它的用途是防止陌生人用你的語音額度。

確認都設好了：

```bash
npx wrangler secret list
```

清單中應有 `LIVEKIT_URL`、`LIVEKIT_API_KEY`、`LIVEKIT_API_SECRET`、`SPIKE_KEY`、`TOKEN_SECRET`。設定後**立即生效，不用重新部署**。

> 在 Windows 貼上時，終端機可能不會顯示任何字元（密碼輸入的保護），這是正常的，貼上後直接按 Enter。

---

## 第 4 步：準備測試

1. **電腦**打開 `https://606-online.你的子網域.workers.dev/spike.html`（控制端）。
2. 在「1. 設定」貼上 `SPIKE_KEY`。
3. 按 **建立測試會議**。紀錄區出現「建立會議（xxx ms）」就成功了。
4. 在名稱欄輸入 `A` → **新增參與者（聆聽）**；再輸入 `B` → 新增。
5. 開啟兩個參與端：
   - **A（電腦）**：按 A 那一列的 **開啟**，會開新分頁。
   - **B（手機）**：按 B 那一列的 **複製**，把連結用 LINE 傳給自己，用手機打開。
6. A 和 B 都按 **加入語音**。
7. 確認兩邊的「狀態」都變成 `connected`，「可發言」顯示 **否**，「其他參與者」看得到對方。

> 建議把控制端和 A 的分頁**並排**，方便同時看兩邊的時間。
> 角色切換要在對方**已經加入語音之後**才能按，否則會顯示切換失敗。

---

## 第 5 步：依序測試

每一項做完，把觀察到的結果記在第 6 步的表格。參與端的「事件紀錄」時間精確到毫秒。

### T1　聆聽者不能開麥
1. 在 **A** 按 **開麥**。
2. 觀察：A 的事件紀錄是「開麥失敗」，還是「開麥成功」？如果顯示成功，請 A 說話，**B 聽不聽得到**？
3. **預期**：開麥失敗（沒有發布權限），B 聽不到。

### T2　通話中改成發言者，是否即時生效
1. 在**控制端**按 A 那一列的 **設為發言**（**A 的分頁不要重新整理**）。
2. 觀察 A 的事件紀錄有沒有出現「**權限變化（未重新加入）：我 可發言 否 → 是**」。
3. 在 A 按 **開麥**，瀏覽器詢問麥克風時按**允許**，請 A 說話。
4. 觀察：A 開麥是否成功？**B 是否聽得到**（B 的「說話中」欄會出現 🔊）？

### T3　通話中收回發言權
1. A 保持開麥、持續說話。
2. 在**控制端**按 A 的 **設為聆聽**。
3. 觀察：A 的紀錄是否出現「我的麥克風已取消發布」、「我的麥克風」變成關？**B 是否不再聽到 A**？
4. 再在 A 按 **開麥**，觀察是否失敗。

### T4　切換延遲
1. 在**控制端**按 A 的 **設為發言**，記下控制端紀錄中「送出：A → 發言」的時間。
2. 記下 A 的事件紀錄中「權限變化」的時間。
3. 兩個時間相減就是延遲。重複「設為聆聽／設為發言」3 次，取大概的數字。
4. **目標**：1 秒以內。

> 控制端和 A 必須在**同一台電腦**，時間才準。

### T5　強制結束
1. 在**控制端**按 **踢出所有人**。觀察 A、B 的事件紀錄是否出現「已斷線，原因代碼…（PARTICIPANT_REMOVED）」。
2. A 按 **加入語音**（應該可以重新加入）。
3. 在**控制端**按 **結束會議（刪除房間）**。觀察 A 的紀錄是否出現「已斷線…（ROOM_DELETED）」。
4. A 再按一次 **加入語音**，記下結果。
   - LiveKit 的房間會在有人加入時自動建立，所以這裡**可能會成功加入一個新的空房間**。這是預期行為，正式版會用短效期 token（幾分鐘就失效）來處理，不算失敗，只要記下實際結果即可。

### T6　免費額度
1. 回到 https://cloud.livekit.io → 你的專案。
2. 找用量頁（**Usage** 或 Billing），看是否顯示本月已用的分鐘數與方案名稱（應為 Build）。
3. 確認頁面上**沒有綁定任何付款方式**。

### 另外記錄
- 有沒有出現「瀏覽器擋住自動播放」、需要按「播放聲音」才聽得到對方？

---

## 第 6 步：回報結果

把下表填好貼給我。若有失敗，把**參與端的事件紀錄**和**控制端的紀錄**整段複製一起貼上。

| 測試 | 結果（通過／失敗／部分） | 備註 |
|---|---|---|
| T1 聆聽者不能開麥 | | 開麥失敗？或成功但對方聽不到？ |
| T2 通話中改成發言者即時生效 | | 有沒有出現「權限變化」？需不需要重新整理？ |
| T3 通話中收回發言權 | | 麥克風是否被強制取消？對方是否聽不到？ |
| T4 切換延遲 | 約　秒 | |
| T5 踢出／刪除房間 | | 斷線原因、刪除後再加入的結果 |
| T6 免費額度 | | 方案名稱、已用分鐘數 |
| 需要按「播放聲音」 | 是／否 | 哪個裝置 |
| 使用的裝置與瀏覽器 | | 例：Windows Chrome、iPhone Safari |

### 判斷方式
- **T1–T3 通過、T4 在 1 秒內** → 語音模式採用 LiveKit，進入正式開發。
- **T2 或 T3 要重新加入才生效** → 改用「踢出再以新 token 加回」，評估換人時的中斷感。
- **T1 失敗（聆聽者也能讓別人聽到）** → 回報給我，重新評估。

---

## 第 7 步：測試結束後

1. 在控制端按 **結束會議（刪除房間）**。
2. 關閉測試 API（之後要再測再設回來即可）：

   ```bash
   cd worker
   npx wrangler secret delete SPIKE_KEY
   ```

3. `LIVEKIT_URL`、`LIVEKIT_API_KEY`、`LIVEKIT_API_SECRET` **保留**，正式語音模式會用到。

---

## 常見問題

| 狀況 | 原因與解決 |
|---|---|
| 控制端顯示「建立失敗：404 SPIKE_DISABLED」 | `SPIKE_KEY` 沒設定或少於 12 字元 → 重做第 3 步 |
| 「403 FORBIDDEN」 | 測試頁貼的 `SPIKE_KEY` 跟設定的不一樣（注意前後空白） |
| 「501 VOICE_NOT_CONFIGURED」 | 三個 `LIVEKIT_*` 有缺 → `npx wrangler secret list` 檢查 |
| 「501 LIVEKIT_URL_INVALID」 | `LIVEKIT_URL` 要是 `wss://` 開頭、結尾不加 `/` → 重新 `secret put` |
| 「502」並附一段英文 | LiveKit 拒絕了請求。常見：API Key 和 Secret 不是同一組、複製時少了字元。把整段訊息貼給我 |
| 切換角色時「502 … not found」 | 對方還沒按「加入語音」，或已經斷線 |
| 打開 `/spike.html` 標題還是 RealtimeKit | 前端沒有部署到新版 → 回到第 0 步重新 `npm run deploy` |
| 參與端「加入失敗」 | 把事件紀錄整段貼給我；也試試換 Chrome |
| 手機沒有跳出麥克風權限 | iPhone：設定 → Safari → 麥克風 → 允許；Android：Chrome 網址列左邊的鎖頭 → 權限 |
| 聽不到對方 | 按「播放聲音」；確認手機沒有靜音、音量開啟 |
| 有回音或尖銳回授聲 | 兩個參與端在同一個空間時請戴耳機，或把其中一邊音量關小 |
