// P4 語音模式端對端測試（假 LiveKit SDK；伺服器端的權限呼叫轉給對應瀏覽器）。
// 三位玩家：加入語音只能聽 → 輪到且按開始說才開麥 → 說完收回 → 討論全員可說、按住說話
// → 快捷訊號 → 暫停全收、恢復全開 → 進入投票刪除語音房、面板消失。
// 執行：tsx web/test/e2e/voice.e2e.ts [截圖輸出資料夾]
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { Backend, buildWeb, loadPlaywright } from './harness.ts';

const SHOTS = process.argv[2] ?? '/tmp/606-shots-voice';
mkdirSync(SHOTS, { recursive: true });
const FAKE_SDK = readFileSync(new URL('./fake-livekit.js', import.meta.url), 'utf8');

const { chromium } = loadPlaywright();
await buildWeb();
const backend = new Backend({ voice: true });
const base = await backend.start();
const browser = await chromium.launch();
const errors: string[] = [];

type Player = { label: string; page: any; seat: number };
const players: Player[] = [];
async function player(label: string, seat: number): Promise<Player> {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'zh-TW' });
  await backend.attachWebSockets(ctx);
  await ctx.route(/cdn\.jsdelivr\.net\/npm\/livekit-client/, (r: any) => r.fulfill({ status: 200, contentType: 'text/javascript', body: FAKE_SDK, headers: { 'access-control-allow-origin': '*' } }));
  const page = await ctx.newPage();
  page.on('pageerror', (e: Error) => errors.push(`${label}: ${e.message}`));
  page.on('console', (m: any) => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) errors.push(`${label}: ${m.text()}`); });
  page.on('dialog', (d: any) => d.accept());
  const p = { label, page, seat };
  players.push(p);
  return p;
}
// 伺服器 → LiveKit 的權限變化，轉給該座位的瀏覽器
backend.onLiveKit = async (method, body) => {
  if (method === 'UpdateParticipant') {
    const p = players.find((x) => `seat-${x.seat}` === body.identity);
    if (p) await p.page.evaluate((can: boolean) => (window as any).__lkSetPermission(can), body.permission.can_publish);
  } else if (method === 'DeleteRoom') {
    for (const p of players) await p.page.evaluate(() => (window as any).__lkDelete?.());
  }
};
const shot = (page: any, name: string, fullPage = false) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage });
const mic = (p: Player) => p.page.evaluate(() => (window as any).__lk?.mic === true);
const toolbar = async (host: Player) => { if (!(await host.page.locator('.hostbar details[open]').count())) await host.page.getByText('主控工具列').click(); };

try {
  const host = await player('小明', 1);
  await host.page.goto(base + '/');
  await host.page.getByRole('button', { name: '建立新房間' }).click();
  await host.page.getByPlaceholder('例如：小明').fill('小明');
  await host.page.getByRole('button', { name: '語音', exact: true }).click();
  await host.page.getByRole('button', { name: '建立房間', exact: true }).click();
  await host.page.waitForURL(/\/r\/[A-Z0-9]{6}$/);
  const code = host.page.url().split('/').pop()!;
  for (const [name, seat] of [['阿華', 2], ['大文', 3]] as const) {
    const p = await player(name, seat);
    await p.page.goto(`${base}/r/${code}`);
    await p.page.getByPlaceholder('例如：阿華').fill(name);
    await p.page.getByRole('button', { name: '加入', exact: true }).click();
    await p.page.getByText('等待區').first().waitFor();
  }
  await host.page.getByText('座位（3 / 8）').waitFor();
  for (const p of players) await p.page.getByRole('button', { name: '準備好了' }).click();
  await host.page.getByRole('button', { name: '開始任務' }).click();

  // ── 身分確認階段就能加入語音；加入時只能聽 ──
  for (const p of players) {
    await p.page.getByRole('button', { name: '🎧 點擊加入語音' }).click();
    await p.page.getByText('語音中').waitFor();
    const grant = await p.page.evaluate(() => (window as any).__lk.grant);
    assert.equal(grant.canPublish, false, `${p.label} 加入時不能發言`);
    assert.equal(await p.page.evaluate(() => (window as any).__lk.identity), `seat-${p.seat}`);
    assert.equal(await p.page.getByRole('button', { name: '🔇 麥克風關' }).isDisabled(), true);
  }
  await shot(host.page, '01-identity-voice-joined');
  assert.deepEqual(backend.liveKitCalls, [], '加入時伺服器不開放任何人');

  for (const p of players) {
    const box = await p.page.locator('.flipcard').boundingBox();
    await p.page.mouse.move(box.x + 50, box.y + 50); await p.page.mouse.down(); await p.page.waitForTimeout(300); await p.page.mouse.up();
    await p.page.getByRole('button', { name: '我已確認身分' }).click();
  }

  // ── 線索：只有輪到且按開始說的人能開麥 ──
  await host.page.locator('.turnbar').waitFor({ timeout: 8000 });
  let speaker: Player | undefined;
  for (let i = 0; i < 30 && !speaker; i++) {
    for (const p of players) if (await p.page.locator('.turnbar.mine').count()) speaker = p;
    if (!speaker) await host.page.waitForTimeout(100);
  }
  assert.ok(speaker);
  const others = players.filter((p) => p !== speaker);
  await speaker!.page.getByRole('button', { name: '開始說' }).click();
  await speaker!.page.getByRole('button', { name: '🎙️ 麥克風開' }).waitFor();
  assert.equal(await mic(speaker!), true, '按開始說後自動開麥');
  for (const o of others) {
    assert.equal(await mic(o), false);
    assert.equal(await o.page.getByRole('button', { name: '🔇 麥克風關' }).isDisabled(), true, '沒輪到的人不能開麥');
    // 就算繞過畫面直接呼叫 SDK 也開不了（沒有發布權限）
    const forced = await o.page.evaluate(() => (window as any).__lk.room.localParticipant.setMicrophoneEnabled(true).then(() => 'ok', () => 'denied'));
    assert.equal(forced, 'denied');
  }
  await shot(speaker!.page, '02-clue-speaking', true);
  await shot(others[0].page, '03-clue-listening');
  await speaker!.page.getByRole('button', { name: '說完了' }).click();
  await speaker!.page.getByRole('button', { name: '🔇 麥克風關' }).waitFor();
  assert.equal(await mic(speaker!), false, '說完自動關麥並收回');
  const upd = backend.liveKitCalls.filter((c) => c.method === 'UpdateParticipant').map((c) => [c.body.identity, c.body.permission.can_publish]);
  assert.deepEqual(upd, [[`seat-${speaker!.seat}`, true], [`seat-${speaker!.seat}`, false]]);

  // 其餘兩位由主控略過
  await toolbar(host);
  for (let i = 0; i < 2; i++) {
    await host.page.getByRole('button', { name: /略過目前玩家/ }).click();
    await host.page.locator('.cluelog .tag.miss').nth(i).waitFor({ state: 'attached' });
  }

  // ── 討論：全員可說、按住說話 ──
  await host.page.getByText('語音討論中').waitFor();
  for (const p of players) await p.page.getByText('你現在可以說話').waitFor();
  const p2 = players[1];
  const ptt = p2.page.getByRole('button', { name: '按住說話' });
  await ptt.scrollIntoViewIfNeeded();
  const pb = await ptt.boundingBox();
  await p2.page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2);
  await p2.page.mouse.down();
  await p2.page.getByRole('button', { name: '說話中…' }).waitFor();
  assert.equal(await mic(p2), true, '按住時開麥');
  await shot(p2.page, '04-discussion-ptt');
  await p2.page.mouse.up();
  await p2.page.getByRole('button', { name: '按住說話' }).waitFor();
  assert.equal(await mic(p2), false, '放開就關麥');

  // 快捷訊號
  await p2.page.getByRole('button', { name: '聽不到' }).click();
  await host.page.getByText('2 阿華：聽不到').waitFor();
  await shot(host.page, '05-signal');

  // 一鍵開麥 → 主控暫停 → 被收回
  await players[2].page.getByRole('button', { name: '🔇 麥克風關' }).click();
  await players[2].page.getByRole('button', { name: '🎙️ 麥克風開' }).waitFor();
  await toolbar(host);
  await host.page.getByRole('button', { name: '暫停討論' }).click();
  for (const p of players) await p.page.getByText('討論已暫停，全員靜音').waitFor();
  assert.equal(await mic(players[2]), false, '暫停時強制關麥');
  await host.page.getByRole('button', { name: '恢復討論' }).click();
  for (const p of players) await p.page.getByText('你現在可以說話').waitFor();
  assert.equal(await mic(players[2]), false, '恢復後不自動開麥');

  // ── 拒絕麥克風權限：自動改為只聽 ──
  await players[2].page.evaluate(() => { (window as any).__lkDenyMic = true; });
  await players[2].page.getByRole('button', { name: '🔇 麥克風關' }).click();
  await players[2].page.getByText(/沒有麥克風權限，已改為「只聽」/).waitFor();
  await host.page.locator('.voice-seats li small', { hasText: '只聽' }).waitFor();
  assert.equal(await players[2].page.getByLabel(/我沒有麥克風/).isChecked(), true);
  await shot(players[2].page, '05b-mic-denied');
  await players[2].page.evaluate(() => { (window as any).__lkDenyMic = false; });
  await players[2].page.getByLabel(/我沒有麥克風/).click();
  await host.page.locator('.voice-seats li small', { hasText: '只聽' }).waitFor({ state: 'detached' });

  // ── 無麥克風：勾選後顯示「只聽」 ──
  await players[2].page.getByLabel(/我沒有麥克風/).click();
  await host.page.locator('.voice-seats li small', { hasText: '只聽' }).waitFor();
  assert.equal(await players[2].page.getByLabel(/我沒有麥克風/).isChecked(), true);
  await players[2].page.getByLabel(/我沒有麥克風/).click();
  await host.page.locator('.voice-seats li small', { hasText: '只聽' }).waitFor({ state: 'detached' });

  // ── 同一身分另開分頁加入語音：舊分頁顯示提示，不回報離開 ──
  await p2.page.evaluate(() => { const r = (window as any).__lk.room; (window as any).__lk.connected = false; r.emit('dc', 2); });
  await p2.page.getByText('你在另一個分頁或裝置加入了語音，這裡已中斷。').waitFor();
  await p2.page.getByRole('button', { name: '🎧 點擊加入語音' }).click();
  await p2.page.getByText('語音中').waitFor();

  // ── 結束討論 → 投票：刪除語音房、所有人斷線、面板消失 ──
  await host.page.getByRole('button', { name: '結束討論' }).click();
  for (const p of players) await p.page.getByText('你覺得誰是臥底？').waitFor();
  assert.equal(backend.liveKitCalls.at(-1)!.method, 'DeleteRoom');
  for (const p of players) {
    assert.equal(await p.page.locator('.voice-panel').count(), 0, '投票時沒有語音面板');
    assert.equal(await p.page.evaluate(() => (window as any).__lk.connected), false);
  }
  await shot(host.page, '06-vote-no-voice');

  const real = errors.filter((e) => !/favicon/.test(e));
  assert.deepEqual(real, [], 'page errors');
  console.log('LiveKit calls:', backend.liveKitCalls.map((c) => `${c.method}${c.body.identity ? ' ' + c.body.identity + '=' + c.body.permission.can_publish : ''}`).join(', '));
  console.log('E2E PASS');
} catch (e) {
  console.error('E2E FAIL', e, errors);
  process.exitCode = 1;
} finally {
  await browser.close();
  backend.stop();
}
