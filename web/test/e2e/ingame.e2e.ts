// P3-2 端對端測試：三位玩家（文字模式、自動主持）從開始到線索結束：
// 按住看身分 → 確認 → 3D 擲骰 → 按住看代號（情報員／臥底）→ 輪到你提示 → 送出線索、主控略過 → 進入討論。
// 執行：tsx web/test/e2e/ingame.e2e.ts [截圖輸出資料夾]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { Backend, buildWeb, loadPlaywright } from './harness.ts';

const SHOTS = process.argv[2] ?? '/tmp/606-shots-ingame';
mkdirSync(SHOTS, { recursive: true });

const { chromium } = loadPlaywright();
await buildWeb();
const backend = new Backend();
const base = await backend.start();
const browser = await chromium.launch();
const errors: string[] = [];

async function player(label: string, viewport = { width: 390, height: 844 }) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, locale: 'zh-TW' });
  await backend.attachWebSockets(ctx);
  const page = await ctx.newPage();
  page.on('pageerror', (e: Error) => errors.push(`${label}: ${e.message}`));
  page.on('console', (m: any) => { if (m.type() === 'error') errors.push(`${label}: ${m.text()}`); });
  return { label, ctx, page };
}
const shot = (page: any, name: string, fullPage = true) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage });

/** 按住某個元素，執行 fn，再放開。 */
async function hold(page: any, selector: string, fn: () => Promise<void>) {
  const box = await page.locator(selector).first().boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  try { await page.waitForTimeout(550); await fn(); } finally { await page.mouse.up(); }
}

try {
  const host = await player('host');
  await host.page.goto(base + '/');
  await host.page.getByRole('button', { name: '建立新房間' }).click();
  await host.page.getByPlaceholder('例如：小明').fill('小明');
  await host.page.getByRole('button', { name: '文字', exact: true }).click();
  await host.page.getByRole('button', { name: '建立房間', exact: true }).click();
  await host.page.waitForURL(/\/r\/[A-Z0-9]{6}$/);
  const code = host.page.url().split('/').pop()!;

  const players = [host];
  for (const name of ['阿華', '大文']) {
    const p = await player(name);
    await p.page.goto(`${base}/r/${code}`);
    await p.page.getByPlaceholder('例如：阿華').fill(name);
    await p.page.getByRole('button', { name: '加入', exact: true }).click();
    await p.page.getByText('等待區').first().waitFor();
    players.push(p);
  }
  await host.page.getByText('座位（3 / 8）').waitFor();
  for (const p of players) await p.page.getByRole('button', { name: '準備好了' }).click();
  await host.page.getByRole('button', { name: '開始任務' }).click();

  // ── 身分確認：未按住前不能確認；按住翻面 ──
  for (const p of players) await p.page.getByRole('button', { name: '先按住卡片看過身分' }).waitFor();
  await shot(host.page, '01-identity-back');
  const roles: Record<string, string> = {};
  for (const p of players) {
    await hold(p.page, '.flipcard', async () => {
      const alt = await p.page.locator('.flipcard .front img').getAttribute('alt');
      roles[p.label] = alt!;
      if (p === host) await shot(p.page, '02-identity-front');
    });
    assert.equal(await p.page.locator('.flipcard.flipped').count(), 0, '放開後要蓋回');
    assert.equal(await p.page.locator('.flipcard .front img').getAttribute('alt'), '', '蓋回後不再透露角色');
  }
  console.log('roles', roles);
  assert.equal(Object.values(roles).filter((r) => r === '臥底').length, 1);

  await players[0].page.getByRole('button', { name: '我已確認身分' }).click();
  await players[0].page.getByText('已確認，等待其他人').waitFor();
  await players[1].page.getByText('確認進度（1 / 3）').waitFor();
  await shot(players[1].page, '03-identity-progress');
  for (const p of players.slice(1)) await p.page.getByRole('button', { name: '我已確認身分' }).click();

  // ── 擲骰：先翻滾，3 秒後落地顯示骰值 ──
  await host.page.locator('.die3d.spinning').first().waitFor();
  await shot(host.page, '04-dice-spinning', false);
  await host.page.getByText(/藍骰 \d · 紅骰 \d/).waitFor({ timeout: 6000 });
  await shot(host.page, '05-dice-landed', false);

  // ── 按住看代號（擲骰畫面停留約 1 秒，接著進入線索；改在線索畫面檢查） ──
  for (const p of players) await p.page.locator('.turnbar').waitFor({ timeout: 6000 });
  let secretCode = '';
  for (const p of players) {
    const html = await p.page.content();
    await hold(p.page, '.hold', async () => {
      const t = await p.page.locator('.hold .secret').innerText();
      if (roles[p.label] === '情報員') {
        const m = t.match(/[A-D][1-4]/);
        assert.ok(m, `${p.label} 情報員應看到代號：${t}`);
        secretCode = m![0];
        assert.ok(!html.includes(`>${secretCode}<`), '未按住時頁面不能含有代號');
      } else {
        assert.match(t, /機密代號不對你公開/);
      }
      await shot(p.page, `06-clue-hold-${roles[p.label]}-${p.label}`, false);
    });
  }
  for (const p of players) if (roles[p.label] === '臥底') assert.ok(!(await p.page.content()).includes(`>${secretCode}<`), '臥底頁面不能含有代號');
  console.log('secret ok', secretCode);

  // ── 輪流線索：輪到的人看到提示並送出；第二位由主控略過 ──
  host.page.on('dialog', (d: any) => d.accept());
  for (let turn = 0; turn < 3; turn++) {
    let current: (typeof players)[number] | undefined;
    for (let i = 0; i < 40 && !current; i++) {
      for (const p of players) if (await p.page.locator('.turnbar.mine').count()) current = p;
      if (!current) await host.page.waitForTimeout(100);
    }
    assert.ok(current, '應有一位玩家輪到');
    await current!.page.locator('.turn-glow').waitFor();
    // 橫幅只顯示 2.8 秒：第一位在前面的按住檢查期間就已輪到，可能已收起；之後每位都要即時出現
    if (turn > 0) await current!.page.locator('.turn-banner').waitFor({ timeout: 2000 });
    const others = players.filter((p) => p !== current);
    assert.equal(await others[0].page.locator('.turn-glow').count(), 0, '沒輪到的人不顯示光暈');
    if (turn === 0) { await shot(current!.page, '07-clue-my-turn'); await shot(others[0].page, '08-clue-waiting'); }
    if (turn === 1) {
      await host.page.getByText('主控工具列').click();
      await host.page.getByRole('button', { name: /略過目前玩家/ }).click();
      await host.page.getByText('主控工具列').click();
    } else {
      const input = current!.page.getByRole('textbox', { name: '線索' });
      await input.fill('夜市一定有'.repeat(7)); // 35 字 → 不能送出
      assert.equal(await current!.page.getByRole('button', { name: '送出' }).isDisabled(), true);
      await input.fill(turn === 0 ? '夜市一定有' : '甜的');
      await current!.page.getByRole('button', { name: '送出' }).click();
    }
    await host.page.locator('.cluelog li .tag.done, .cluelog li .tag.miss').nth(turn).waitFor({ state: 'attached' });
    if (turn === 1) {
      await host.page.getByText('主控略過').waitFor();
      // 重新整理後回到線索畫面，紀錄保留
      await players[2].page.reload();
      await players[2].page.getByText('主控略過').waitFor();
      await players[2].page.getByText('夜市一定有').waitFor();
      console.log('reload ok');
    }
  }

  // ── 三位都完成 → 進入討論，線索紀錄保留 ──
  await host.page.getByText('在聊天室討論誰最可疑').waitFor();
  await host.page.getByText('情報卡與線索紀錄').click();
  await host.page.getByText('甜的').waitFor();
  await shot(host.page, '09-discussion');

  // 桌面寬度：另開一局只看版面
  const desk = await player('desk', { width: 1280, height: 860 });
  await desk.page.goto(`${base}/r/${code}`);
  await desk.page.getByPlaceholder('例如：阿華').fill('觀察員');
  await desk.page.getByRole('button', { name: '加入', exact: true }).click();
  await desk.page.getByText('這一輪已經開始').waitFor();
  await shot(desk.page, '10-desktop-waiting-member');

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
