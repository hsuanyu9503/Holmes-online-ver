// P5 視覺盤點：走完一整局（文字模式、四人），每個畫面以手機、平板、電腦三種寬度截圖。
// 執行：tsx web/test/e2e/audit.e2e.ts [輸出資料夾]
import { mkdirSync } from 'node:fs';
import { Backend, buildWeb, loadPlaywright } from './harness.ts';

const OUT = process.argv[2] ?? '/tmp/606-audit';
mkdirSync(OUT, { recursive: true });
export const SIZES = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'tablet', width: 820, height: 1180 },
  { name: 'desktop', width: 1280, height: 860 },
];

const { chromium } = loadPlaywright();
await buildWeb();
const backend = new Backend();
const base = await backend.start();
const browser = await chromium.launch();
const errors: string[] = [];

type Player = { page: any; seat: number; name: string };
async function player(name: string, seat: number): Promise<Player> {
  const ctx = await browser.newContext({ viewport: SIZES[0], deviceScaleFactor: 1, locale: 'zh-TW', reducedMotion: 'reduce' });
  await backend.attachWebSockets(ctx);
  const page = await ctx.newPage();
  page.on('pageerror', (e: Error) => errors.push(`${name}: ${e.message}`));
  page.on('dialog', (d: any) => d.accept());
  return { page, seat, name };
}

/** 三種寬度各拍一張（整頁）；拍完回到手機寬度 */
async function snap(p: Player, name: string) {
  for (const s of SIZES) {
    await p.page.setViewportSize({ width: s.width, height: s.height });
    await p.page.waitForTimeout(700);
    await p.page.screenshot({ path: `${OUT}/${name}--${s.name}.png`, fullPage: true });
  }
  await p.page.setViewportSize(SIZES[0]);
}
const hold = async (p: Player, sel: string) => {
  const b = await p.page.locator(sel).first().boundingBox();
  await p.page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.page.mouse.down(); await p.page.waitForTimeout(300); await p.page.mouse.up();
};

try {
  const host = await player('小明', 1);
  await host.page.goto(base + '/');
  await snap(host, '01-home');
  await host.page.getByRole('button', { name: '建立新房間' }).click();
  await snap(host, '02-create');
  await host.page.getByPlaceholder('例如：小明').fill('小明');
  await host.page.getByRole('button', { name: '文字', exact: true }).click();
  await host.page.getByRole('button', { name: '建立房間', exact: true }).click();
  await host.page.waitForURL(/\/r\/[A-Z0-9]{6}$/);
  const code = host.page.url().split('/').pop()!;
  const ps: Player[] = [host];
  for (const [name, seat] of [['阿華', 2], ['大文', 3], ['小美', 4]] as const) {
    const p = await player(name, seat);
    await p.page.goto(`${base}/r/${code}`);
    if (seat === 2) await snap(p, '03-join');
    await p.page.getByPlaceholder('例如：阿華').fill(name);
    await p.page.getByRole('button', { name: '加入', exact: true }).click();
    await p.page.getByText('等待區').first().waitFor();
    ps.push(p);
  }
  for (const p of ps.slice(1)) await p.page.getByRole('button', { name: '準備好了' }).click();
  await host.page.getByText('座位（4 / 8）').waitFor();
  await snap(host, '04-lobby-host');
  await snap(ps[1], '05-lobby-player');
  await host.page.getByRole('button', { name: '準備好了' }).click();
  await host.page.getByRole('button', { name: '開始任務' }).click();

  await host.page.locator('.flipcard').waitFor();
  await snap(host, '06-identity');
  for (const p of ps) { await hold(p, '.flipcard'); await p.page.getByRole('button', { name: '我已確認身分' }).click(); }
  await host.page.getByText(/藍骰 \d · 紅骰 \d/).waitFor({ timeout: 8000 });
  await snap(host, '07-dossier');

  await host.page.locator('.turnbar').waitFor({ timeout: 8000 });
  for (let turn = 0; turn < 4; turn++) {
    let cur: Player | undefined;
    for (let i = 0; i < 40 && !cur; i++) { for (const p of ps) if (await p.page.locator('.turnbar.mine').count()) cur = p; if (!cur) await host.page.waitForTimeout(100); }
    if (turn === 1) { await snap(cur!, '08-clue-myturn'); await snap(ps.find((p) => p !== cur)!, '09-clue-waiting'); }
    await cur!.page.getByRole('textbox', { name: '線索' }).fill(['夜市一定有', '甜甜的', '小時候常吃', '要排隊'][turn]);
    await cur!.page.getByRole('button', { name: '送出' }).click();
    await host.page.waitForTimeout(300);
  }
  await host.page.getByText('在聊天室討論誰最可疑').waitFor();
  for (const [i, t] of ['我覺得 2 號怪怪的', '我只是不想讓臥底猜到', '3 號的線索太明顯了', '小時候常吃？大家都常吃吧'].entries()) {
    const p = ps[i];
    await p.page.getByRole('textbox', { name: '聊天訊息' }).fill(t);
    await p.page.getByRole('button', { name: '送出' }).click();
    await p.page.waitForTimeout(1100);
  }
  await snap(ps[1], '10-discussion');
  await host.page.getByText('主控工具列').click();
  await host.page.getByRole('button', { name: '結束討論' }).click();
  await host.page.getByText('主控工具列').click();

  for (const p of ps) await p.page.getByText('你覺得誰是臥底？').waitFor();
  await ps[1].page.getByRole('radio', { name: /^3 / }).click();
  await snap(ps[1], '11-vote');
  // 讓臥底被投出：其他人都投臥底，臥底投別人
  const spy = await Promise.all(ps.map(async (p) => { await hold(p, '.hold'); return p; }));
  const room = [...backend.rooms.values()][0] as any;
  const spySeat = room.state.round.undercoverSeat as number;
  for (const p of ps) {
    const target = p.seat === spySeat ? (spySeat === 1 ? 2 : 1) : spySeat;
    await p.page.getByRole('radio', { name: new RegExp(`^${target} `) }).click();
    await p.page.getByRole('button', { name: /確定投給/ }).click();
  }
  void spy;
  await host.page.getByText('得票數').waitFor();
  await snap(host, '12-vote-result');
  await host.page.getByText('臥底是').waitFor({ timeout: 10000 });
  await host.page.waitForTimeout(1200);
  await snap(host, '13-reveal');
  const spyP = ps.find((p) => p.seat === spySeat)!;
  await spyP.page.getByText('點一格，猜出機密情報').waitFor({ timeout: 10000 });
  await spyP.page.locator('.board button.cell').nth(5).click();
  await snap(spyP, '14-guess-spy');
  await snap(ps.find((p) => p !== spyP)!, '15-guess-waiting');
  await spyP.page.getByRole('button', { name: /^確定猜/ }).click();
  await host.page.locator('.ending img').waitFor();
  await host.page.waitForTimeout(900);
  await snap(host, '16-answer');
  await host.page.getByRole('button', { name: '📖 規則' }).click();
  await snap(host, '17-rules');
  console.log(errors.length ? errors : 'AUDIT DONE');
} catch (e) {
  console.error('AUDIT FAIL', e, errors);
  process.exitCode = 1;
} finally {
  await browser.close();
  backend.stop();
}
