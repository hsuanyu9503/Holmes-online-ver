import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeQr } from '../src/lib/qr.ts';

const finderAt = (m: boolean[][], x: number, y: number) => {
  for (let dy = 0; dy < 7; dy++) for (let dx = 0; dx < 7; dx++) {
    const ring = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
    if (m[y + dy][x + dx] !== (ring !== 2)) return false;
  }
  return true;
};

test('QR：邀請連結使用版本 3（33×33），三個定位圖樣正確', () => {
  const q = encodeQr('https://606-online.example.workers.dev/r/K7Q3MX');
  assert.equal(q.size, 33);
  assert.ok(finderAt(q.modules, 0, 0));
  assert.ok(finderAt(q.modules, q.size - 7, 0));
  assert.ok(finderAt(q.modules, 0, q.size - 7));
});
test('QR：相同內容輸出相同；內容過長會丟出錯誤', () => {
  assert.deepEqual(encodeQr('ABC').modules, encodeQr('ABC').modules);
  assert.throws(() => encodeQr('x'.repeat(300)));
});
test('QR：中文邀請文字可編碼', () => {
  const q = encodeQr('來玩 606 情報局！房號 K7Q3MX');
  assert.ok(q.size >= 21);
});
