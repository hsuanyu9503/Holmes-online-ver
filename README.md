# 606 情報局 Online

朋友間遊玩的多人推理遊戲連線版。架構：Cloudflare Workers + Durable Objects，語音使用 LiveKit Cloud（免費 Build 方案，不綁卡）。

| 目錄 | 階段 | 內容 |
|---|---|---|
| `packages/game-core` | P1 ✅ | 純 TypeScript 遊戲核心：狀態機、可見範圍投影、黃金測試；`voice.ts` 由狀態推導誰可以發言 |
| `worker/` | P2 ✅（實機驗收通過） | Worker 與 GameRoom Durable Object、WebSocket、斷線重連、計時；`src/voice/` 為 P4 語音控制（LiveKit 權限同步、分鐘計量） |
| `web/` | P3 ✅、P4 | React + Vite 前端：首頁、建房、加入、等待區、邀請分享、主控工具列；身分確認、3D 擲骰、按住看代號、情報卡、輪流線索、輪到你提示；聊天討論、秘密投票與決選、揭曉、猜題、結算、規則說明；語音面板（加入、開關麥、按住說話、快捷訊號、無麥克風）；我的題組（Google 登入、卡片編輯器）、現場模式公共螢幕；`public/dev.html` 連線測試頁 |

規格文件放在 `docs/`：規格文件 v1.1、P0a 規則凍結文件 v1.0、架構討論稿 v0.2。視覺規範見「606 情報局」設計系統。

## 安裝到手機主畫面

網站可以安裝成 App（PWA），安裝後從主畫面打開沒有網址列，圖示是金色羅盤「606」。

| 手機 | 步驟 |
|---|---|
| Android | 用 **Chrome** 開啟遊戲網址 → 右上角「⋮」→「安裝應用程式」（或畫面下方跳出的「安裝」） |
| iPhone／iPad | 用 **Safari** 開啟遊戲網址 → 下方「分享」→「加入主畫面」→「加入」 |

- 從 LINE 點開的連結會在 LINE 內建瀏覽器裡，無法安裝：先點右上角選「用預設瀏覽器開啟」（iPhone 選「用 Safari 開啟」）。
- 之前用「建立捷徑」加過的舊圖示是灰色「W」，請先刪掉再重新安裝。
- 圖示與設定檔：`web/public/manifest.webmanifest`、`web/public/icons/`、`web/public/sw.js`（只提供離線提示頁，不快取遊戲資料與 `/api`、`/ws`）。

## 常用指令（在專案根目錄）

| 指令 | 用途 |
|---|---|
| `npm install` | 安裝依賴 |
| `npm test` | 執行所有測試 |
| `npm run deploy` | 建置前端並部署正式網站（合併 PR 後 GitHub 也會自動部署） |
| `npm run deploy:staging` | 部署測試網站 `606-online-staging` |
| `npm run typecheck` | 型別檢查（遊戲核心、Worker、前端） |
| `npm run e2e` | 端對端測試（需先 `npx playwright install chromium`） |
| `npm run dev:worker` ＋ `npm run dev:web` | 本機開發（兩個終端機） |

部署教學：`docs/cloudflare-deploy.md`；營運（自動部署、回退、用量）：`docs/operations.md`；演練：`docs/rebuild-drill.md`；Google 登入：`docs/google-login-setup.md`；語音設定：`docs/voice-setup.md`（驗證紀錄：`docs/voice-spike.md`）。
