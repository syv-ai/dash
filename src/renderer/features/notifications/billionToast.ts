// Comparison anchors for billion-token milestone toasts.
// 1 token ≈ 0.75 English words. Word counts are public-domain estimates.
const COMPARISONS: ReadonlyArray<{ unit: string; wordsPer: number }> = [
  { unit: 'copies of War and Peace', wordsPer: 587_000 },
  { unit: 'King James Bibles', wordsPer: 783_000 },
  { unit: 'Lord of the Rings trilogies', wordsPer: 481_000 },
  { unit: 'complete Harry Potter series', wordsPer: 1_084_000 },
  { unit: 'complete works of Shakespeare', wordsPer: 884_000 },
  { unit: 'copies of Moby Dick', wordsPer: 209_000 },
  { unit: 'copies of Pride and Prejudice', wordsPer: 120_000 },
  { unit: "copies of Hitchhiker's Guide to the Galaxy", wordsPer: 46_000 },
];

const TOKENS_TO_WORDS = 0.75;

export interface BillionToastContent {
  title: string;
  description: string;
}

export function getBillionToastContent(billionN: number, totalTokens: number): BillionToastContent {
  const cmp = COMPARISONS[(billionN - 1) % COMPARISONS.length]!;
  const words = totalTokens * TOKENS_TO_WORDS;
  const count = Math.max(1, Math.round(words / cmp.wordsPer));
  return {
    title: `You just passed ${billionN.toLocaleString()} billion tokens.`,
    description: `About ${count.toLocaleString()} ${cmp.unit}.`,
  };
}

/** A single step of the global token total at or above this is a load or a
 *  backfill, not live use, and celebrates nothing. */
export const BILLION_JUMP_LIMIT = 50_000_000;

/**
 * The billion-token milestones the total crossed going from `prev` to `next`.
 * None on the first reading (`prev` null), on a drop, or on a jump of
 * BILLION_JUMP_LIMIT or more.
 */
export function billionMilestones(prev: number | null, next: number): number[] {
  if (prev === null) return [];
  const delta = next - prev;
  if (delta <= 0 || delta >= BILLION_JUMP_LIMIT) return [];
  const prevB = Math.floor(prev / 1_000_000_000);
  const newB = Math.floor(next / 1_000_000_000);
  const crossed: number[] = [];
  for (let b = prevB + 1; b <= newB; b++) crossed.push(b);
  return crossed;
}
