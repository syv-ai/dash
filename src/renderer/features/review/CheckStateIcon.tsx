import type { PrCheck } from '@shared/pr';
import { cn } from '@renderer/lib';
import { checkLook } from './prStatus';

/**
 * A check's state (or a PR's rolled-up checks) as a solid icon: `checkLook`'s circle filled
 * in its tone, the glyph cut out in `well`, pulsing while it runs. Lucide has no filled
 * variants; filling its own circle keeps the outline icons' geometry and stroke.
 */
export function CheckStateIcon({
  state,
  label,
}: {
  state: PrCheck['state'] | 'unknown';
  /** Accessible name; omitted, the icon is decorative (a word beside it says it). */
  label?: string;
}) {
  const { icon: Icon, tone, pulse } = checkLook(state);
  // The tone sits on a wrapper and the svg takes `currentColor`, so rows that
  // recolour their svgs (`[&_svg]:text-current`, a menu entry) keep it.
  return (
    <span className={cn('inline-flex shrink-0', tone, pulse)}>
      <Icon
        size={14}
        strokeWidth={1.8}
        fill="currentColor"
        aria-label={label}
        aria-hidden={label ? undefined : true}
        className="[&>:not(:first-child)]:fill-none [&>:not(:first-child)]:stroke-well"
      />
    </span>
  );
}
