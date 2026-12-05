# Google 登入設定（自訂題組用，規格 v1.2）

免費、不綁卡，約 10 分鐘。只有要使用「我的題組」時才需要；沒設定時其他功能照常。

## 1. 建立專案
1. 打開 https://console.cloud.google.com ，用你的 Google 帳號登入。
2. 上方專案選單 →「新增專案」→ 名稱 `606-online` →「建立」（不需要帳單）。
3. 確認上方已切換到 `606-online`。

## 2. 設定登入畫面
1. 找到 **Google Auth Platform**（舊版叫「OAuth 同意畫面」）→「開始使用」。
2. 應用程式名稱 `606 情報局`、支援電子郵件選你的信箱、目標對象選「**外部**」、聯絡資訊填信箱 → 勾選同意 →「建立」。
3. 「**目標對象**」→ 發布狀態改為「**發布應用程式**」。只要求基本資料（`openid profile`），不需要 Google 審查；不發布的話只有測試帳號能登入。

## 3. 建立用戶端
1. 「**用戶端**」→「建立用戶端」→ 類型「**網頁應用程式**」。
2. 「已授權的重新導向 URI」新增：`https://606-online.你的子網域.workers.dev/api/auth/google/callback`
3. 「建立」後複製 **用戶端 ID** 與 **用戶端密鑰**。

## 4. 設定到 Worker（在 `worker` 資料夾）
```bash
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
```

## 常見問題
| 狀況 | 處理 |
|---|---|
| 登入時出現 `redirect_uri_mismatch` | 第 3 步的網址要和網站網址完全一致（https、子網域、結尾 `/api/auth/google/callback`） |
| 出現「存取權遭到封鎖：這個應用程式尚未經過驗證」或只有自己能登入 | 第 2-3 步沒有按「發布應用程式」 |
| 在 LINE 裡打開「我的題組」 | Google 不允許 App 內建瀏覽器登入，按畫面上的「用外部瀏覽器開啟」 |
| 「伺服器尚未設定 Google 登入」 | 第 4 步的兩個 secret 沒有設定 |
