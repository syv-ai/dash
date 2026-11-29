import type { PrState } from '@shared/types';
import { cn } from '@renderer/lib';
import { prStateIcon, prStatusText } from './prStatus';

/**
 * A PR's state icon, GitHub's, in its state's colour (D133), named
 * "<state> pull request". `className` comes after the colour, so a colour in
 * it wins (the checks' red or amber, or `text-inherit` for the holder's ink);
 * `aria-hidden` where the state is written beside it.
 */
export function PrStateIcon({
  state,
  size = 14,
  className,
  'aria-hidden': hidden,
}: {
  state: PrState;
  size?: number;
  className?: string;
  'aria-hidden'?: boolean;
}) {
  const Icon = prStateIcon(state);
  return (
    <Icon
      size={size}
      strokeWidth={size < 14 ? 2 : 1.8}
      className={cn(prStatusText(state), className)}
      aria-hidden={hidden}
      aria-label={hidden ? undefined : `${state} pull request`}
    />
  );
}
