// 部署到 Cloudflare：在 worker 資料夾執行 wrangler deploy，並把版本（git commit）寫進 Worker 的 BUILD_SHA。
// 用法：node ../scripts/deploy.mjs [--env staging]（在 worker 資料夾；npm run deploy 會自動帶入）
import { execSync, spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
let sha = process.env.GITHUB_SHA ?? '';
if (!sha) {
  try { sha = execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim(); } catch { sha = 'unknown'; }
}
const short = sha.slice(0, 7);
// wrangler 的 --var 以第一個冒號分隔名稱與值，時間避免冒號
const time = new Date().toISOString().replace(/:/g, '').replace(/\.\d+Z$/, 'Z');
const cmd = ['wrangler', 'deploy', ...args, '--var', `BUILD_SHA:${short}`, '--var', `BUILD_TIME:${time}`];
console.log(`部署版本 ${short}${args.includes('--env') ? `（${args[args.indexOf('--env') + 1]}）` : '（正式）'}`);
const r = spawnSync('npx', cmd, { stdio: 'inherit', shell: process.platform === 'win32' });
process.exit(r.status ?? 1);
