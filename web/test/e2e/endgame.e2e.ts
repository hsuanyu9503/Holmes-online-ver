// P3-3 端對端測試：三位玩家（文字模式、自動主持）跑兩輪完整對局。
// 第 1 輪：聊天、暫停／恢復、結束討論 → 第一輪三方平手 → 決選指認臥底 → 揭曉 → 臥底猜中 → 臥底反殺 → 下一輪
// 第 2 輪：主控提前結束投票（0 票）→ 臥底放棄猜題 → 臥底勝利 → 關閉房間
// 執行：tsx web/test/e2e/endgame.e2e.ts [截圖輸出資料夾]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { Backend, buildWeb, loadPlaywright } from './harness.ts';

const SHOTS = process.argv[2] ?? '/tmp/606-shots-endgame';
mkdirSync(SHOTS, { recursive: true });

const { chromium } = loadPlaywright();
await buildWeb();
const backend = new Backend();
const base = await backend.start();
const browser = await chromium.launch();
const errors: string[] = [];

type Player = { label: string; page: any; seat: number };
async function player(label: string, seat: number): Promise<Player> {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'zh-TW' });
  await backend.attachWebSockets(ctx);
  const page = await ctx.newPage();
  page.on('pageerror', (e: Error) => errors.push(`${label}: ${e.message}`));
  page.on('console', (m: any) => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) errors.push(`${label}: ${m.text()}`); });
  page.on('dialog', (d: any) => d.accept());
  return { label, page, seat };
}
const shot = (page: any, name: string, fullPage = true) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage });

async function hold(page: any, selector: string, fn: () => Promise<void>) {
  const box = await page.locator(selector).first().boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  try { await page.waitForTimeout(500); await fn(); } finally { await page.mouse.up(); }
}

const toolbar = async (host: Player) => {
  if (!(await host.page.locator('.hostbar details[open]').count())) await host.page.getByText('主控工具列').click();
};

/** 開始一輪，走完身分、擲骰，並由主控略過三位線索，停在討論。回傳臥底座位與答案格。 */
async function playToDiscussion(players: Player[], host: Player) {
  for (const p of players) await p.page.getByRole('button', { name: '準備好了' }).click();
  await host.page.getByRole('button', { name: '開始任務' }).click();
  let spy = 0;
  for (const p of players) {
    await p.page.locator('.flipcard').waitFor();
    await hold(p.page, '.flipcard', async () => {
      if ((await p.page.locator('.flipcard .front img').getAttribute('alt')) === '臥底') spy = p.seat;
    });
    await p.page.getByRole('button', { name: '我已確認身分' }).click();
  }
  // 線索階段：從情報員的按住框取得代號
  const agent = players.find((p) => p.seat !== spy)!;
  await agent.page.locator('.turnbar').waitFor({ timeout: 8000 });
  let code = '';
  await hold(agent.page, '.hold', async () => { code = (await agent.page.locator('.hold .secret .code').innerText()).trim(); });
  assert.match(code, /^[A-D][1-4]$/);
  await toolbar(host);
  for (let i = 0; i < 3; i++) {
    await host.page.getByRole('button', { name: /略過目前玩家/ }).click();
    await host.page.locator('.cluelog .tag.miss').nth(i).waitFor({ state: 'attached' });
  }
  await host.page.getByText('在聊天室討論誰最可疑').waitFor();
  const answerIndex = (code.charCodeAt(0) - 65) + (Number(code[1]) - 1) * 4;
  return { spy, code, answerIndex };
}

async function vote(p: Player, seat: number, name: string, last = false) {
  await p.page.getByRole('radio', { name: new RegExp(`^${seat} ${name}`) }).click();
  await p.page.getByRole('button', { name: new RegExp(`確定投給 ${seat} ${name}`) }).click();
  if (!last) await p.page.getByText(/你投給了|你已經投票/).waitFor();
}

try {
  const host = await player('小明', 1);
  await host.page.goto(base + '/');
  // 首頁規則說明
  await host.page.getByRole('button', { name: '📖 玩法說明' }).click();
  await host.page.getByText('606 情報局｜玩法說明').waitFor();
  await shot(host.page, '00-rules', false);
  await host.page.getByRole('button', { name: '我知道了' }).click();

  await host.page.getByRole('button', { name: '建立新房間' }).click();
  await host.page.getByPlaceholder('例如：小明').fill('小明');
  await host.page.getByRole('button', { name: '文字', exact: true }).click();
  await host.page.getByRole('button', { name: '建立房間', exact: true }).click();
  await host.page.waitForURL(/\/r\/[A-Z0-9]{6}$/);
  const roomCode = host.page.url().split('/').pop()!;
  const players: Player[] = [host];
  for (const [name, seat] of [['阿華', 2], ['大文', 3]] as const) {
    const p = await player(name, seat);
    await p.page.goto(`${base}/r/${roomCode}`);
    await p.page.getByPlaceholder('例如：阿華').fill(name);
    await p.page.getByRole('button', { name: '加入', exact: true }).click();
    await p.page.getByText('等待區').first().waitFor();
    players.push(p);
  }
  const NAME: Record<number, string> = { 1: '小明', 2: '阿華', 3: '大文' };
  await host.page.getByText('座位（3 / 8）').waitFor();

  // ═════════ 第 1 輪 ═════════
  const r1 = await playToDiscussion(players, host);
  console.log('round1', r1);

  // 聊天
  const [a, b] = [players[1], players[2]];
  await a.page.getByRole('textbox', { name: '聊天訊息' }).fill('我覺得 3 號怪怪的');
  await a.page.getByRole('button', { name: '送出' }).click();
  await b.page.getByText('我覺得 3 號怪怪的').waitFor();
  await b.page.getByRole('textbox', { name: '聊天訊息' }).fill('我只是不想讓臥底猜到');
  await b.page.getByRole('button', { name: '送出' }).click();
  await host.page.getByText('我只是不想讓臥底猜到').waitFor();
  // 自己的訊息靠右
  assert.equal(await b.page.locator('.bubble.me').count(), 1);
  // 暫停 → 輸入停用 → 恢復
  await toolbar(host);
  await host.page.getByRole('button', { name: '暫停討論' }).click();
  await a.page.getByText('討論已暫停').first().waitFor();
  assert.equal(await a.page.getByRole('textbox', { name: '聊天訊息' }).isDisabled(), true);
  await shot(a.page, '01-discussion-paused');
  await host.page.getByRole('button', { name: '恢復討論' }).click();
  await a.page.getByText('在聊天室討論誰最可疑').waitFor();
  await shot(b.page, '02-discussion-chat');
  await host.page.getByRole('button', { name: '結束討論' }).click();

  // 第一輪投票：1→2、2→3、3→1，三方平手
  for (const p of players) await p.page.getByText('你覺得誰是臥底？').waitFor();
  assert.equal(await host.page.getByRole('radio', { name: /^1 小明/ }).isDisabled(), true, '不能投自己');
  await shot(host.page, '03-vote');
  await vote(players[0], 2, NAME[2]);
  await players[1].page.getByText('已投 1／3').waitFor();
  await vote(players[1], 3, NAME[3]);
  await shot(players[0].page, '04-voted-waiting');
  await vote(players[2], 1, NAME[1], true);

  // 決選：所有人都是候選人；兩位情報員投臥底，臥底投別人
  for (const p of players) await p.page.getByText('決選：選出臥底').waitFor();
  await shot(host.page, '05-runoff');
  for (const [i, p] of players.entries()) {
    const target = p.seat === r1.spy ? players.find((x) => x.seat !== p.seat)!.seat : r1.spy;
    await vote(p, target, NAME[target], i === players.length - 1);
  }

  // 投票結果 → 揭曉
  await host.page.getByText(`指認 ${r1.spy} ${NAME[r1.spy]}`).first().waitFor();
  await host.page.getByText('決選得票').waitFor();
  await shot(host.page, '06-vote-result');
  await host.page.getByText('情報員成功指認臥底！').waitFor({ timeout: 10000 });
  await host.page.waitForTimeout(700);
  await shot(host.page, '07-reveal', false);

  // 猜題：臥底猜中 → 臥底反殺
  const spyP = players.find((p) => p.seat === r1.spy)!;
  const other = players.find((p) => p.seat !== r1.spy)!;
  await spyP.page.getByText('點一格，猜出機密情報').waitFor({ timeout: 10000 });
  await other.page.getByText('等待臥底猜題…').waitFor();
  await shot(spyP.page, '08-guess-spy', false);
  await spyP.page.locator('.board button.cell').nth(r1.answerIndex).click();
  await shot(spyP.page, '09-guess-picked');
  await spyP.page.getByRole('button', { name: /^確定猜/ }).click();
  for (const p of players) await p.page.getByRole('img', { name: '臥底反殺' }).waitFor();
  await host.page.getByText('✓ 猜中').waitFor();
  assert.equal(await spyP.page.getByText('你們贏了').count(), 1);
  assert.equal(await other.page.getByText('你們輸了').count(), 1);
  await shot(host.page, '10-answer-reverse');

  // 下一輪
  await host.page.getByRole('button', { name: '下一輪' }).first().click();
  for (const p of players) await p.page.getByRole('button', { name: '準備好了' }).waitFor();

  // ═════════ 第 2 輪：提前結束投票（0 票）→ 放棄猜題 ═════════
  const r2 = await playToDiscussion(players, host);
  console.log('round2', r2);
  await toolbar(host);
  await host.page.getByRole('button', { name: '結束討論' }).click();
  await host.page.getByText('你覺得誰是臥底？').waitFor();
  await host.page.getByRole('button', { name: '提前結束投票' }).click();
  await host.page.getByText('沒有人投票').first().waitFor();
  const spy2 = players.find((p) => p.seat === r2.spy)!;
  await spy2.page.getByRole('button', { name: '放棄猜題' }).waitFor({ timeout: 15000 });
  await spy2.page.getByRole('button', { name: '放棄猜題' }).click();
  await host.page.getByRole('img', { name: '臥底勝利' }).waitFor();
  await host.page.getByText('放棄', { exact: true }).waitFor();
  await shot(host.page, '11-answer-spy');

  // 中途重新整理結算畫面
  await players[1].page.reload();
  await players[1].page.getByRole('img', { name: '臥底勝利' }).waitFor();

  // 遊戲中打開規則
  await players[1].page.getByRole('button', { name: '📖 規則' }).click();
  await players[1].page.getByText('606 情報局｜玩法說明').waitFor();
  await players[1].page.getByRole('button', { name: '我知道了' }).click();

  // 關閉房間
  await toolbar(host);
  await host.page.getByRole('button', { name: '關閉房間' }).click();
  await players[1].page.getByText('房間已關閉').first().waitFor();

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
