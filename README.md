# 606 情報局 Online

朋友間遊玩的多人推理遊戲連線版。架構：Cloudflare Workers + Durable Objects，語音使用 RealtimeKit（備案 LiveKit）。

| 目錄 | 階段 | 內容 |
|---|---|---|
| `packages/game-core` | P1 ✅ | 純 TypeScript 遊戲核心：狀態機、可見範圍投影、52 個黃金測試 |
| `worker/` | P2 ✅ | Worker 與 GameRoom Durable Object、WebSocket、斷線重連、計時；連線測試頁與部署說明見 `worker/README.md` |
| `web/` | P3 起 | React + Vite 前端（待開發） |

規格文件放在 `docs/`：規格文件 v1.1、P0a 規則凍結文件 v1.0、架構討論稿 v0.2。視覺規範見「606 情報局」設計系統。
