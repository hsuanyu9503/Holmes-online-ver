# @606/game-core

606 情報局連線版的**遊戲核心**：純 TypeScript，不依賴 Cloudflare、瀏覽器或 Node 的任何 API。之後的遊戲伺服器（Durable Object）和前端都建立在它上面。

規則依據：《P0a 規則凍結文件 v1.0》、《規格文件 v1.1》。

## 兩支主要函式

```ts
import { createRoom, reduce, project, nextDeadline } from '@606/game-core';

// 1. 判定：收到一個指令，回傳新狀態（純函式，時間與亂數都由外部注入）
const out = reduce(state, { actor: playerId, command: { type: 'castVote', targetSeat: 3 }, requestId, expectedVersion },
                   { now: Date.now(), rng });
// out.result  → { ok: true } 或 { ok: false, error: 'SELF_VOTE' }
// out.state   → 新狀態（失敗時原封不動）
// out.effects → 需要伺服器另外處理的事（語音發言權、快捷訊號廣播、關房）

// 2. 投影：決定某位玩家能看到什麼（秘密只在這裡決定給或不給）
const view = project(state, playerId, Date.now());

// 計時：伺服器把 alarm 設在下一個截止時間，時間到送 { type: 'tick' }
const at = nextDeadline(state);
```

## 檔案

| 檔案 | 內容 |
|---|---|
| `src/types.ts` | 狀態、指令、錯誤碼、效果的型別 |
| `src/codes.ts` | 代碼對照表（48 格）、骰子、代號與格子換算 |
| `src/decks.ts` | 內建 10 組題庫、同場不重複抽題 |
| `src/rng.ts` | 測試用可重現亂數、Fisher-Yates 洗牌 |
| `src/reducer.ts` | 狀態機：所有指令的驗證與階段轉換、計時推進 |
| `src/project.ts` | 可見範圍投影（P0a 第 6 節矩陣） |
| `test/golden.test.ts` | 黃金測試案例 G01–G52 |

## 執行

需要 Node 22 以上，以及 `tsx`、`typescript`。

```bash
npm run typecheck   # tsc 型別檢查
npm test            # 執行 52 個黃金測試
```

## 設計重點

- **秘密只存在伺服器的狀態裡**：臥底座位、代碼表、機密代號、個別選票都不會出現在任何人的投影中，除非規則允許（洩漏測試 G42–G47）。
- **主持權不等於讀取秘密的權限**：主控的投影與一般玩家走同一套規則。
- **錯誤不改變狀態**：任何驗證失敗都回傳原狀態，版本號不變。
- **冪等**：同一個 `requestId` 重送，回傳第一次的結果，不重複記錄。
- **計時以伺服器時間為準**：一次 tick 可能跨過多個截止時間，每個轉換都以它自己的到期時間計算，結果與 tick 的頻率無關。

## 正式環境注意

- `rng` 請注入以 `crypto.getRandomValues` 實作的版本；`seededRng` 只用於測試。
- 狀態可直接用 `JSON.stringify` 存入 Durable Object 的 SQLite。
