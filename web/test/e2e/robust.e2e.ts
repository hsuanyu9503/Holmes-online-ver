// 穩定性端對端測試（P3 驗收項目「同時投票、雙擊、重送」＋遊戲中回座）。
// - 連點兩下「開始任務」「送出」線索、「確定投給」：都只生效一次
// - 三人同一瞬間投票：票數正確、只計票一次
// - 遊戲中換裝置回座：主控在線時由主控核准；主控離線時由其他玩家核准，並拿回本輪角色
// 執行：tsx web/test/e2e/robust.e2e.ts [截圖輸出資料夾]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { Backend, buildWeb, loadPlaywright } from './harness.ts';

const SHOTS = process.argv[2] ?? '/tmp/606-shots-robust';
mkdirSync(SHOTS, { recursive: true });
const { chromium } = loadPlaywright();
await buildWeb();
const backend = new Backend();
const base = await backend.start();
const browser = await chromium.launch();
const errors: string[] = [];

type Player = { label: string; page: any; ctx: any; seat: number };
async function player(label: string, seat: number): Promise<Player> {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'zh-TW' });
  await backend.attachWebSockets(ctx);
  const page = await ctx.newPage();
  page.on('pageerror', (e: Error) => errors.push(`${label}: ${e.message}`));
  page.on('console', (m: any) => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) errors.push(`${label}: ${m.text()}`); });
  page.on('dialog', (d: any) => d.accept());
  return { label, page, ctx, seat };
}
const shot = (page: any, name: string) => page.screenshot({ path: `${SHOTS}/${name}.png` });
const room = () => [...backend.rooms.values()][0] as any;
const state = () => room().state;

try {
  const host = await player('小明', 1);
  await host.page.goto(base + '/');
  await host.page.getByRole('button', { name: '建立新房間' }).click();
  await host.page.getByPlaceholder('例如：小明').fill('小明');
  await host.page.getByRole('button', { name: '文字', exact: true }).click();
  await host.page.getByRole('button', { name: '建立房間', exact: true }).click();
  await host.page.waitForURL(/\/r\/[A-Z0-9]{6}$/);
  const code = host.page.url().split('/').pop()!;
  const players: Player[] = [host];
  for (const [name, seat] of [['阿華', 2], ['大文', 3], ['小美', 4]] as const) {
    const p = await player(name, seat);
    await p.page.goto(`${base}/r/${code}`);
    await p.page.getByPlaceholder('例如：阿華').fill(name);
    await p.page.getByRole('button', { name: '加入', exact: true }).click();
    await p.page.getByText('等待區').first().waitFor();
    players.push(p);
  }
  for (const p of players) await p.page.getByRole('button', { name: '準備好了' }).click();

  // ── 連點「開始任務」：只開一輪 ──
  await host.page.getByRole('button', { name: '開始任務' }).dblclick();
  await host.page.locator('.flipcard').waitFor();
  assert.equal(state().roundCounter, 1);
  for (const p of players) {
    const box = await p.page.locator('.flipcard').boundingBox();
    await p.page.mouse.move(box.x + 40, box.y + 40); await p.page.mouse.down(); await p.page.waitForTimeout(250); await p.page.mouse.up();
    await p.page.getByRole('button', { name: '我已確認身分' }).dblclick();
  }
  await host.page.locator('.turnbar').waitFor({ timeout: 8000 });

  // ── 連點「送出」線索：只記一筆 ──
  for (let turn = 0; turn < 4; turn++) {
    let cur: Player | undefined;
    for (let i = 0; i < 40 && !cur; i++) {
      for (const p of players) if (await p.page.locator('.turnbar.mine').count()) cur = p;
      if (!cur) await host.page.waitForTimeout(100);
    }
    assert.ok(cur, 'should find current player');
    await cur!.page.getByRole('textbox', { name: '線索' }).fill(`線索${turn + 1}`);
    await cur!.page.getByRole('button', { name: '送出' }).dblclick();
    await host.page.waitForFunction((n: number) => document.querySelectorAll('.cluelog .tag.done').length >= n || !!document.querySelector('.chat'), turn + 1);
    if (turn === 1) {
      // ── 遊戲中換裝置回座（主控在線 → 主控核准） ──
      const newDev = await player('大文-新手機', 3);
      await newDev.page.goto(`${base}/r/${code}`);
      await newDev.page.getByPlaceholder('例如：阿華').fill('大文');
      await newDev.page.getByRole('button', { name: '加入', exact: true }).click();
      await newDev.page.getByRole('button', { name: '申請回到「大文」的座位' }).click();
      await newDev.page.getByText(/已送出回座申請/).waitFor();
      await host.page.getByText('有人申請回到 3 號座位（大文）').waitFor();
      assert.equal(await players[1].page.getByText('有人申請回到 3 號座位').count(), 0, '主控在線時其他人看不到');
      await shot(host.page, '01-reclaim-host-ingame');
      await host.page.getByRole('button', { name: '核准', exact: true }).click();
      await newDev.page.locator('.turnbar').waitFor();
      await newDev.page.getByText('按住查看身分與代號').waitFor();
      players[2] = newDev;
      await players[2].page.getByText(/線索1/).first().waitFor({ state: 'attached' });
    }
  }
  const clues = state().round.clues;
  assert.equal(clues.length, 4, '四人各一筆線索');
  assert.deepEqual(clues.map((c: any) => c.text).sort(), ['線索1', '線索2', '線索3', '線索4']);

  // ── 主控離線時，由其他玩家核准回座 ──
  const dev2 = await player('小美-新手機', 4);
  await host.ctx.close();
  await dev2.page.goto(`${base}/r/${code}`);
  await dev2.page.getByPlaceholder('例如：阿華').fill('小美');
  await dev2.page.getByRole('button', { name: '加入', exact: true }).click();
  await dev2.page.getByRole('button', { name: '申請回到「小美」的座位' }).click();
  await players[1].page.getByText('主控不在線，由你代為核准。確認是本人再按。').waitFor();
  await shot(players[1].page, '02-reclaim-by-player');
  await players[1].page.getByRole('button', { name: '核准', exact: true }).click();
  await dev2.page.getByText('按住查看身分與代號').waitFor();
  players[3] = dev2;

  // 主控已離線：由伺服器端以主控身分結束討論（主控 60 秒後才會自動移交）
  await room().apply(state().hostId, { type: 'controlDiscussion', action: 'end' });

  // ── 三人同一瞬間投票 ＋ 連點「確定投給」 ──
  const voters = [players[1], players[2], players[3]];
  for (const p of voters) await p.page.getByText('你覺得誰是臥底？').waitFor();
  const target = (p: Player) => (p.seat === 2 ? 3 : 2);
  for (const p of voters) await p.page.getByRole('radio', { name: new RegExp(`^${target(p)} `) }).click();
  await Promise.all(voters.map((p) => p.page.getByRole('button', { name: /確定投給/ }).dblclick()));
  await players[1].page.getByText('已投 3／4').waitFor();
  const rd = state().round;
  assert.equal(Object.keys(rd.ballots1).length, 3, '連點也只記一票');
  console.log('ballots ok');

  const real = errors.filter((e) => !/favicon|WebSocket/.test(e));
  assert.deepEqual(real, [], 'page errors');
  console.log('E2E PASS');
} catch (e) {
  console.error('E2E FAIL', e, errors);
  process.exitCode = 1;
} finally {
  await browser.close();
  backend.stop();
}
