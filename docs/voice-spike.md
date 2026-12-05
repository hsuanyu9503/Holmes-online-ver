# P4 語音技術驗證（RealtimeKit）— 詳細部署與測試流程

**目的**：在做語音模式之前，先確認 Cloudflare RealtimeKit 能不能做到「只有輪到的人能說話」，並在**通話中**即時切換發言權。
驗證結果決定語音模式用 **RealtimeKit**，或改用備案 **LiveKit**（規格 v1.1 第 6.6 節）。

**需要**：一台電腦（控制端＋參與者 A）、一支手機（參與者 B），兩邊都要有麥克風；建議戴耳機避免回音。
**時間**：設定約 20 分鐘，測試約 20 分鐘。全部使用免費額度，不需綁卡。

---

## 第 0 步：合併 P3-1 並部署

語音驗證頁（`/spike.html`）和驗證 API 都在 P3-1 的 PR 裡，要先上線。

1. 打開 https://github.com/hsuanyu9503/Holmes-online-ver/pull/2 → 最下面 **Merge pull request** → **Confirm merge**。
2. 在終端機進入專案資料夾，依序執行：

   ```bash
   cd Holmes-online-ver
   git pull
   npm install
   npm run deploy
   ```

3. 成功時最後會顯示網址，例如 `https://606-online.你的子網域.workers.dev`。
4. 確認兩個網址都打得開：
   - `https://606-online.你的子網域.workers.dev` → 遊戲首頁
   - `https://606-online.你的子網域.workers.dev/spike.html` → 「P4 語音技術驗證」控制端

> `npm run deploy` 若出現錯誤，把終端機整段訊息複製回報，先不要往下做。

---

## 第 1 步：建立 RealtimeKit 應用

1. 打開 https://dash.cloudflare.com/?to=/:account/realtime/kit（若要你選帳號，選自己的帳號）。
2. 按 **Create App**，名稱輸入 `606-online`，建立。
3. 進入這個應用，找到 **App ID**（應用的詳細資料或概覽頁），**複製起來**，等一下要用。

> 建立應用時 Cloudflare 會自動產生幾個預設 preset（角色權限），下一步會新增兩個自己的。

---

## 第 2 步：建立兩個 preset（角色權限）

在 RealtimeKit 應用裡打開 **Presets**（preset 編輯器）。建立兩個 preset，名稱要**完全一致**（小寫、底線）：

| preset 名稱 | 會議類型 | Audio → Can produce | Video → Can produce | Screenshare → Can produce |
|---|---|---|---|---|
| `606_listener` | 語音（Voice／audio-only，若有此選項） | **Not allowed** | Not allowed | Not allowed |
| `606_speaker` | 同上 | **Allowed** | Not allowed | Not allowed |

做法：

1. 按 **Create preset**（或複製一個預設 preset 再修改）。
2. 名稱輸入 `606_listener`。
3. 找到 **Media** 權限區塊，把 **Audio（Can produce）** 設為 **Not allowed**，Video、Screenshare 也設為 **Not allowed**。
4. 儲存。
5. 重複一次建立 `606_speaker`，只有 **Audio** 改成 **Allowed**。

> 如果編輯器的欄位名稱和這裡不同，原則就是：**listener 不能出聲音，speaker 可以出聲音，兩者都不能開視訊。**
> 名稱想用別的也可以，測試頁的設定欄能改。

---

## 第 3 步：建立 API token

1. 打開 https://dash.cloudflare.com/profile/api-tokens
2. 按 **Create Token** → 拉到最下面 **Create Custom Token** → **Get started**。
3. **Token name**：`606 RealtimeKit`
4. **Permissions**（權限）：三個下拉選單依序選
   **Account** → **Realtime** → **Edit**
   （若清單上只有 **Realtime Admin**，選它。）
5. **Account Resources**：**Include** → 選你的帳號。
6. 其他欄位不用動 → **Continue to summary** → **Create Token**。
7. 畫面會顯示一長串 token，**立刻複製**（只會顯示這一次；之後看不到，只能重建）。

---

## 第 4 步：找到 Account ID

最簡單的方法：在專案的 `worker` 資料夾執行

```bash
cd worker
npx wrangler whoami
```

輸出的表格裡有 **Account ID**（32 個英數字），複製起來。

（也可以在 Cloudflare 控制台首頁點自己的帳號，右側欄的 Account details 會顯示。）

---

## 第 5 步：把四個值設定到 Worker

還在 `worker` 資料夾，依序執行四行。每一行執行後會出現 `Enter a secret value:`，**貼上對應的值，按 Enter**，看到 `Success` 再執行下一行。

```bash
npx wrangler secret put RTK_ACCOUNT_ID
npx wrangler secret put RTK_APP_ID
npx wrangler secret put RTK_API_TOKEN
npx wrangler secret put SPIKE_KEY
```

| 名稱 | 貼上什麼 |
|---|---|
| `RTK_ACCOUNT_ID` | 第 4 步的 Account ID |
| `RTK_APP_ID` | 第 1 步的 App ID |
| `RTK_API_TOKEN` | 第 3 步的 API token |
| `SPIKE_KEY` | 自己產生的測試密碼（見下方） |

產生 `SPIKE_KEY`（另開一個終端機或先執行，再複製結果）：

```bash
node -e "console.log(require('crypto').randomBytes(9).toString('hex'))"
```

會得到 18 個字元的英數字，**記下來**，等一下要貼到測試頁。它的用途是防止陌生人用你的語音額度。

確認四個都設好了：

```bash
npx wrangler secret list
```

清單中應有 `RTK_ACCOUNT_ID`、`RTK_APP_ID`、`RTK_API_TOKEN`、`SPIKE_KEY`、`TOKEN_SECRET`。設定後**立即生效，不用重新部署**。

> 在 Windows 貼上時，終端機可能不會顯示任何字元（密碼輸入的保護），這是正常的，貼上後直接按 Enter。

---

## 第 6 步：準備測試

1. **電腦**打開 `https://606-online.你的子網域.workers.dev/spike.html`（控制端）。
2. 在「1. 設定」：
   - 第一格貼上 `SPIKE_KEY`
   - preset 名稱保持 `606_listener`、`606_speaker`（若第 2 步用了別的名稱就改掉）
3. 按 **建立測試會議**。紀錄區出現「建立會議（xxx ms）」就成功了。
4. 在名稱欄輸入 `A` → **新增參與者（聆聽）**；再輸入 `B` → 新增。
5. 開啟兩個參與端：
   - **A（電腦）**：按 A 那一列的 **開啟**，會開新分頁。
   - **B（手機）**：按 B 那一列的 **複製**，把連結用 LINE 傳給自己，用手機打開。
6. A 和 B 都按 **加入語音**，瀏覽器詢問麥克風時按**允許**。
7. 確認兩邊的「狀態」都變成已加入（例如 `joined`），preset 顯示 `606_listener`，「其他參與者」看得到對方。

> 建議把控制端和 A 的分頁**並排**，方便同時看兩邊的時間。

---

## 第 7 步：依序測試

每一項做完，把觀察到的結果記在第 8 步的表格。參與端的「事件紀錄」時間精確到毫秒。

### T1　聆聽者不能開麥
1. 在 **A** 按 **開麥**。
2. 觀察：A 的事件紀錄是 `enableAudio 失敗`，還是 `成功`？如果顯示成功，請 A 說話，**B 聽不聽得到**？
3. **預期**：失敗，或 B 聽不到。

### T2　通話中改成發言者，是否即時生效
1. 在**控制端**按 A 那一列的 **設為發言**（**A 的分頁不要重新整理**）。
2. 觀察 A 的事件紀錄有沒有出現「**偵測到權限變化**」或「preset 變為 606_speaker」。
3. 在 A 按 **開麥**，請 A 說話。
4. 觀察：A 開麥是否成功？**B 是否聽得到**？
5. 如果 A 一直沒出現權限變化，請把 A 的分頁**重新整理再加入一次**後重試，並記下「需要重新加入才生效」。

### T3　通話中收回發言權
1. A 保持開麥、持續說話。
2. 在**控制端**按 A 的 **設為聆聽**。
3. 觀察：A 的麥克風是否被**強制關閉**（「我的麥克風」變成關）？**B 是否不再聽到 A**？
4. 再在 A 按 **開麥**，觀察是否失敗。

### T4　切換延遲
1. 在**控制端**按 A 的 **設為發言**，記下控制端紀錄中「送出：A → 606_speaker」的時間。
2. 記下 A 的事件紀錄中「偵測到權限變化」的時間。
3. 兩個時間相減就是延遲。重複「設為聆聽／設為發言」3 次，取大概的數字。
4. **目標**：1 秒以內。

> 控制端和 A 必須在**同一台電腦**，時間才準。

### T5　強制結束
1. 在**控制端**按 **踢出所有人**。觀察 A、B 的事件紀錄是否出現 `roomLeft：kicked`（或類似字樣）。
2. A、B 重新整理後再按 **加入語音**（應該可以重新加入）。
3. 在**控制端**按 **結束會議（INACTIVE）**。
4. A 再重新整理並按 **加入語音**，觀察是否**無法加入**。

### T6　免費額度
1. 回到 https://dash.cloudflare.com/?to=/:account/realtime/kit → 你的應用。
2. 找用量（Usage／Analytics）頁，看是否顯示本月已用的分鐘數。
3. 若頁面或說明有寫「免費額度用完時會怎樣」（停止服務或開始計費），記下來。

### 另外記錄
- 有沒有需要勾選參與端的「**手動播放遠端聲音**」才聽得到對方？

---

## 第 8 步：回報結果

把下表填好貼給我。若有失敗，把**參與端的事件紀錄**和**控制端的紀錄**整段複製一起貼上。

| 測試 | 結果（通過／失敗／部分） | 備註 |
|---|---|---|
| T1 聆聽者不能開麥 | | 開麥失敗？或成功但對方聽不到？ |
| T2 通話中改成發言者即時生效 | | 需不需要重新整理？ |
| T3 通話中收回發言權 | | 麥克風是否被強制關閉？對方是否聽不到？ |
| T4 切換延遲 | 約　秒 | |
| T5 踢出／結束 | | |
| T6 免費額度 | | 控制台怎麼寫 |
| 需要勾「手動播放遠端聲音」 | 是／否 | |
| 使用的裝置與瀏覽器 | | 例：Windows Chrome、iPhone Safari |

### 判斷方式
- **T1–T3 通過、T4 在 1 秒內** → 語音模式採用 RealtimeKit。
- **T2 或 T3 要重新加入才生效** → 改用「踢出再以新 preset 加回」，評估換人時的中斷感；不能接受就改用 LiveKit。
- **T1 失敗（聆聽者也能讓別人聽到）** → RealtimeKit 無法在伺服器端限制發言，改用 LiveKit。

---

## 第 9 步：測試結束後

1. 在控制端按 **結束會議（INACTIVE）**。
2. 關閉測試 API（之後要再測再設回來即可）：

   ```bash
   cd worker
   npx wrangler secret delete SPIKE_KEY
   ```

3. `RTK_ACCOUNT_ID`、`RTK_APP_ID`、`RTK_API_TOKEN` **保留**，正式語音模式會用到。

---

## 常見問題

| 狀況 | 原因與解決 |
|---|---|
| 控制端顯示「建立失敗：404 SPIKE_DISABLED」 | `SPIKE_KEY` 沒設定或少於 12 字元 → 重做第 5 步 |
| 「403 FORBIDDEN」 | 測試頁貼的 `SPIKE_KEY` 跟設定的不一樣（注意前後空白） |
| 「501 VOICE_NOT_CONFIGURED」 | `RTK_ACCOUNT_ID`、`RTK_APP_ID`、`RTK_API_TOKEN` 有缺 → `npx wrangler secret list` 檢查 |
| 「502」並附一段英文 | RealtimeKit 拒絕了請求。常見：token 權限不是 Realtime、App ID 錯、preset 名稱不存在。把整段訊息貼給我 |
| 打開 `/spike.html` 卻看到遊戲首頁 | 前端沒有部署到新版 → 回到第 0 步重新 `npm run deploy` |
| 參與端「加入失敗」 | 把事件紀錄整段貼給我；也試試換 Chrome |
| 手機沒有跳出麥克風權限 | iPhone：設定 → Safari → 麥克風 → 允許；Android：Chrome 網址列左邊的鎖頭 → 權限 |
| 聽不到對方 | 勾選「手動播放遠端聲音」；確認手機沒有靜音、音量開啟 |
| 有回音或尖銳回授聲 | 兩個參與端在同一個空間時請戴耳機，或把其中一邊音量關小 |
