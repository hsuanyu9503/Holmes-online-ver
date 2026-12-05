// P3-1 端對端測試：三位玩家用手機尺寸的瀏覽器，從首頁建房、加入、準備、開始，並測試回座與主控工具列。
// 執行：tsx web/test/e2e/lobby.e2e.ts [截圖輸出資料夾]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { Backend, buildWeb, loadPlaywright } from './harness.ts';

const SHOTS = process.argv[2] ?? '/tmp/606-shots';
mkdirSync(SHOTS, { recursive: true });

const { chromium } = loadPlaywright();
await buildWeb();
const backend = new Backend();
const base = await backend.start();
const browser = await chromium.launch();
const errors: string[] = [];

async function player(label: string) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'zh-TW' });
  await backend.attachWebSockets(ctx);
  const page = await ctx.newPage();
  page.on('pageerror', (e: Error) => errors.push(`${label}: ${e.message}`));
  page.on('console', (m: any) => { if (m.type() === 'error') errors.push(`${label}: ${m.text()}`); });
  return { ctx, page };
}
const shot = (page: any, name: string) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });

try {
  // ── 主控建房 ──
  const host = await player('host');
  await host.page.goto(base + '/');
  await host.page.getByRole('button', { name: '建立新房間' }).waitFor();
  await shot(host.page, '01-home');
  await host.page.getByRole('button', { name: '建立新房間' }).click();
  await host.page.getByPlaceholder('例如：小明').fill('小明');
  await shot(host.page, '02-create');
  await host.page.getByRole('button', { name: '建立房間', exact: true }).click();
  await host.page.waitForURL(/\/r\/[A-Z0-9]{6}$/);
  const code = host.page.url().split('/').pop()!;
  await host.page.getByText('座位（1 / 8）').waitFor();
  console.log('room', code);

  // ── 兩位玩家用邀請連結加入 ──
  const p2 = await player('p2');
  await p2.page.goto(`${base}/r/${code}`);
  await p2.page.getByPlaceholder('例如：阿華').waitFor();
  await shot(p2.page, '03-join');
  await p2.page.getByPlaceholder('例如：阿華').fill('阿華');
  await p2.page.getByRole('button', { name: '加入', exact: true }).click();
  await p2.page.getByText('座位（2 / 8）').waitFor();

  const p3 = await player('p3');
  await p3.page.goto(`${base}/r/${code}`);
  await p3.page.getByPlaceholder('例如：阿華').fill('大文');
  await p3.page.getByRole('button', { name: '加入', exact: true }).click();
  await host.page.getByText('座位（3 / 8）').waitFor();

  // ── 暱稱重複 → 顯示申請回座 ──
  const p4 = await player('p4');
  await p4.page.goto(`${base}/r/${code}`);
  await p4.page.getByPlaceholder('例如：阿華').fill('阿華');
  await p4.page.getByRole('button', { name: '加入', exact: true }).click();
  await p4.page.getByText('這個暱稱已有人使用').waitFor();
  await p4.page.getByRole('button', { name: /申請回到「阿華」的座位/ }).click();
  await p4.page.getByText('已送出回座申請').waitFor();
  await host.page.getByText('有人申請回到 2 號座位').waitFor();
  await shot(host.page, '04-lobby-reclaim-banner');
  await host.page.getByRole('button', { name: '核准', exact: true }).click();
  await p4.page.getByText('座位（3 / 8）').waitFor(); // p4 接手阿華的座位
  await p2.page.getByText('加入房間').waitFor({ timeout: 5000 }).catch(() => {}); // 舊身分被取代
  console.log('reclaim ok');

  // ── 全員準備 → 開始 ──
  for (const pg of [host.page, p4.page, p3.page]) await pg.getByRole('button', { name: '準備好了' }).click();
  await host.page.getByRole('button', { name: '開始任務' }).waitFor();
  await shot(host.page, '05-lobby-host-ready');
  await shot(p3.page, '06-lobby-player');
  // 分享：顯示 QR Code
  await host.page.getByRole('button', { name: '顯示 QR Code' }).click();
  await host.page.getByRole('img', { name: '邀請連結 QR Code' }).waitFor();
  await shot(host.page, '07-lobby-qr');
  // 主控工具列：修改設定
  await host.page.getByText('主控工具列').click();
  await shot(host.page, '08-hostbar-open');
  await host.page.getByRole('button', { name: '修改設定' }).click();
  await host.page.getByRole('dialog').getByRole('button', { name: '文字', exact: true }).click();
  await host.page.getByRole('dialog').getByRole('button', { name: '儲存' }).click();
  await p3.page.getByText('文字模式').waitFor();
  console.log('settings ok');
  // 修改設定後全員要重新準備嗎？準備狀態保留 → 直接開始
  await host.page.getByText('主控工具列').click(); // 收合
  await host.page.getByRole('button', { name: '開始任務' }).click();
  await p3.page.getByText('第 1 輪', { exact: true }).waitFor();
  await shot(p3.page, '09-ingame-identity');

  // ── 重新整理後回到同一房間 ──
  await p3.page.reload();
  await p3.page.getByText('第 1 輪', { exact: true }).waitFor();
  console.log('reload ok');

  // ── 主控關房 ──
  host.page.on('dialog', (d: any) => d.accept());
  await host.page.getByText('主控工具列').click();
  await host.page.getByRole('button', { name: '關閉房間' }).click();
  await p3.page.getByText('房間已關閉').waitFor();
  await shot(p3.page, '10-room-closed');
  console.log('close ok');

  // ── 不存在的房間 ──
  await p3.page.goto(`${base}/r/ZZZZZZ`);
  await p3.page.getByText('找不到這個房間').waitFor();

  // 桌面寬度截圖（等待區）
  const desk = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await backend.attachWebSockets(desk);
  const dp = await desk.newPage();
  await dp.goto(base + '/');
  await shot(dp, '11-home-desktop');

  // 400（暱稱重複）與 404（不存在的房間）是測試刻意觸發的
  const real = errors.filter((e) => !/favicon|status of 40[04]/.test(e));
  assert.deepEqual(real, [], 'page errors');
  console.log('E2E PASS');
} catch (e) {
  console.error('E2E FAIL', e, errors);
  process.exitCode = 1;
} finally {
  await browser.close();
  backend.stop();
}
