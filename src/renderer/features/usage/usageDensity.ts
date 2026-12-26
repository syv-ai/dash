import { firstFitting } from '@renderer/ui/hooks';

/**
 * How the usage row gives way as it narrows, in order: it drops the pace,
 * then trades its rings for coloured percentages and drops the reset times.
 * Every account's circles have a step between (`rings`): the rings alone over
 * their names, cut to the ring's width, as they are what was asked for.
 * Every limit keeps its tooltip throughout.
 */
export type UsageDensity = 'full' | 'noPace' | 'rings' | 'compact';

/** The measured rows, widest first; `compact` has none (it is the floor). A
 *  row that has no `rings` step leaves its copy out, and it is never picked. */
export const USAGE_MEASURED = ['full', 'noPace', 'rings'] as const;

/** Room a measured row must have beyond its natural width: it gives way
 *  while its rings still sit apart, before they read cramped.
 *  @internal Test seam: a tuning value the density tests measure against. */
export const USAGE_COMFORT_PX = 32;

/** The `rings` step's: half, as only the percentages are left after it. */
const RINGS_COMFORT_PX = USAGE_COMFORT_PX / 2;

/** The first density whose natural width (`needs`, in `USAGE_MEASURED` order)
 *  plus its comfort fits `available`. */
export function fitUsage(available: number, needs: readonly number[]): UsageDensity {
  const roomy = needs.map(
    (need, i) => need + (USAGE_MEASURED[i] === 'rings' ? RINGS_COMFORT_PX : USAGE_COMFORT_PX),
  );
  return firstFitting(available, roomy, USAGE_MEASURED) ?? 'compact';
}
