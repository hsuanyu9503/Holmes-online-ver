import type { Rng } from '../../packages/game-core/src/index.ts';

/** 正式環境的亂數：crypto.getRandomValues，以拒絕取樣避免取模偏差。 */
export const cryptoRng: Rng = {
  int(n: number): number {
    if (!Number.isInteger(n) || n <= 0 || n > 2 ** 32) throw new Error(`invalid range ${n}`);
    const limit = Math.floor(2 ** 32 / n) * n;
    const buf = new Uint32Array(1);
    for (;;) {
      crypto.getRandomValues(buf);
      if (buf[0] < limit) return buf[0] % n;
    }
  },
};
