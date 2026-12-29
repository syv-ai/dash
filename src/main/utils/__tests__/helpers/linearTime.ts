import { expect } from 'vitest';

/** The CPU time this thread spends in the fastest of three `run`s, so one the garbage collector stopped doesn't count. */
function bestCpuMs(run: () => void): number {
  let best = Infinity;
  for (let i = 0; i < 3; i++) {
    const before = process.threadCpuUsage();
    run();
    const { user, system } = process.threadCpuUsage(before);
    best = Math.min(best, (user + system) / 1000);
  }
  return best;
}

/**
 * Expects `run` to take about linear time on the hostile text `input` builds:
 * 100 KB at once within 3× of the time the same amount takes as ten texts of
 * 10 KB, where a backtracking regex takes about 10×. In the thread's own CPU
 * time, as a busy machine interrupts the longer run more often. Below 20 ms the
 * comparison says nothing: Windows counts a thread's time in steps of about 16 ms.
 */
export function expectLinear(
  input: (size: number) => string,
  run: (text: string) => unknown,
): void {
  const small = input(10_000);
  const large = input(100_000);
  const inTen = bestCpuMs(() => {
    for (let i = 0; i < 10; i++) run(small);
  });
  const atOnce = bestCpuMs(() => run(large));
  expect(atOnce).toBeLessThan(3 * Math.max(inTen, 20));
}
