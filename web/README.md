# @606/web — 前端（React + Vite）

手機直向為主的遊戲畫面，樣式取自「606 情報局」設計系統（芫荽字體、深藍綠 × 金色）。

| 路徑 | 內容 |
|---|---|
| `src/net/` | HTTP API、玩家身分、WebSocket 連線（自動重連、ack 對應、時鐘校正）、錯誤中文對照 |
| `src/screens/Home.tsx` | 首頁、建立房間 |
| `src/screens/Room.tsx` | 加入／申請回座、等待區、遊戲中（P3-2 起）、主控工具列 |
| `src/ui/` | 共用元件：標題橫匾、分段按鈕、QR Code、邀請分享、設定表單、對話框 |
| `src/lib/qr.ts` | 自帶的 QR Code 產生器（不需外部套件） |
| `public/dev.html` | P2 連線測試頁（除錯用） |
| `public/spike.html` | P4 語音驗證頁（驗證後移除） |

## 指令

```bash
npm run dev        # Vite 開發伺服器（另開終端機執行 worker 的 npm run dev）
npm run build      # 輸出到 dist/，由 Worker 提供
npm run typecheck  # 型別檢查（需先 npm install 取得 @types/react）
npm test           # QR 單元測試
npm run e2e        # 端對端測試：3 位玩家從建房到開始（需要 Playwright 與 esbuild）
```

端對端測試在本機啟動一個 HTTP 伺服器，把 `/api` 與 WebSocket 接到行程內的 Worker／GameRoom，不需要 Cloudflare 帳號。
