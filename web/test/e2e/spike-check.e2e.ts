// P4-spike 頁面檢查：控制端在未設定金鑰時正確回報、參與端頁面可載入且無錯誤。
import { Backend, buildWeb, loadPlaywright } from './harness.ts';
import { copyFileSync } from 'node:fs';
await buildWeb();
const WEB = new URL('../../', import.meta.url).pathname;
copyFileSync(WEB + 'public/spike.html', WEB + '.e2e-dist/spike.html');
const b = new Backend(); const base = await b.start();
const { chromium } = loadPlaywright(); const br = await chromium.launch(); const pg = await br.newPage({ viewport: { width: 390, height: 844 } });
const errs: string[] = []; pg.on('pageerror', (e: Error) => errs.push(e.message));
await pg.goto(base + '/spike.html'); await pg.getByRole('button', { name: '建立測試會議' }).click(); await pg.waitForTimeout(500);
console.log('log:', (await pg.locator('#log').innerText()).trim().slice(0, 120));
await pg.goto(base + '/spike.html?join=abc&u=wss%3A%2F%2Fx.livekit.cloud&name=A'); await pg.getByRole('button', { name: '加入語音' }).waitFor();

console.log('pageerrors', errs); await br.close(); b.stop();
