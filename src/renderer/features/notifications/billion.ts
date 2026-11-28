import { useRuntime } from '@renderer/state/runtime';
import { onSelect, toast, type Unsubscribe } from '@renderer/platform';
import { billionMilestones, getBillionToastContent } from './billionToast';

/**
 * Celebrate each billion-token milestone of the global total. The first
 * reading and a jump of BILLION_JUMP_LIMIT or more (a load or a backfill)
 * celebrate nothing (`billionMilestones`).
 */
export function celebrateBillions(): Unsubscribe {
  return onSelect(
    useRuntime,
    (s) => s.globalTokenStats.totalTokens,
    (total, prev) => {
      for (const b of billionMilestones(prev ?? null, total)) {
        const { title, description } = getBillionToastContent(b, total);
        toast.success(title, { description });
      }
    },
    { immediate: true },
  );
}
