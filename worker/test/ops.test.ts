// P6：版本與營運狀態 API
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { type Env } from '../src/index.ts';
import { VoiceMeter, monthKey } from '../src/voice/controller.ts';
import { FakeState } from './fakes.ts';

const base = { TOKEN_SECRET: 'x'.repeat(40) };
const get = (env: object, path: string, key?: string) =>
  worker.fetch(new Request('https://606.example' + path, { headers: key ? { Authorization: `Bearer ${key}` } : {} }), env as Env);

test('O1 /api/version：部署時寫入的版本；本機為 dev', async () => {
  assert.deepEqual(await (await get(base, '/api/version')).json(), { version: 'dev', builtAt: null });
  assert.deepEqual(await (await get({ ...base, BUILD_SHA: 'abc1234', BUILD_TIME: '2026-12-05T00:00:00Z' }, '/api/version')).json(), { version: 'abc1234', builtAt: '2026-12-05T00:00:00Z' });
});

test('O2 /api/ops/status：未設定 404、金鑰錯誤 403；回報語音分鐘數與設定狀態', async () => {
  assert.equal((await get(base, '/api/ops/status', 'k')).status, 404);
  const meter = new VoiceMeter(new FakeState() as any);
  await meter.fetch(new Request('https://meter/add', { method: 'POST', body: JSON.stringify({ month: monthKey(Date.now()), minutes: 1234.4 }) }));
  const env = { ...base, ADMIN_KEY: 'admin-key-0123456789', BUILD_SHA: 'abc1234', VOICE_METER: { idFromName: () => ({}), get: () => ({ fetch: (i: string) => meter.fetch(new Request(i)) }) } };
  assert.equal((await get(env, '/api/ops/status', 'wrong-key-0123456789')).status, 403);
  const s = await (await get(env, '/api/ops/status', 'admin-key-0123456789')).json() as any;
  assert.equal(s.version, 'abc1234');
  assert.equal(s.voice.minutes, 1234);
  assert.equal(s.voice.limit, 5000);
  assert.equal(s.voice.ratio, 0.247);
  assert.equal(s.voice.configured, false);
  assert.equal(s.login.configured, false);
});
