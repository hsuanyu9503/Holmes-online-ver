# P4 語音技術驗證（RealtimeKit）

**目的**：在開始做語音模式之前，先確認 Cloudflare RealtimeKit 能不能做到「只有輪到的人能說話」。
驗證結果決定語音模式用 **RealtimeKit**，還是改用備案 **LiveKit**（規格 v1.1 第 6.6 節）。

需要的時間：設定約 15 分鐘，測試約 20 分鐘。需要**兩個以上的裝置或瀏覽器視窗**，且都有麥克風（同一台電腦開兩個視窗也可以，但建議戴耳機避免回音）。

---

## 一、設定（只做一次）

### 1. 建立 RealtimeKit 應用

1. 打開 https://dash.cloudflare.com/?to=/:account/realtime/kit
2. 按 **Create App**，名稱填 `606-online`。
3. 建立後記下 **App ID**。

### 2. 建立兩個 preset（角色權限）

在 RealtimeKit 應用裡找到 **Presets**（preset 編輯器），建立兩個 preset：

| preset 名稱 | 音訊（Audio → Can produce） | 視訊、螢幕分享 |
|---|---|---|
| `606_listener` | **Not allowed**（不能發言，只能聽） | Not allowed |
| `606_speaker` | **Allowed**（可以發言） | Not allowed |

> 名稱要完全一樣（小寫、底線）。如果你想用別的名稱，測試頁的設定欄可以改。
> 建立應用時 Cloudflare 會自動產生幾個預設 preset，可以參考它們的設定再複製修改。

### 3. 建立 API token

1. 打開 https://dash.cloudflare.com/profile/api-tokens → **Create Token** → **Create Custom Token**。
2. 名稱：`606 RealtimeKit`。
3. Permissions：**Account** → **Realtime** → **Edit**（若選單上叫 Realtime Admin 也可以）。
4. Account Resources：選你的帳號。
5. 建立後**複製 token**（只會顯示一次）。

### 4. 找到 Account ID

控制台首頁 → 左側 **Workers & Pages**（或 Compute），右側欄會顯示 **Account ID**；或網址列 `dash.cloudflare.com/` 後面那一串就是。

### 5. 設定到 Worker

在專案的 `worker` 資料夾執行（每一行會要你貼上值）：

```bash
npx wrangler secret put RTK_ACCOUNT_ID     # 貼上 Account ID
npx wrangler secret put RTK_APP_ID         # 貼上 App ID
npx wrangler secret put RTK_API_TOKEN      # 貼上第 3 步的 token
npx wrangler secret put SPIKE_KEY          # 自己訂一組測試密碼（12 字元以上）
```

`SPIKE_KEY` 是測試頁的密碼，避免陌生人用你的語音額度。產生方式可以沿用：
`node -e "console.log(require('crypto').randomBytes(9).toString('hex'))"`

設定後馬上生效，不用重新部署（P3-1 部署過一次即可）。

---

## 二、測試

打開 `https://606-online.你的子網域.workers.dev/spike.html`（**控制端**），在設定欄貼上 `SPIKE_KEY`。

1. 按 **建立測試會議**。
2. 新增兩位參與者：名稱 `A`、`B`（新增時都是聆聽 preset）。
3. 每位參與者旁邊有「開啟／複製」加入連結，分別在**兩個裝置**（或兩個視窗）打開，就是**參與端**。
4. 兩個參與端都按 **加入語音**，允許麥克風。

接著依序做下面五項測試，把結果記在第三節的表格。

| # | 測試 | 怎麼做 | 觀察 |
|---|---|---|---|
| T1 | **聆聽者不能開麥** | A 按「開麥」 | 應該失敗，或開了也沒人聽得到 |
| T2 | **通話中改成發言者，是否即時生效** | 控制端按 A 的「設為發言」，**A 不要重新整理** | A 的事件紀錄有沒有出現「偵測到權限變化」？之後 A 按「開麥」能不能成功、B 聽不聽得到？ |
| T3 | **通話中收回發言權** | A 正在說話時，控制端按「設為聆聽」 | A 的麥克風有沒有被強制關掉？B 是否不再聽到 A？ |
| T4 | **切換延遲** | 在**同一台電腦**開控制端和 A（時間才準），比對控制端「送出」的時間與 A「偵測到權限變化」的時間 | 差幾秒？（目標 1 秒內） |
| T5 | **強制結束** | 按「踢出所有人」，再試「結束會議」後用原連結重新加入 | 參與端應出現 `roomLeft：kicked`／`ended`；結束後應無法重新加入 |

**聽不到對方時**：參與端勾選「手動播放遠端聲音」再試一次，並在結果中註明。

另外請到 RealtimeKit 控制台看一下**用量頁面**，確認免費額度（每月 10,000 分鐘純語音）是否顯示、用完時的說明（T6）。

---

## 三、回報結果

把這張表填好貼給我；有錯誤訊息的話，把參與端「事件紀錄」整段複製一起貼上。

| 測試 | 結果（通過／失敗／部分） | 備註 |
|---|---|---|
| T1 聆聽者不能開麥 | | |
| T2 通話中改成發言者即時生效 | | 需不需要重新整理？ |
| T3 通話中收回發言權 | | 麥克風是否被強制關閉？ |
| T4 切換延遲 | 約　秒 | |
| T5 踢出／結束 | | |
| T6 免費額度用完的行為 | | 控制台怎麼寫 |
| 是否需要勾「手動播放遠端聲音」 | 是／否 | |

## 判斷方式

- **T1–T3 通過、T4 在 1 秒內** → 語音模式採用 RealtimeKit。
- **T2 或 T3 需要重新加入才生效** → 改用「踢出再以新 preset 加回」，並評估切換時的中斷感；若無法接受，改用 LiveKit。
- **T1 失敗（聆聽者也能說話）** → RealtimeKit 無法在伺服器端限制發言，改用 LiveKit。

驗證結束後，執行 `npx wrangler secret delete SPIKE_KEY` 關閉測試頁的 API；正式語音模式會把 `spike.html` 和 `/api/voice-spike` 移除。
