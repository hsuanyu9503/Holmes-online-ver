# 決定紀錄：語音服務採用 LiveKit Cloud

- **日期**：2026-12-05
- **狀態**：已定案
- **取代**：架構 v0.2／規格 v1.1 的「RealtimeKit 首選、LiveKit 備案」

## 背景
語音模式需要「只有輪到的人能說話」，且發言權由伺服器（GameRoom）在通話中即時切換，玩家端無法自行繞過。專案原則是全部使用免費方案、不綁信用卡。

## 為什麼不用 RealtimeKit
啟用 Cloudflare Realtime 時要求填寫信用卡，採用量計費、超額按月扣款，沒有硬上限，違反「不綁卡」原則。

## 為什麼用 LiveKit Cloud
- 免費 **Build** 方案不需信用卡；每月 5,000 分鐘 WebRTC，**用完即停止服務、不扣款**。
- 權限由伺服器簽發的 token 與 RoomService `UpdateParticipant` 控制；收回 `canPublish` 時伺服器會自動取消該參與者已發布的音軌。
- Worker 端不需額外套件：以 WebCrypto 簽 HS256 token，以 HTTP 呼叫 Twirp API。

## 驗證結果（P4-spike，`docs/voice-spike.md`）

| 測試 | 結果 |
|---|---|
| T1 聆聽者不能開麥 | 通過 |
| T2 通話中改成發言者即時生效 | 通過 |
| T3 通話中收回發言權 | 通過 |
| T4 切換延遲 1 秒內 | 通過 |
| T5 踢出／刪除房間 | 通過 |
| T6 免費額度（Build 方案、未綁付款方式） | 通過 |

## 正式實作注意事項
1. 刪除房間後，仍有效的 token 能讓人加入一個自動建立的新空房間 → 正式版 token 效期設短（例如 5–10 分鐘），斷線重連時由 Worker 重新簽發；房名包含局次，結束後不再簽發。
2. identity 綁定玩家 ID；同一 identity 重複連線會踢掉舊連線，符合「一人一座位」。
3. 聆聽者 token：`canPublish: false`、`canPublishData: false`；發言者只允許 `microphone` 來源。
4. GameRoom 是唯一能改權限的地方；換發言人時先收回前一位、再開放下一位。
5. 語音分鐘數由 GameRoom 累計，接近每月上限時提示改用文字或現場模式。
6. 驗證用的 `/api/voice-spike/*` 與 `spike.html` 在正式語音模式上線時移除。
