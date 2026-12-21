import { expect } from 'vitest';

function bestOf(run: () => unknown): number {
  let best = Infinity;
  for (let i = 0; i < 3; i++) {
    const start = performance.now();
    run();
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

/**
 * Expects `run` to take about linear time on the hostile text `input` builds:
 * at 10× the input (100 KB) within 3× of 10× the time. A ratio, so a loaded
 * machine slows both sizes alike, where a backtracking regex grows about 100×.
 * The smaller run counts as at least 1 ms, below which the timer is noise.
 */
export function expectLinear(
  input: (size: number) => string,
  run: (text: string) => unknown,
): void {
  const small = input(10_000);
  const large = input(100_000);
  const smallMs = bestOf(() => run(small));
  const largeMs = bestOf(() => run(large));
  expect(largeMs).toBeLessThan(30 * Math.max(smallMs, 1));
}
