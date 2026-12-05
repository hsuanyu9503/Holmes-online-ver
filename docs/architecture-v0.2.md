# 606 情報局｜Online Rebuild 架構討論稿 v0.2（Cloudflare 版）

**文件定位**：架構審查後的修訂稿，供確認技術選型與分階段規劃；**仍非最終開發規格**，規則細節以 P0a「規則凍結文件」為準。
**日期**：2026-12-04　**前版**：v0.1（Firebase 版）

---

## v0.1 → v0.2 變更摘要

| 項目 | v0.1 | v0.2 |
|---|---|---|
| 遊戲伺服器 | Firebase Cloud Functions（需 Blaze、綁卡） | **Cloudflare Durable Objects**：每個房間一個權威伺服器物件 |
| 即時同步 | Firebase Realtime Database | **WebSocket（Durable Object 直接推送）**，不使用 RTDB |
| 資料儲存 | RTDB 公開／私有／serverOnly 路徑 | **Durable Object 內建 SQLite**；秘密只存在伺服器端 |
| 權限控管 | RTDB Security Rules | **伺服器端 `project()`**：依身分逐一產生每個連線可見的資料 |
| 競態處理 | RTDB transaction + 冪等鍵 | Durable Object **單執行緒依序處理** + 冪等鍵 |
| 計時推進 | 玩家 tick + Cloud Tasks | **Durable Object alarm** |
| 身分 | Firebase 匿名登入 | **伺服器簽發的玩家 token**（等同匿名登入） |
| 網站託管 | Firebase Hosting / GitHub Pages | **Cloudflare Workers 靜態資源** |
| 語音 | LiveKit Cloud | **LiveKit Cloud（已定案，2026-12-05）**，包在 `VoiceProvider` 介面後 |
| 費用目標 | Blaze 預算通知 | **全部使用免費方案、不綁信用卡** |
| 人數 | 2–8 | **3–8**（依 v2.8 規則） |
| 角色 | — | 只有情報員、臥底；**不加入局內人** |
| 觀戰 | 待定 | **不做** |
| 卡片編輯器 | 待定 | **延後**；一期使用內建題庫，資料結構先預留 |

---

## 0. 核心決策與邊界

- 重製的是**全連線版本**，只有兩種房間：**遠距純文字**、**遠距純語音**。不含近距模式與教學功能。
- 使用情境：**朋友間私下遊玩**，不做大範圍公開發布；所有服務以**免費方案、不綁信用卡**為前提。
- **功能規則參照 v2.8.0 Stable**，但不搬移 Supabase SQL、RPC 或前端程式；舊碼只用來驗證規則、行為與素材。
- **美術風格以教學版（`hsuanyu9503/holmes-ver.student` repo 內 `606-classroom/`）為唯一設計參考**，不沿用舊連線版介面。
- 先完成規格與規則凍結，再依里程碑逐步開發與驗收，**不一次產生整站**。
- 不做：局內人角色、觀戰、錄音、語音轉文字、語音內容保存。
- 延後：卡片編輯器（需搭配正式登入，避免卡庫隨匿名身分遺失）。

## 1. 遊戲規則

### 1.1 保留的既有核心（依 v2.8.0）

- **情報盤**：3×3 與 4×4；每張情報卡 9／16 格內容，**每輪抽卡後由伺服器以 Fisher-Yates 洗牌重排位置**。
- **雙色骰與代碼表**：
  - 3×3：第一顆骰 1–6、第二顆 1–3，共 18 種組合；9 組代號（A1–C3）各出現 2 次。
  - 4×4：第一顆骰 1–8、第二顆 1–6，共 48 種組合；16 組代號（A1–D4）各出現 3 次。
  - 對照表每輪由伺服器隨機產生，擲骰結果查表得到本輪機密代號。
- **角色**：情報員、臥底（每輪 1 名）。
- **人數**：3–8 名玩家；主控可只主持或兼任玩家；主持方式分自動、手動。
- **流程**：身分確認 → 擲骰 → 輪流給線索 → 自由討論（手動或限時 3／5／8／10 分鐘）→ 秘密投票 → 平票決選 → 揭曉臥底 → 臥底猜代號 → 勝負 → 下一輪。
- **房間**：建立、六碼加入（字元集排除易混淆字）、邀請分享、重連恢復、關閉。

### 1.2 投票與勝負（v2.8 行為，列入黃金測試）

- 每人每輪一票，**不可投給自己**，重複投票拒絕。
- 第一輪最高票唯一 → 指認該座位；最高票並列 → 進入第二輪，**只能投並列者**。
- 第二輪仍並列 → 結果為 `tie`（臥底勝）；完全沒人投票 → `no_votes`。
- 票數統計：第一輪結束後才公開第一輪統計；第二輪封存後才公開第二輪統計。
- 臥底**不論是否被指認**，都進入猜代號階段。
- **勝負**：「投票正確指認臥底」**且**「臥底猜錯代號」→ 情報員勝；其餘情況 → 臥底勝。

### 1.3 可見範圍（v2.8 行為，新版照搬）

| 資料 | 主控（只主持） | 情報員 | 臥底（含主控兼臥底） |
|---|---|---|---|
| 自己的角色 | — | ✓ | ✓ |
| 代碼對照表 | ✗ | ✓ | ✗ |
| 機密代號 | ✗ | ✓（骰子動畫結束後） | ✗ |
| 骰子點數 | 動畫結束後公開 | 同左 | 同左 |
| 情報卡內容 | 線索階段起公開 | 同左 | 同左 |
| 臥底是誰 | 揭曉階段起 | 揭曉階段起 | 自己知道 |
| 個別選票 | ✗（永不公開） | ✗ | ✗ |
| 答案格 | 結算階段 | 結算階段 | 結算階段 |

**主持權不等於讀取秘密的權限**：主控不論是否兼任玩家，都不會因為主控身分而收到任何秘密資料。

### 1.4 v0.2 新確認的規則（數值待 P0a 確認）

| 情境 | 規則 |
|---|---|
| 輪到的玩家斷線 | 斷線超過 **30 秒**自動略過該座位線索 |
| 自動主持的投票 | 投票時限 **90 秒**，逾時以已投選票計算 |
| 臥底猜代號 | 時限 **60 秒**，逾時視為猜錯 |
| 臥底中途離開 | **本輪繼續**；猜代號階段臥底不在 → 視為猜錯 |
| 文字紀錄保留 | **保留到該輪結束**（結果畫面可看），進入下一輪或關房時刪除 |
| 語音房間的文字 | 不開放自由文字；只提供**預設快捷訊號**（如「聽不到」「麥克風有問題」），以固定代碼傳送，不能作為線索 |

### 1.5 兩種房間的差異

| 維度 | 純文字房間 | 純語音房間 |
|---|---|---|
| 線索 | 輪流輸入 1–80 字 | 輪流口述，只送出「完成」事件 |
| 自由討論 | 文字聊天室（經 WebSocket，由伺服器檢查後轉發） | 多人語音 |
| 紀錄 | 文字線索、聊天訊息（保留到該輪結束） | **只有**完成／略過、時間、座位 |
| 進入投票 | 關閉聊天輸入 | 強制結束語音連線 |
| 外部服務 | 無 | RealtimeKit（或 LiveKit） |

---

## 2. 技術選型

### 2.1 一期架構

```text
瀏覽器（React + Vite + TypeScript）
   │  HTTPS：建立身分、建房、加入
   │  WebSocket：所有遊戲指令與狀態推送
   ▼
Cloudflare Worker（路由、驗證玩家 token、託管靜態網頁）
   │
   ▼
Durable Object：GameRoom（每個房間一個）
   ├─ 權威遊戲狀態（記憶體 + 內建 SQLite）
   ├─ game-core：reduce() 判定、project() 產生每人可見資料
   ├─ alarm：計時與自動推進
   └─ VoiceProvider ──► LiveKit Cloud（已定案）
```

| 元件 | 用途 |
|---|---|
| **TypeScript + React + Vite** | 前端；設計系統元件獨立；支援桌面、iPad、手機 |
| **Cloudflare Worker** | 靜態網頁、HTTP API、WebSocket 升級、語音 webhook 入口 |
| **Durable Object `GameRoom`** | 每房一個；唯一可信任的遊戲裁決端；保存秘密；推送狀態 |
| **Durable Object SQLite** | 房間狀態持久化，物件重啟後可恢復 |
| **RealtimeKit／LiveKit** | 純語音房間的語音傳輸；由 GameRoom 管理權限 |

### 2.2 不採用的方案與理由

| 方案 | 不採用的理由 |
|---|---|
| Firebase Blaze + Cloud Functions（v0.1） | 需綁信用卡；預算通知不是硬性上限 |
| Firebase 免費版 + Cloudflare Worker | 要維護兩個平台；無法使用 Admin SDK，需自寫 REST 與 ETag 重試 |
| 主控裝置保管秘密 | 主控兼臥底時可偷看，違反核心安全要求 |
| 純前端加密協定（承諾—揭示等） | 複雜度過高，不符效益 |

### 2.3 免費額度與用量估算

| 服務 | 免費額度（2026-12 查詢） | 本遊戲估算 |
|---|---|---|
| Workers | 每天 100,000 次請求；每次請求 CPU 上限 10 ms；靜態資源請求不計費 | 遊戲判定、token 簽章都是輕量運算 |
| Durable Objects | 每天 100,000 次請求、13,000 GB-s 執行時間；超過則該類操作失敗，不扣款 | 一局 30 分鐘約 225 GB-s（未計休眠節省），約每天 50 局以上 |
| RealtimeKit | 每月 10,000 分鐘純語音參與者時間 | 6 人 × 20 分鐘 ≈ 120 分鐘／局，約每月 80 局 |
| LiveKit（備案） | 每月 5,000 分鐘 WebRTC，用完即停 | 約每月 40 局 |

**待驗證**：RealtimeKit 在免費帳號超過額度時是停止服務還是需要付費（見第 7 節）。
**保護機制**：GameRoom 累計當月語音分鐘數，接近上限時提示；達到上限時提示改用文字房，而非讓連線失敗。

---

## 3. 安全模型

1. **秘密只存在 GameRoom 內**：臥底座位、代碼對照表、機密代號、洗牌結果、個別選票、臥底猜測、亂數，永遠不送到不該看到的用戶端。
2. **`project(state, viewer)` 是唯一出口**：伺服器推送給每個連線的資料，一律經過這支純函式依身分過濾；可見範圍規則集中在一處，可完整單元測試。
3. **用戶端不能直接改狀態**：所有操作都是「指令」，由 GameRoom 驗證身分、座位、模式、階段、輪次、版本後才執行。
4. **洩漏矩陣測試**：4 種身分（主控只主持、主控兼情報員、主控兼臥底、一般玩家）× 每個階段 × 每個欄位，逐一斷言不可見資料不會出現在推送內容中。
5. **亂數**：正式環境使用 `crypto.getRandomValues`；測試時注入固定種子以重現骰面與洗牌。
6. **濫用防護**：建房與加入的頻率限制；房間代碼錯誤次數限制；聊天每人每秒 1 則；指令冪等。
7. **密鑰管理**：語音服務 API token 存為 Worker secret，絕不打包進網頁。
8. **Log 規範**：log 不得印出任何秘密欄位。
9. **營運規則**：Cloudflare 帳號擁有者理論上可透過後台與 log 存取資料，開發者本人不以正式環境的管理身分下場遊玩。
10. **UI 隱藏不等於安全**：所有限制都在伺服器端成立，前端只負責呈現。

---

## 4. 遊戲狀態機

### 4.1 階段（沿用 v2.8 命名）

`lobby → identity → dossier → clue → chat → vote_pending → vote_1 → vote_2 → vote_result → reveal → guess → answer → (下一輪 identity ｜ closed)`

### 4.2 各階段摘要（細節於 P0a 補齊：進入條件、操作者、可見資料、逾時、失敗重試、重連畫面）

| 階段 | 可操作者 | 離開條件 | 自動主持的計時 |
|---|---|---|---|
| `lobby` | 主控：設定、開始；玩家：加入、準備 | 3–8 人且主控開始 | — |
| `identity` | 玩家：確認身分（準備） | 全員確認 → 伺服器擲骰 | — |
| `dossier` | — | 骰子動畫結束後放行代號；再抽卡洗牌 | 3 秒放行骰值與代號；4 秒進入線索 |
| `clue` | 當前座位：提交文字／完成口述；主控：略過 | 所有座位完成或略過 | 斷線 30 秒自動略過 |
| `chat` | 玩家：聊天或語音；主控：暫停、恢復、結束 | 主控結束，或限時到期 | 依設定 3／5／8／10 分鐘 |
| `vote_pending` | 主控：開始投票 | 主控開始（自動主持直接跳過） | — |
| `vote_1` / `vote_2` | 玩家：投票；主控：提前封存 | 全員投完或封存 | 90 秒 |
| `vote_result` | — | 顯示結果 | 6 秒 |
| `reveal` | — | 公開臥底 | 6 秒 |
| `guess` | 臥底：提交代號或放棄 | 提交、放棄或逾時 | 60 秒 |
| `answer` | 主控：下一輪、關房 | 主控操作 | — |

### 4.3 原則

- 所有階段轉換由 GameRoom 判定；前端不依賴裝置時間或本機亂數。
- 截止時間存伺服器時間；前端以伺服器推送的 `serverNow` 校正倒數顯示。
- 只在 `clue` 階段接受當前座位的線索；文字房間不接受「口述完成」，語音房間不接受文字線索。
- 討論暫停後拒絕新聊天訊息、撤回語音發言權；恢復後不自動替玩家開麥。

---

## 5. 通訊介面

### 5.1 HTTP（Worker）

| 端點 | 用途 |
|---|---|
| `POST /api/session` | 首次進站，簽發玩家 ID 與 token |
| `POST /api/rooms` | 建立房間（回傳房號與房間 ID） |
| `POST /api/rooms/join` | 以六碼房號加入，取得座位 |
| `GET /ws/:roomId` | 升級為 WebSocket，連到該房間的 GameRoom |
| `POST /api/voice/webhook` | 語音服務 webhook（驗證簽章後轉給對應 GameRoom） |

### 5.2 WebSocket 指令（用戶端 → 伺服器）

格式：`{ cmd, payload, requestId, expectedVersion }`

`setReady`、`startRound`、`submitTextClue`、`completeVoiceClue`、`skipClue`、`sendChat`、`sendQuickSignal`、`controlDiscussion`、`startVote`、`castVote`、`finishVote`、`submitGuess`、`nextRound`、`closeRoom`、`requestSeatReclaim`、`approveSeatReclaim`、`removePlayer`、`joinVoice`

### 5.3 WebSocket 推送（伺服器 → 用戶端）

| 類型 | 內容 |
|---|---|
| `state` | 經 `project()` 過濾後的完整快照（含 `version`、`serverNow`） |
| `chat` | 新聊天訊息（僅文字房間） |
| `ack` / `error` | 對應 `requestId` 的結果；`STALE` 表示版本過舊，需以最新快照為準 |
| `voice` | 語音加入憑證、發言權變更通知 |

### 5.4 競態與冪等

- GameRoom 依序處理指令，同一房間不會同時執行兩個指令。
- `requestId` 已處理過 → 直接回傳上次結果（防雙擊、斷線重送）。
- `expectedVersion` 不符 → 回傳 `STALE`。
- 最後一票在同一個指令中觸發計票。

---

## 6. GameRoom 內部資料（概念模型，非最終 schema）

```text
room        { roomId, code, mode(text|voice), boardSize, hostId, hostPlays,
              hostMode(auto|manual), discussionMode, discussionSeconds,
              phase, round, version, deadlineAt, paused }
seats       { seat, playerId, name, ready, online, joinedAt }
secret      { undercoverSeat, codeMap, secretCode, dice, cardSnapshot }   # 僅伺服器
clues       { round, seat, method(text|voice), text?, skipped, at }
chat        { round, id, seat, text, at }                                 # 該輪結束即刪除
ballots     { round, ballotRound, playerId, targetSeat }                  # 僅伺服器
guess       { round, code? }                                              # 僅伺服器
requests    { playerId, requestId, result }                               # 冪等紀錄，定期清除
voice       { meetingId, epoch, speakers[], monthlyMinutes }
reclaims    { seat, newPlayerId, requestedAt }
```

- 狀態寫入內建 SQLite；物件重啟（含部署）後自動恢復，連線中的玩家自動重連。
- **alarm** 只設一個：永遠指向下一個最近的截止時間（骰子放行、討論到期、投票逾時、斷線略過、閒置關房）。
- 閒置 24 小時自動關房並清除資料。
- 卡片資料預留 `ownerId` 欄位：內建題庫為空值，日後卡片編輯器使用。

---

## 7. 語音整合

### 7.1 `VoiceProvider` 介面

遊戲核心只依賴下列操作，不直接依賴特定語音服務：

| 操作 | 說明 |
|---|---|
| `ensureSession(roomId)` | 建立或取得該房間的語音會議 |
| `issueJoin(playerId)` | 為合法玩家產生加入憑證（初始只能收聽） |
| `setSpeakers(playerIds[])` | 設定目前允許發言的人（宣告式，可重複呼叫） |
| `endSession(roomId)` | 強制所有人離開並停用會議 |

### 7.2 發言權規則

- 加入時只有收聽權。
- `clue` 階段：只有當前座位可以發言。
- `chat` 階段：所有玩家可自行開麥；暫停時全部撤權。
- 進入投票、關房：`endSession`（不依賴逐人撤權）。
- 文字房間一律不簽發語音憑證。
- 前端偵測到階段變更時先自行靜音，伺服器同步撤權。

### 7.3 對帳與失敗處理

- 每次發言權變更 `epoch + 1`，GameRoom 呼叫 `setSpeakers()`；失敗時以 alarm 退避重試。
- 有玩家加入語音（webhook）時立即對帳，防止持舊憑證者保有權限。
- 遊戲狀態與語音權限之間沒有原子交易，設計上以「宣告式對帳 + 投票時強制結束」收斂；不宣稱絕對即時。
- 發言權屬於**公平性規則**，不是秘密保護；秘密資料完全不經過語音服務。

### 7.4 兩種實作

> **2026-12-05 決定**：語音採用 **LiveKit Cloud（免費 Build 方案，不綁卡）**。RealtimeKit 啟用時要求綁信用卡，不符合全免費原則；LiveKit 驗證 T1–T6 全數通過，見 `docs/decisions/voice-provider.md`。

| | RealtimeKit（首選） | LiveKit（備案） |
|---|---|---|
| 加入 | 後端 Add Participant，指定「聆聽」preset，取得 authToken | 簽發 token，`canPublish: false` |
| 換發言人 | 以 Edit Participant 改 preset（**待驗證能否即時生效**）；不行則改為踢出再加回 | `UpdateParticipant` 改權限 |
| 強制結束 | Kick all participants + 會議設為 INACTIVE | `DeleteRoom` |
| 多分頁 | 以 custom participant ID 綁定玩家 ID | identity 綁定玩家 ID，重複連線會踢掉舊連線 |

### 7.5 P4 前的技術驗證（1–2 天）

1. Edit Participant 修改 preset 後，通話中是否即時生效。
2. 換發言人的延遲（目標 1 秒內）。
3. 免費額度用完時的行為：停止服務或要求付費。
4. webhook 種類與簽章驗證方式。

**通過** → 採用 RealtimeKit；**不通過** → 改接 LiveKit，只替換 `VoiceProvider` 實作。

---

## 8. 身分、重連與房間管理

| 情境 | 處理方式 |
|---|---|
| 首次進站 | 伺服器簽發玩家 ID 與 token，存在瀏覽器 localStorage |
| 換瀏覽器、清除資料、從 LINE 內建瀏覽器開啟 | 會被視為新身分；新身分以原暱稱「申請回到座位」，主控核准後重新綁定；自動主持且主控不在線時，由房內其他玩家同意 |
| 同一身分多分頁 | 共用同一座位；全部連線斷開才算離線；指令冪等；語音只保留一個連線 |
| 網路斷線 | 前端自動重連並取得最新快照；回到該階段的對應畫面 |
| 主控斷線 | 自動主持不受影響；手動主持時主控離線超過設定時間，改為自動主持 |
| 玩家離開 | 線索階段依 30 秒規則略過；臥底離開見 1.4 |
| 房間結束 | 主控關房，或閒置 24 小時自動關房並刪除資料 |

---

## 9. 前端與美術

### 9.1 前端模組

```text
web/src/
  app/                # 路由、啟動、環境設定
  net/                # session、WebSocket 連線與自動重連、指令送出
  state/              # 接收快照、版本比對
  features/lobby/
  features/room/
  features/identity/
  features/dice-dossier/
  features/clues/
  features/discussion-text/
  features/discussion-voice/
  features/vote/
  features/reveal-result/
  features/host-console/
  components/ui/
  design/             # 教學版 design tokens、素材對照
```

### 9.2 教學版視覺盤點（來源：`606-classroom/public`）

| 類別 | 內容 |
|---|---|
| 底色 | `#071a1e`、`#0c272c`、`#123a40`（深藍綠）；面板 `rgba(9,33,38,.86)` |
| 金色 | `#d8b06a`；亮 `#f6dc9f`；暗 `#9c6f2c`；線條 `rgba(216,176,106,.55)` |
| 文字 | 主文字 `#f3ead6`；次要 `#a9bab4`；米色卡面 `#fbefd2`、`#ecd39d`；深色字 `#2a1c0c` |
| 骰子色 | 藍 `#4e8fe0`／`#1d4f9a`；紅 `#e2594f`／`#93231d` |
| 狀態色 | 成功 `#7fd1a0`；警示 `#e46d5c` |
| 字體 | 標題 Noto Serif TC（600–900，字距 .06–.3em）；內文 Noto Sans TC（400–900） |
| 圓角 | 16px |
| 元件 | 金框面板、米色箭頭標籤按鈕、金框身分卡（情報員、臥底各男女版）、大型代號框、膠囊狀狀態標籤 |
| 動畫 | `code-in`（模糊淡入放大）、`bump`、`breathe`、`dot`、骰子跳動約 2.6 秒 |
| 圖片 | `agent-f/m`、`spy-f/m`、`card-back`、`end-agents`、`end-spy`、`end-spy-reverse`（WebP）；`insider` 不使用 |

### 9.3 需延伸設計的元件（使用上述 token，不另創風格）

聊天室、文字線索列表、語音面板與發言權提示、快捷訊號按鈕、秘密投票、平票決選、猜代號輸入、連線版主控台、斷線／重連提示、申請回到座位流程。

### 9.4 待確認

- 圖片素材授權：是否可用於連線版、是否為 AI 生成、使用條款。
- 字體改為自行託管或沿用 Google Fonts。

### 9.5 驗收原則

手機、iPad、桌面、主控兼玩家，每種情境都需規格與截圖驗收；畫面好看不等於功能通過。

---

## 10. 部署與維運

- **工具**：Wrangler；環境分 `dev`、`prod` 兩組（各自的 Durable Object 命名空間與語音 App）。
- **流程**：原始碼放 GitHub；GitHub Actions 執行測試後部署；PR 使用預覽版本網址驗收。
- **回退**：保留版本紀錄，必要時以 `wrangler rollback` 回到上一版。
- **注意**：部署會讓 Durable Object 重新啟動、玩家短暫斷線後自動重連；**有對局進行時不部署**。
- **監控**：Workers／Durable Objects 每日用量、語音每月分鐘數；接近免費額度時在主控台顯示提示。

## 11. 專案結構

```text
packages/
  game-core/       # 純 TypeScript：reduce()、project()、規則、亂數注入；不依賴 Cloudflare
  shared-types/    # 前後端共用：指令與推送格式（zod schema）
worker/
  src/index.ts     # 路由、session、靜態資源
  src/game-room.ts # Durable Object：載入／保存狀態、指令處理、alarm、推送
  src/voice/       # VoiceProvider：realtimekit.ts、livekit.ts
  wrangler.jsonc
web/               # React + Vite 前端
tests/
  core/            # 黃金測試、洩漏矩陣（純函式）
  room/            # Durable Object 整合測試（本機模擬環境）
  e2e/             # Playwright 多瀏覽器對局
```

---

## 12. 開發里程碑與驗收 Gate

| 階段 | 內容 | 驗收 Gate |
|---|---|---|
| **P0a 規則凍結** | 由 v2.8 SQL 整理狀態機表與約 40 個黃金測試案例 | 使用者逐條確認 |
| **P0b 視覺凍結** | design tokens、元件清單、缺少元件草圖 | 使用者確認風格 |
| **P1 game-core** | 純 TypeScript 的 `reduce()` 與 `project()` | 黃金案例全數通過；洩漏矩陣通過 |
| **P2 連線骨架** | session、建房／加入、WebSocket、重連、在線狀態、座位回收 | 3–8 人跨裝置；斷線恢復；不洩漏秘密 |
| **P3 文字模式** | 線索、聊天、計時、投票、決選、猜代號、結算 | 完整多人對局；同時投票、雙擊、重送測試 |
| **P4-spike 語音驗證** | 第 7.5 節四項驗證（可與 P3 並行） | ✅ 已完成：採用 LiveKit |
| **P4 語音模式** | 加入憑證、發言權對帳、webhook、強制結束、額度保護 | 兩台以上實機：非當輪無法發言、換人撤權、舊憑證重連無額外權限 |
| **P5 美術整合** | 套用 tokens、RWD、動畫、素材 | 手機／iPad／桌面截圖比對 |
| **P6 發行** | CI、部署流程、回退演練、用量監控 | 從零重建與回退演練通過 |

每個階段都附程式差異、測試報告、已知限制與回退方式；不得先宣稱 Stable 再補核心安全測試。

---

## 13. 待確認與待驗證

| # | 項目 | 狀態 |
|---|---|---|
| 1 | 1.4 節各項逾時數值（30／90／60 秒） | P0a 確認 |
| 2 | 自動主持時，玩家在線但不提交線索，是否也要時限 | P0a 確認 |
| 3 | 聊天訊息長度上限（暫定 1–200 字） | P0a 確認 |
| 4 | 下一輪是否重新分配座位順序、是否換主控 | P0a 確認 |
| 5 | RealtimeKit 即時改權限、延遲、額度行為 | P4-spike |
| 6 | 圖片素材授權、字體託管方式 | P0b 確認 |
| 7 | 卡片編輯器與正式登入方式（例如 Google 登入） | 延後至一期之後 |

## 14. 依據

- 舊版規則：`606-intelligence-v2.8.0-stable-deploy.zip`（README、RELEASE_NOTES、TESTING、`online-v2.8.0-stable.js`、`voice-v2.8.0-stable.js`、完整建置 SQL、`intel606-voice-token` Edge Function）。
- 教學版美術：`https://github.com/hsuanyu9503/holmes-ver.student` 之 `606-classroom/`（CSS、圖片、`docs/screenshots/`）。
- Cloudflare Workers 價格與限制：https://developers.cloudflare.com/workers/platform/pricing/ 、https://developers.cloudflare.com/workers/platform/limits/
- Durable Objects 價格與免費方案：https://developers.cloudflare.com/durable-objects/platform/pricing/ 、https://www.cloudflare.com/plans/
- RealtimeKit：https://developers.cloudflare.com/realtime/realtimekit/pricing/ 、https://developers.cloudflare.com/realtime/realtimekit/concepts/participant 、https://developers.cloudflare.com/realtime/realtimekit/core/end-a-session
- LiveKit：https://livekit.com/pricing 、https://docs.livekit.io/deploy/admin/quotas-and-limits/
