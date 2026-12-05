# 營運手冊（P6）

本文件說明 606 情報局上線後的日常操作：自動測試、自動部署、測試網站、回退、用量監控與各項金鑰。全部使用免費方案、不綁卡。

## 一、整體流程

```text
開 PR ──► GitHub Actions 自動測試（型別檢查、單元測試、前端建置、端對端測試）
             │ 全部通過才能合併（分支保護）
合併到 main ──► 再測一次 ──► 自動部署正式網站 ──► 自動檢查網站版本號
手動執行 CI（選 staging）──► 部署到測試網站
每週一 9:13 ──► 用量檢查（語音用量 ≥ 80% 或網站異常時寄 email）
```

## 二、金鑰與設定一覽

### Cloudflare Worker secrets（`cd worker` 後設定）

| 名稱 | 用途 | 正式網站 | 測試網站（加 `--env staging`） |
|---|---|---|---|
| `TOKEN_SECRET` | 玩家身分與 Cookie 簽章（至少 32 字元） | 必要 | 必要（請用**不同**的值） |
| `LIVEKIT_URL`、`LIVEKIT_API_KEY`、`LIVEKIT_API_SECRET` | 語音模式 | 選填 | 選填（可與正式相同） |
| `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET` | 我的題組登入 | 選填 | 選填（需在 Google 加入測試網站的重新導向網址） |
| `ADMIN_KEY` | 營運狀態 API（每週用量檢查） | 建議 | 不需要 |

設定方式：`npx wrangler secret put 名稱`（測試網站：`npx wrangler secret put 名稱 --env staging`）。

產生隨機字串：`node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`

### GitHub（repo → Settings → Secrets and variables → Actions）

| 類型 | 名稱 | 內容 |
|---|---|---|
| Secret | `CLOUDFLARE_API_TOKEN` | Cloudflare API 權杖（範本「Edit Cloudflare Workers」） |
| Secret | `CLOUDFLARE_ACCOUNT_ID` | Cloudflare 帳戶 ID |
| Secret | `ADMIN_KEY` | 與 Worker 的 `ADMIN_KEY` 相同 |
| Variable | `PROD_URL` | 正式網址，例如 `https://606-online.xxx.workers.dev`（結尾不加 `/`） |
| Variable | `STAGING_URL` | 測試網址，例如 `https://606-online-staging.xxx.workers.dev` |

沒設定 Cloudflare 金鑰時，CI 仍會測試，只是略過部署並顯示警告。

## 三、部署

- **自動**：PR 合併到 `main` 後自動部署正式網站，完成後檢查 `/api/version` 是否為剛合併的版本。
- **手動部署測試網站**：GitHub → Actions → CI → Run workflow → `target` 選 `staging`。
- **本機手動**（備用）：`npm run deploy`（正式）或 `npm run deploy:staging`（測試）。
- 每次部署都會把 git 版本寫入 Worker，網站首頁最下方與 `/api/version` 都看得到。

## 四、回退（出問題時退回上一版）

1. 查看最近的部署：
   ```bash
   cd worker
   npx wrangler deployments list            # 正式網站
   npx wrangler deployments list --env staging
   ```
2. 退回上一版（會詢問確認與原因）：
   ```bash
   npx wrangler rollback                    # 正式網站
   npx wrangler rollback --env staging
   ```
   也可以指定版本：`npx wrangler rollback 版本ID`。
3. 確認：打開 `網址/api/version`，版本應變回上一版。
4. 之後修好程式，再開 PR 合併，就會部署新版本。

注意：
- 回退只換程式，**不會**還原 Durable Object 的資料；房間資料與題組不受影響。
- 已經新增過的 Durable Object 類別（migration）不能用回退移除；我們每次只新增、不刪除類別，所以回退是安全的。
- Cloudflare 後台也能回退：Workers & Pages → 606-online → Deployments → 選版本 → Rollback。

## 五、用量監控（免費額度）

| 服務 | 免費額度 | 超過時 | 哪裡看 |
|---|---|---|---|
| Cloudflare Workers | 每天 10 萬次請求 | 當天後續請求失敗，**不扣款** | Workers & Pages → 606-online → Metrics |
| Durable Objects | 每天 10 萬次請求、1.3 萬 GB-秒 | 同上 | Workers & Pages → Durable Objects |
| LiveKit Cloud（Build） | 每月 5,000 分鐘 | 服務停止，**不扣款**；本站 4,800 分鐘起就不讓人加入 | cloud.livekit.io → 專案 → Usage |
| GitHub Actions | 公開 repo 免費 | — | Actions 分頁 |

自動檢查：`.github/workflows/usage.yml` 每週一台灣時間 9:13 執行，讀取 `網址/api/ops/status`（需 `ADMIN_KEY`）。
- 語音用量 ≥ 80%，或網站無法連線時，工作會失敗，GitHub 寄 email 給你。
- 結果摘要在 Actions → 用量檢查 → 該次執行的 Summary。
- 想立即檢查：Actions → 用量檢查 → Run workflow。

手動查詢：
```bash
curl -H "Authorization: Bearer 你的ADMIN_KEY" https://606-online.xxx.workers.dev/api/ops/status
```

## 六、Google 登入：發布應用程式（選用）

目前使用「測試中」狀態，只有加入測試使用者的人能登入，夠朋友間使用。若想讓任何人都能登入：

1. Google Cloud → Google Auth Platform → **品牌**：
   - 應用程式首頁：`https://606-online.xxx.workers.dev`
   - 隱私權政策：`https://606-online.xxx.workers.dev/privacy`
   - 服務條款：`https://606-online.xxx.workers.dev/terms`
   - 已授權網域：`xxx.workers.dev`（你的子網域）
   - **不要上傳標誌**（上傳後需要 Google 審查）
2. **目標對象** → 發布應用程式。
3. 若 Google 要求驗證網域擁有權而無法完成，維持「測試中」即可，不影響功能。

## 七、分支保護（建議）

GitHub → Settings → Branches → Add rule（或 Rulesets）：
- Branch name pattern：`main`
- 勾選 **Require status checks to pass before merging** → 選 `測試`
- 勾選 **Require a pull request before merging**（不要求審核人數）

這樣測試沒通過的 PR 就無法合併。
