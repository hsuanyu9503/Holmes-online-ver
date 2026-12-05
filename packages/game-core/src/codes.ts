import type { Rng } from './types.ts';
import { shuffle } from './rng.ts';

export const BOARD_SIZE = 4;
export const D1_FACES = 8;
export const D2_FACES = 6;
export const CODE_REPEAT = 3;

/** 格子索引（列優先）→ 代號：0→A1、1→B1、…、15→D4 */
export function indexToCode(i: number): string {
  return 'ABCD'[i % BOARD_SIZE] + String(Math.floor(i / BOARD_SIZE) + 1);
}

/** 代號 → 格子索引：B3 → 9 */
export function codeToIndex(code: string): number {
  if (!/^[A-D][1-4]$/.test(code)) throw new Error(`invalid code ${code}`);
  return (code.charCodeAt(0) - 65) + (Number(code[1]) - 1) * BOARD_SIZE;
}

export const ALL_CODES: string[] = Array.from({ length: BOARD_SIZE * BOARD_SIZE }, (_, i) => indexToCode(i));

/** 長度 48 的代碼對照表：16 個代號各 3 次，洗牌。 */
export function buildCodeMap(rng: Rng): string[] {
  const base: string[] = [];
  for (const c of ALL_CODES) for (let k = 0; k < CODE_REPEAT; k++) base.push(c);
  return shuffle(base, rng);
}

export function diceOffset(d1: number, d2: number): number {
  if (d1 < 1 || d1 > D1_FACES || d2 < 1 || d2 > D2_FACES) throw new Error('dice out of range');
  return (d1 - 1) * D2_FACES + (d2 - 1);
}

export function codeForDice(codeMap: readonly string[], d1: number, d2: number): string {
  return codeMap[diceOffset(d1, d2)];
}

export function rollDice(rng: Rng): { d1: number; d2: number } {
  return { d1: 1 + rng.int(D1_FACES), d2: 1 + rng.int(D2_FACES) };
}
