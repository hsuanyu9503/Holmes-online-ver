// 錯誤碼與名稱的中文對照

const ERRORS: Record<string, string> = {
  NETWORK: '網路連線失敗，請稍後再試',
  NO_ROOM: '找不到這個房間，請確認房號',
  BAD_CODE: '房號格式不正確（六個英數字）',
  UNAUTHORIZED: '身分驗證失敗，請重新整理頁面',
  SERVER_MISCONFIGURED: '伺服器尚未設定完成（TOKEN_SECRET）',
  STALE: '畫面已更新，請再試一次',
  PHASE: '現在不能進行這個操作',
  NOT_HOST: '只有主控可以操作',
  NOT_MEMBER: '你不在這個房間裡',
  PLAYER_COUNT: '需要 3–8 名玩家才能開始',
  NOT_READY: '還有人沒按準備',
  TOO_EARLY: '滿 3 人 30 秒後才能強制開始',
  INVALID_SETTING: '設定值不正確',
  TARGET_OFFLINE: '對方目前不在線',
  NOT_CONFIRMED: '還有人沒確認身分',
  NOT_YOUR_TURN: '還沒輪到你',
  WRONG_MODE: '這個模式不能這樣操作',
  LENGTH: '字數不符合規定',
  PAUSED: '討論已暫停',
  RATE: '操作太快了，請稍等一下',
  CHAT_FULL: '本輪聊天訊息已達上限',
  SELF_VOTE: '不能投給自己',
  INVALID_TARGET: '不能投給這位玩家',
  ALREADY_VOTED: '你已經投過票了',
  NOT_CANDIDATE: '決選只能投給並列的玩家',
  NOT_UNDERCOVER: '只有臥底可以猜題',
  INVALID_CELL: '請選擇一個格子',
  ALREADY_GUESSED: '已經猜過了',
  NO_SUCH_SEAT: '找不到使用這個暱稱的座位',
  NO_REQUEST: '這個回座申請已不存在',
  ROOM_FULL: '房間已滿（最多 8 人）',
  NAME_TAKEN: '這個暱稱已有人使用',
  NOT_PLAYING: '你目前不在本輪遊戲中',
  CODE_EXHAUSTED: '暫時無法建立房間，請再試一次',
  LOGIN_REQUIRED: '請先到「我的題組」用 Google 登入',
  LOGIN_NOT_CONFIGURED: '伺服器尚未設定 Google 登入',
  NO_CUSTOM_DECKS: '你還沒有自訂題組，請先到「我的題組」建立',
  INVALID_DECK: '題組內容不符合規定',
  DECK_LIMIT: '題組已達上限（50 組）',
};

export const errorText = (code: string) => ERRORS[code] ?? `發生錯誤（${code}）`;

export const MODE_NAME = { text: '文字模式', voice: '語音模式', onsite: '現場模式' } as const;
export const HOST_MODE_NAME = { auto: '自動主持', manual: '手動主持' } as const;
export const DECK_SOURCE_NAME = { builtin: '內建題庫', mixed: '內建＋自訂', custom: '只用自訂' } as const;

export const PHASE_NAME: Record<string, string> = {
  lobby: '等待區', identity: '身份認證', dossier: '擲骰', clue: '輪流線索', discussion: '自由討論',
  vote_pending: '準備投票', vote_1: '秘密投票', vote_2: '平票決選', vote_result: '投票結果', reveal: '揭曉臥底',
  guess: '臥底猜題', answer: '結算', closed: '房間已關閉',
};

export function discussionText(sec: number | null) {
  return sec === null ? '手動結束' : `${sec / 60} 分鐘`;
}
