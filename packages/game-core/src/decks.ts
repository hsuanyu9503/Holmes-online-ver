import type { CustomDeck, DeckSource, Rng } from './types.ts';

export interface Deck {
  id: string;
  title: string;
  words: string[]; // 16 個
}

/** 內建題庫（規格 v1.1 附錄 B 草稿）。 */
export const DECKS: Deck[] = [
  { id: 'snacks', title: '台灣小吃', words: ['珍珠奶茶', '滷肉飯', '蚵仔煎', '臭豆腐', '雞排', '肉圓', '鹽酥雞', '牛肉麵', '小籠包', '刈包', '大腸包小腸', '豆花', '蔥油餅', '胡椒餅', '芒果冰', '鍋貼'] },
  { id: 'animals', title: '動物', words: ['長頸鹿', '企鵝', '無尾熊', '貓頭鷹', '海豚', '袋鼠', '熊貓', '獅子', '鱷魚', '蝙蝠', '孔雀', '刺蝟', '章魚', '駱駝', '松鼠', '烏龜'] },
  { id: 'jobs', title: '職業', words: ['醫生', '消防員', '廚師', '老師', '律師', '警察', '機師', '記者', '魔術師', '偵探', '農夫', '太空人', '牙醫', '理髮師', '外送員', '演員'] },
  { id: 'sports', title: '運動', words: ['籃球', '棒球', '游泳', '桌球', '羽球', '拳擊', '滑雪', '衝浪', '射箭', '馬拉松', '高爾夫', '擊劍', '攀岩', '保齡球', '跳水', '瑜珈'] },
  { id: 'home', title: '家中物品', words: ['冰箱', '洗衣機', '電風扇', '吹風機', '牙刷', '枕頭', '檯燈', '時鐘', '雨傘', '鏡子', '沙發', '垃圾桶', '遙控器', '馬桶', '衣架', '微波爐'] },
  { id: 'vehicles', title: '交通工具', words: ['捷運', '高鐵', '計程車', '公車', '機車', '腳踏車', '飛機', '熱氣球', '潛水艇', '救護車', '遊艇', '纜車', '火箭', '直升機', '垃圾車', '滑板'] },
  { id: 'nature', title: '自然現象', words: ['颱風', '彩虹', '地震', '閃電', '火山', '沙漠', '冰山', '瀑布', '極光', '海嘯', '流星', '雲海', '龍捲風', '濃霧', '冰雹', '日蝕'] },
  { id: 'festivals', title: '節慶與場合', words: ['春節', '元宵節', '清明節', '端午節', '七夕', '中秋節', '聖誕節', '萬聖節', '情人節', '母親節', '跨年', '婚禮', '生日派對', '畢業典禮', '演唱會', '運動會'] },
  { id: 'places', title: '地點', words: ['醫院', '機場', '圖書館', '電影院', '便利商店', '動物園', '遊樂園', '健身房', '警察局', '博物館', '海灘', '寺廟', 'KTV', '溫泉', '夜市', '監獄'] },
  { id: 'tales', title: '童話與傳說', words: ['白雪公主', '小紅帽', '灰姑娘', '美人魚', '睡美人', '三隻小豬', '彼得潘', '愛麗絲', '小木偶', '阿拉丁', '嫦娥', '孫悟空', '牛郎織女', '白蛇傳', '后羿', '桃太郎'] },
];

/**
 * 從本循環尚未抽過的題組中隨機抽一組；全部抽過則開新循環。
 * 回傳抽中的題組與更新後的 used 清單。
 */
export function drawDeck(used: readonly string[], rng: Rng, decks: readonly Deck[] = DECKS): { deck: Deck; used: string[] } {
  let pool = decks.filter((d) => !used.includes(d.id));
  let nextUsed = [...used];
  if (pool.length === 0) {
    pool = [...decks];
    nextUsed = [];
  }
  const deck = pool[rng.int(pool.length)];
  nextUsed.push(deck.id);
  return { deck, used: nextUsed };
}

// ───────── 自訂題組（規格 v1.2） ─────────

export const DECK_RULES = { TITLE_MAX: 8, WORD_MAX: 6, WORDS: 16, PER_ACCOUNT: 50 } as const;
const glyphs = (s: string) => [...s].length;
// eslint-disable-next-line no-control-regex
const BAD = /[\u0000-\u001f\u007f<>]/;

/** 驗證並整理一組自訂題組；不合法時回傳錯誤說明（中文）。 */
export function validateDeck(input: { title?: unknown; words?: unknown }): { ok: true; title: string; words: string[] } | { ok: false; error: string } {
  if (typeof input.title !== 'string' || !Array.isArray(input.words)) return { ok: false, error: '格式錯誤' };
  const title = input.title.trim();
  if (glyphs(title) < 1 || glyphs(title) > DECK_RULES.TITLE_MAX) return { ok: false, error: `題組名稱要 1–${DECK_RULES.TITLE_MAX} 字` };
  if (BAD.test(title)) return { ok: false, error: '題組名稱含有不允許的字元' };
  if (input.words.length !== DECK_RULES.WORDS) return { ok: false, error: `需要剛好 ${DECK_RULES.WORDS} 個詞` };
  const words: string[] = [];
  for (const w of input.words) {
    if (typeof w !== 'string') return { ok: false, error: '格式錯誤' };
    const t = w.trim();
    if (glyphs(t) < 1 || glyphs(t) > DECK_RULES.WORD_MAX) return { ok: false, error: `每個詞要 1–${DECK_RULES.WORD_MAX} 字（「${t || '空白'}」）` };
    if (BAD.test(t)) return { ok: false, error: `「${t}」含有不允許的字元` };
    if (words.includes(t)) return { ok: false, error: `「${t}」重複了` };
    words.push(t);
  }
  return { ok: true, title, words };
}

/** 依題庫來源組成抽題範圍；自訂題組的 id 加上 c: 前綴避免和內建衝突。 */
export function deckPool(source: DeckSource, custom: readonly CustomDeck[] | undefined): Deck[] {
  const mine = (custom ?? []).map((d) => ({ id: `c:${d.id}`, title: d.title, words: d.words }));
  if (source === 'custom' && mine.length) return mine;
  if (source === 'mixed' && mine.length) return [...DECKS, ...mine];
  return DECKS;
}
