# Cloudflare 部署教學（第一次部署）

把 606 情報局部署到 Cloudflare 免費方案，不需要綁信用卡。整個流程約 20–30 分鐘，之後每次更新只要一行指令。

---

## 0. 準備兩個工具（只做一次）

| 工具 | 下載 | 確認方式（在終端機輸入） |
|---|---|---|
| **Node.js**（選 LTS 版本，22 以上） | https://nodejs.org | `node -v` → 顯示 `v22.x.x` 以上 |
| **Git** | https://git-scm.com/downloads（Mac 第一次輸入 `git` 會自動提示安裝） | `git --version` |

**終端機在哪裡**
- Mac：按 `Command + 空白鍵`，輸入「終端機」或 Terminal。
- Windows：開始選單搜尋「PowerShell」或「終端機」。

> 安裝完 Node.js 後，請把終端機關掉重開，新的指令才會生效。

---

## 1. 註冊 Cloudflare 帳號

1. 打開 https://dash.cloudflare.com/sign-up
2. 輸入 Email 和密碼註冊，到信箱點驗證信。
3. 登入後看到控制台就好，**不需要**加網域、不需要選付費方案。

---

## 2. 合併 P2 的程式碼

P2 的程式碼目前在 Pull Request 裡，先合併到 `main`：

1. 打開 https://github.com/hsuanyu9503/Holmes-online-ver/pull/1
2. 拉到最下面，按綠色的 **Merge pull request** → **Confirm merge**。

---

## 3. 下載程式碼並安裝

在終端機依序輸入（每行按 Enter，等它跑完再輸入下一行）：

```bash
git clone https://github.com/hsuanyu9503/Holmes-online-ver.git
cd Holmes-online-ver
npm install
```

- 如果 repo 是私人的，`git clone` 會要求登入 GitHub，照畫面指示登入即可。
- `npm install` 會下載 Cloudflare 的部署工具 Wrangler，約需 1–2 分鐘。

**（可選）先在自己電腦上跑測試：**

```bash
npm test
```

看到 `pass 52` 和 `pass 15`、`fail 0` 就代表程式正常。

---

## 4. 讓電腦登入 Cloudflare

```bash
cd worker
npx wrangler login
```

1. 瀏覽器會自動打開 Cloudflare 的授權頁面。
2. 按 **Allow**（允許）。
3. 看到「Successfully logged in」就可以關掉瀏覽器分頁，回到終端機。

確認登入成功：

```bash
npx wrangler whoami
```

會顯示你的 Email 和帳號名稱。

---

## 5. 第一次部署

回到專案根目錄（`Holmes-online-ver`），輸入：

```bash
cd ..
npm run deploy
```

> `npm run deploy` 會先建置前端畫面（web），再部署 Worker。P3 起前端獨立成 `web/` 資料夾，**請一律在專案根目錄用 `npm run deploy` 部署**，不要再到 `worker` 資料夾直接 `npx wrangler deploy`（那樣會漏掉前端）。

**第一次部署會問你要取什麼子網域**（`xxx.workers.dev` 的 `xxx`）：

- 輸入一個英文名稱，例如你的英文名字。這是你整個帳號共用的，全世界不能重複，之後不能隨意更改。
- 部署成功後會顯示網址，例如：
  `https://606-online.你的子網域.workers.dev`

> 剛開通子網域的第一分鐘，打開網址可能出現 **523 錯誤**，等一分鐘再重新整理就好。

---

## 6. 設定 token 密鑰（只做一次）

伺服器需要一組密鑰來簽發玩家身分。**沒設定的話，網頁會出現 `SERVER_MISCONFIGURED` 錯誤。**

先產生一組隨機字串（Mac、Windows 都適用）：

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

會印出一長串 64 個字元的英數字，**全部複製起來**。接著輸入：

```bash
cd worker
npx wrangler secret put TOKEN_SECRET
cd ..
```

它會要你輸入值：貼上剛才那串字，按 Enter。看到 `Success` 就完成，馬上生效，不用重新部署。

> 這串密鑰不要貼到聊天室或 GitHub。萬一外流，重新執行這一步換一組新的即可（所有人要重新加入房間）。

---

## 7. 打開網頁驗收

用瀏覽器打開第 5 步的網址，會看到遊戲首頁（P3-1 起）。舊的 P2 連線測試頁仍可用：網址後面加 `/dev.html`。

驗收方式（找 3 台以上裝置，或同一台電腦開不同瀏覽器，例如 Chrome、Edge、Safari、無痕視窗）：

1. 一人輸入暱稱 → 「建立房間」；其他人用房號「加入」，或按「複製邀請連結」傳給別人。
2. 全員按「準備」→ 主控按「開始」→ 每人按「確認身分」。
3. 看右側「我看到的畫面資料」：**只有情報員有 `codeMap` 和 `secretCode`**，臥底和只主持的主控都沒有。
4. 關掉某人的分頁再打開，應自動回到同一個房間、同一個階段。
5. 換一個瀏覽器，用同一個暱稱按「申請回座」，主控輸入座位號按「核准回座」。
6. 主控關掉分頁超過 60 秒，主控應自動移交給下一位。

---

## 之後怎麼更新

程式有更新時（例如 P3 合併之後），在專案資料夾輸入：

```bash
git pull
npm install
npm run deploy
```

---

## 查看狀態與用量

- **控制台**：https://dash.cloudflare.com → 左側 **Workers & Pages**（或 **Compute**）→ **606-online**，可看請求數、錯誤、Durable Objects 用量。
- **即時 log**（排查問題用）：在 `worker` 資料夾輸入 `npx wrangler tail`，然後操作網頁，終端機會即時顯示紀錄；按 `Ctrl + C` 結束。
- 免費方案用量超過上限時，服務會暫停到隔天（UTC 午夜），**不會扣款**。

---

## 常見問題

| 狀況 | 解決方式 |
|---|---|
| `node` 或 `npm` 找不到 | 安裝 Node.js 後要**關掉終端機重開** |
| Windows 出現「因為這個系統上已停用指令碼執行，所以無法載入 npx.ps1」 | 改用 `npx.cmd wrangler ...`，或在 PowerShell 輸入 `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` 後按 Y |
| `wrangler login` 沒有打開瀏覽器 | 把終端機顯示的網址複製到瀏覽器打開 |
| 部署時出現 Authentication error | 重新執行 `npx wrangler login` |
| 網頁顯示 `SERVER_MISCONFIGURED` | 第 6 步的密鑰還沒設定，或字串少於 32 個字元 |
| 打開網址出現 523 | 子網域剛開通，等一分鐘 |
| 部署時出現跟 Durable Objects 或 migrations 有關的錯誤 | 把整段錯誤訊息複製下來回報 |
| 其他任何錯誤 | 把終端機的整段訊息複製下來回報 |
