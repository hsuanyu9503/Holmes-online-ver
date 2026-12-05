// v1.2 端對端測試：Google 登入（假 Google）→ 我的題組（貼上 16 詞、內建範本）→ 建房只用自訂題組
// → 現場模式公共螢幕（不洩漏秘密、各階段畫面）→ 重新產生後舊螢幕失效；未登入者不能選自訂題組。
// 執行：tsx web/test/e2e/decks-screen.e2e.ts [截圖輸出資料夾]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { Backend, buildWeb, loadPlaywright } from './harness.ts';

const SHOTS = process.argv[2] ?? '/tmp/606-shots-decks';
mkdirSync(SHOTS, { recursive: true });
const { chromium } = loadPlaywright();
await buildWeb();
const backend = new Backend({ accounts: true });
const base = await backend.start();
const browser = await chromium.launch();
const errors: string[] = [];

async function ctxPage(label: string, viewport = { width: 390, height: 844 }) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, locale: 'zh-TW' });
  await backend.attachWebSockets(ctx);
  // 假 Google 登入頁：直接帶著 code 與 state 轉回 callback
  await ctx.route(/accounts\.google\.com/, (r: any) => {
    const u = new URL(r.request().url());
    r.fulfill({ status: 302, headers: { location: `${base}/api/auth/google/callback?code=fake&state=${u.searchParams.get('state')}` } });
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e: Error) => errors.push(`${label}: ${e.message}`));
  page.on('console', (m: any) => { if (m.type() === 'error' && !/status of 4\d\d|WebSocket/.test(m.text())) errors.push(`${label}: ${m.text()}`); });
  page.on('dialog', (d: any) => d.accept());
  return { ctx, page };
}
const shot = (page: any, name: string, fullPage = false) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage });
const room = () => [...backend.rooms.values()][0] as any;

try {
  // ── 登入 ──
  const { page: host } = await ctxPage('host');
  await host.goto(base + '/');
  await host.getByRole('button', { name: '🗂️ 我的題組' }).click();
  await host.getByText('用 Google 登入').first().waitFor();
  await shot(host, '01-login');
  await host.getByRole('link', { name: '用 Google 登入' }).click();
  await host.getByText('＋ 新增題組').waitFor();
  await host.getByText('小明', { exact: true }).waitFor();

  // ── 新增：一次貼上 16 個詞 ──
  await host.getByRole('button', { name: '＋ 新增題組' }).click();
  await host.getByPlaceholder('例如：夜市美食').fill('夜市美食');
  await host.getByText('一次貼上 16 個詞').click();
  await host.locator('textarea').fill('珍奶、雞排、臭豆腐、蚵仔煎、地瓜球、烤玉米、大腸包小腸、鹽酥雞\n滷味、豆花、刨冰、炸彈蔥油餅、胡椒餅、愛玉、糖葫蘆、牛排');
  await host.getByRole('button', { name: '填入' }).click();
  await host.getByText('「炸彈蔥油餅」').waitFor().catch(() => undefined);
  // 「炸彈蔥油餅」5 字合法；把一個詞改成 7 字 → 不能儲存
  await host.getByLabel('第 16 個詞').fill('超級無敵大牛排');
  assert.equal(await host.getByRole('button', { name: '儲存' }).isDisabled(), true);
  await host.getByLabel('第 16 個詞').fill('牛排');
  await host.setViewportSize({ width: 1280, height: 860 });
  await shot(host, '02-editor-desktop');
  await host.setViewportSize({ width: 390, height: 844 });
  await host.getByRole('button', { name: '儲存' }).click();
  await host.getByText('夜市美食').waitFor();

  // ── 以內建題組為範本 ──
  await host.getByLabel('以內建題組為範本').selectOption({ label: '動物' });
  await host.getByPlaceholder('例如：夜市美食').fill('我的動物');
  await host.getByRole('button', { name: '儲存' }).click();
  await host.getByText('我的動物').waitFor();
  await shot(host, '03-deck-list', true);

  // ── 建房：現場模式、只用自訂 ──
  await host.getByRole('button', { name: '← 回首頁' }).click();
  await host.getByRole('button', { name: '建立新房間' }).click();
  await host.getByPlaceholder('例如：小明').fill('小明');
  await host.getByRole('button', { name: '現場', exact: true }).click();
  await host.getByRole('button', { name: '只用自訂' }).click();
  await host.getByText('會帶入你帳號裡的 2 組自訂題組').waitFor();
  await host.getByRole('button', { name: '建立房間', exact: true }).click();
  await host.waitForURL(/\/r\/[A-Z0-9]{6}$/);
  const code = host.url().split('/').pop()!;
  await host.getByText('已帶入 小明 的 2 組').waitFor();
  assert.equal(room().state.settings.deckSource, 'custom');

  // ── 公共螢幕 ──
  await host.getByRole('button', { name: '📺 開啟公共螢幕' }).click();
  const linkBox = host.getByLabel('公共螢幕連結');
  await linkBox.waitFor();
  await host.waitForFunction(() => (document.querySelector('input[aria-label="公共螢幕連結"]') as HTMLInputElement)?.value.includes('?k='));
  const screenUrl = await linkBox.inputValue();
  await shot(host, '04-screen-sheet');
  await host.getByRole('button', { name: '關閉' }).click();
  const { page: tv } = await ctxPage('tv', { width: 1280, height: 720 });
  await tv.goto(screenUrl.replace(/^https?:\/\/[^/]+/, base));
  await tv.getByRole('button', { name: /點一下開始/ }).click();
  await tv.getByText('掃描加入房間').waitFor();

  const players = [host];
  for (const name of ['阿華', '大文']) {
    const { page } = await ctxPage(name);
    await page.goto(`${base}/r/${code}`);
    await page.getByPlaceholder('例如：阿華').fill(name);
    await page.getByRole('button', { name: '加入', exact: true }).click();
    await page.getByText('等待區').first().waitFor();
    players.push(page);
  }
  for (const p of players) await p.getByRole('button', { name: '準備好了' }).click();
  await tv.getByText('座位（3 / 8）').waitFor();
  await shot(tv, '05-tv-lobby');
  await host.getByRole('button', { name: '開始任務' }).click();
  await tv.getByText('請在自己的手機上確認身分').waitFor();
  await shot(tv, '06-tv-identity');
  for (const p of players) {
    const b = await p.locator('.flipcard').boundingBox();
    await p.mouse.move(b.x + 40, b.y + 40); await p.mouse.down(); await p.waitForTimeout(250); await p.mouse.up();
    await p.getByRole('button', { name: '我已確認身分' }).click();
  }
  await tv.getByText(/藍骰 \d · 紅骰 \d/).waitFor({ timeout: 8000 });
  await shot(tv, '07-tv-dice');
  await tv.locator('.tv-turn').waitFor({ timeout: 8000 });
  const st = room().state;
  assert.ok(['夜市美食', '我的動物'].includes(st.round.deckTitle), `抽到自訂題組：${st.round.deckTitle}`);
  await tv.waitForTimeout(600);
  await shot(tv, '08-tv-clue');
  const tvHtml = await tv.content();
  assert.equal(tvHtml.includes(`>${st.round.secretCode}<`), false, '公共螢幕不能出現機密代號');

  // 線索：現場模式，輪到的人按「說完了」
  for (let i = 0; i < 3; i++) {
    let cur: any;
    for (let k = 0; k < 40 && !cur; k++) { for (const p of players) if (await p.locator('.turnbar.mine').count()) cur = p; if (!cur) await host.waitForTimeout(100); }
    await cur.getByRole('button', { name: '說完了' }).click();
    await host.waitForTimeout(300);
  }
  await tv.getByText('自由討論').first().waitFor();
  await shot(tv, '09-tv-discussion');
  await host.getByText('主控工具列').click();
  await host.getByRole('button', { name: '結束討論' }).click();
  await tv.getByText('秘密投票中').waitFor();
  await shot(tv, '10-tv-vote');
  const spy = st.round.undercoverSeat as number;
  const seatOf = async (p: any) => (room().state.members as any)[Object.keys(room().state.members).find((id) => room().state.members[id].name === (p === host ? '小明' : p === players[1] ? '阿華' : '大文'))!].seat as number;
  for (const p of players) {
    const mine = await seatOf(p);
    const target = mine === spy ? (spy === 1 ? 2 : 1) : spy;
    await p.getByRole('radio', { name: new RegExp(`^${target} `) }).click();
    await p.getByRole('button', { name: /確定投給/ }).click();
  }
  await tv.getByText('投票結果').first().waitFor();
  await shot(tv, '11-tv-result');
  await tv.getByText('臥底是').waitFor({ timeout: 10000 });
  await tv.waitForTimeout(1300);
  await shot(tv, '12-tv-reveal');
  await tv.getByText('猜題中…').waitFor({ timeout: 10000 });
  const spyPage = players[(await Promise.all(players.map(seatOf))).indexOf(spy)];
  await spyPage.getByRole('button', { name: '放棄猜題' }).click();
  await tv.locator('.ending img').waitFor();
  await tv.waitForTimeout(900);
  await shot(tv, '13-tv-answer');

  // ── 重新產生 → 舊螢幕失效 ──
  await host.getByRole('button', { name: '下一輪' }).first().click();
  await host.getByRole('button', { name: '📺 開啟公共螢幕' }).click();
  await host.getByRole('button', { name: '重新產生' }).click();
  await tv.getByText('這個公共螢幕連結已失效').waitFor();
  await shot(tv, '14-tv-revoked');

  // ── 未登入者：不能選自訂題組 ──
  const { page: guest } = await ctxPage('guest');
  await guest.goto(base + '/');
  await guest.getByRole('button', { name: '建立新房間' }).click();
  await guest.getByText(/用 Google 登入並建立/).waitFor();
  assert.equal(await guest.getByRole('button', { name: '只用自訂' }).isDisabled(), true);

  const real = errors.filter((e) => !/favicon/.test(e));
  assert.deepEqual(real, [], 'page errors');
  console.log('E2E PASS');
} catch (e) {
  console.error('E2E FAIL', e, errors);
  process.exitCode = 1;
} finally {
  await browser.close();
  backend.stop();
}
