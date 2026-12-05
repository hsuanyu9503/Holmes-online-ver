import type { Rng } from './types.ts';

/** 測試用的可重現亂數（mulberry32）。正式環境請注入 crypto 版本。 */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return {
    int(n: number): number {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      const r = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      return Math.floor(r * n);
    },
  };
}

/** 依序回傳指定數值的亂數（測試精準控制用）；用完後退回 fallback。 */
export function scriptedRng(values: number[], fallback: Rng = seededRng(1)): Rng {
  const queue = [...values];
  return {
    int(n: number): number {
      if (queue.length) {
        const v = queue.shift()!;
        if (v < 0 || v >= n) throw new Error(`scripted value ${v} out of range [0, ${n})`);
        return v;
      }
      return fallback.int(n);
    },
  };
}

/** Fisher-Yates 洗牌，回傳新陣列。 */
export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
