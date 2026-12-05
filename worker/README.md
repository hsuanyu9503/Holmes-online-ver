# @606/worker — P2 連線骨架

Cloudflare Worker + 每個房間一個 Durable Object（`GameRoom`）。遊戲規則全部來自 `packages/game-core`，這一層只負責身分、連線、儲存、推送與計時。

## 結構

| 檔案 | 內容 |
|---|---|
| `src/index.ts` | Worker 入口：HTTP API、WebSocket 轉交、靜態網頁 |
| `src/game-room.ts` | `GameRoom` Durable Object：套用指令、儲存、逐人推送、alarm 計時、上下線 |
| `src/auth.ts` | 玩家 token（HMAC-SHA256）、房號產生 |
| `src/crypto-rng.ts` | 正式環境亂數（crypto，無取模偏差） |
| `src/voice/livekit.ts` | LiveKit 加入 token 簽發與 RoomService API 用戶端（P4） |
| `src/account/account.ts` | v1.2：Google 登入（PKCE）、帳號 Cookie、自訂題組 API、`AccountStore` |
| `src/account/account.ts` | v1.2：Google 登入（PKCE）、帳號 Cookie、自訂題組 API、`AccountStore` |
| `src/voice/controller.ts` | 語音控制：只能聽的加入 token、依遊戲狀態開放／收回發言權、關閉語音房、分鐘數計量（`VoiceMeter`） |
| `test/connection.test.ts` | 15 個連線測試（以模擬的 Durable Object 環境執行） |
| `test/voice.test.ts` | 語音：token、發言權同步、競態與休眠、額度（V1–V7） |
| `test/account.test.ts` | 帳號、題組 API、帶入房間、公共螢幕（A1–A5） |

靜態網頁由 `web/` 建置到 `web/dist`，Worker 以 assets 方式提供（`/api/*`、`/ws/*` 先交給 Worker，其餘路徑回傳前端單頁應用）。

## API

| 方法 | 路徑 | 說明 |
|---|---|---|
| POST | `/api/session` | 建立身分，或帶 `{ token }` 沿用舊身分 → `{ playerId, token }` |
| POST | `/api/rooms` | 建立房間（`Authorization: Bearer <token>`）`{ name, hostPlays, settings }` → `{ code }` |
| GET | `/api/rooms/:code` | 房間是否存在、模式、已佔座位數 |
| POST | `/api/rooms/:code/join` | 以暱稱加入 `{ name }` |
| POST | `/api/rooms/:code/reclaim` | 換裝置申請回到座位 `{ name }` |
| GET | `/ws/:code?token=…` | WebSocket |

### WebSocket 訊息

- 送出：`{ t: 'cmd', cmd: { type, ... }, requestId, expectedVersion }`、`{ t: 'ping' }`
- 收到：`state`（過濾後的畫面資料）、`ack`、`signal`（快捷訊號）、`pong`、`error`、`closed`

## 本機測試

```bash
npm test          # 18 個測試（不需要 Cloudflare 帳號）
npm run typecheck
```

## 部署到 Cloudflare（免費方案，不需綁卡）

**第一次部署請看完整圖文步驟：[`docs/cloudflare-deploy.md`](../docs/cloudflare-deploy.md)**。以下為摘要。

1. 註冊 Cloudflare 帳號，安裝依賴：`npm install`（在專案根目錄）
2. 登入：`npx wrangler login`
3. 設定 token 密鑰（至少 32 字元的隨機字串，只需做一次）：
   `npx wrangler secret put TOKEN_SECRET`
4. 部署：在專案根目錄 `npm run deploy`（先建置 web 再部署）
5. 打開部署後的網址（`https://606-online.<你的帳號>.workers.dev`）就是遊戲首頁；連線測試頁在 `/dev.html`。

本機開發：把 `.dev.vars.example` 複製成 `.dev.vars` 並填入密鑰，執行 `npx wrangler dev`。

## P2 驗收方式（規格 v1.1 第 7 節）

用 3–8 台裝置（或同一台電腦的不同瀏覽器）打開測試頁：

1. 一人建立房間，其他人用房號或邀請連結加入。
2. 全員準備 → 開始 → 確認身分，觀察每個人右側的「我看到的畫面資料」：只有情報員有 `codeMap` 和 `secretCode`。
3. 關掉某人的分頁再打開，應自動重新連線並回到目前階段。
4. 換一個瀏覽器用同一個暱稱「申請回座」，主控輸入座位號核准。
5. 主控關掉分頁超過 60 秒，主控應自動移交給下一位。
