import { LIMIT_KEYS, type AccountLimits } from '@shared/rateLimits';
import type { LimitKey } from '@renderer/state/runtime';
import { LIMIT_LABELS } from './levels';

/** A limit in a few words: "Weekly 61%". */
export interface LimitFigure {
  key: LimitKey;
  text: string;
}

/** An account's limits in words, those it has reported; one with no window running is at 0%. */
export function limitFigures(limits: AccountLimits | undefined): LimitFigure[] {
  return LIMIT_KEYS.flatMap((key) => {
    const info = limits?.[key];
    if (info === undefined) return [];
    return [{ key, text: `${LIMIT_LABELS[key]} ${Math.round(info?.usedPercentage ?? 0)}%` }];
  });
}
