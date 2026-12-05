# 從零重建與回退演練（P6 驗收）

在**測試網站**（`606-online-staging`）進行，不影響正式網站。約 30 分鐘。

## A. 從零重建演練

模擬「電腦壞了、Cloudflare 上什麼都沒有」，只靠 GitHub 上的程式碼與本文件把網站架起來。

1. 在一個全新的資料夾下載程式碼（不要用平常的資料夾）：
   ```bash
   git clone https://github.com/hsuanyu9503/Holmes-online-ver.git 606-rebuild
   cd 606-rebuild
   npm install
   ```
2. 確認測試全部通過：
   ```bash
   npm run typecheck
   npm test
   ```
3. 登入 Cloudflare（已登入可略過）：`cd worker && npx wrangler login`
4. 設定測試網站的金鑰（至少 `TOKEN_SECRET`；其他選填）：
   ```bash
   npx wrangler secret put TOKEN_SECRET --env staging
   ```
   第一次對還不存在的 Worker 設定 secret 時，wrangler 會詢問是否建立，選 **Yes**。
5. 部署測試網站：
   ```bash
   cd ..
   npm run deploy:staging
   ```
   最後一行會顯示 `https://606-online-staging.xxx.workers.dev`。
6. 驗證：
   - 打開該網址，首頁最下方顯示「版本 xxxxxxx」，與 `git log -1 --format=%h` 相同。
   - 用 3 個瀏覽器（一般視窗、無痕視窗、手機）建房、加入、玩一輪文字模式到結算。
7. 把網址填到 GitHub Variables 的 `STAGING_URL`，之後就能用 GitHub Actions 部署測試網站。

**通過條件**：全新資料夾、只照文件操作，就能完成部署並玩完一輪。

## B. 回退演練

1. 記下目前測試網站的版本：打開 `測試網址/api/version`。
2. 部署一個新版本：GitHub → Actions → CI → Run workflow → `target` 選 `staging`（或本機 `npm run deploy:staging`）。
   - 如果程式碼沒有變動，版本號相同，可先在任一 PR 合併後再部署，讓版本號不同。
3. 確認 `/api/version` 已是新版本。
4. 回退：
   ```bash
   cd worker
   npx wrangler deployments list --env staging
   npx wrangler rollback --env staging
   ```
5. 再看 `/api/version`，應回到第 1 步的版本；網站仍可正常開房、遊玩。
6. 回到最新版：再部署一次（第 2 步）。

**通過條件**：回退後 1 分鐘內版本號變回舊版，網站可正常遊玩；再部署後回到新版。

## C. 演練紀錄

| 項目 | 日期 | 結果 | 備註 |
|---|---|---|---|
| 從零重建 | | | |
| 回退 | | | |
| 自動部署（合併 PR 後正式網站版本更新） | | | |
| 用量檢查（手動執行 usage 工作） | | | |
