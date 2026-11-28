import * as React from 'react';
import { X } from 'lucide-react';
import type { PrState } from '../../../shared/types';
import { cn } from '../../lib/cn';
import { Button } from './Button';
import { IconButton } from './IconButton';
import { prStatusTint } from './prStatusColors';

/** A banner's colour: a PR's state (GitHub's), `warn` (a caution the person
 *  answers, the `warn` role) or `fail` (something that didn't happen, the
 *  destructive tint `Button` uses); neutral without. */
export type BannerTone = PrState | 'warn' | 'fail';

const TONE_TINT: Record<'warn' | 'fail', string> = {
  warn: 'bg-warn/10 text-warn',
  fail: 'bg-state-fail/12 text-state-fail',
};

const tint = (tone: BannerTone) =>
  tone === 'warn' || tone === 'fail' ? TONE_TINT[tone] : prStatusTint(tone);

/** A way to answer the banner: a small button after its label. */
export interface BannerAction {
  label: string;
  onAction: () => void;
  /** `secondary` (the default) or `destructive`, as `Button`'s. */
  variant?: 'secondary' | 'destructive';
}

type Dismiss =
  | {
      /** The ✕'s tooltip and accessible name. */
      dismissLabel: string;
      onDismiss: () => void;
    }
  | { dismissLabel?: undefined; onDismiss?: undefined };

/**
 * A mode the surface is in, or a state it waits on you to answer, said in a
 * band across it: an optional leading icon, the label, its `actions`, and a
 * ✕ that ends it (its tooltip names what ✕ does). Neutral (the select tint)
 * or, with `tone`, tinted with its text in the tone's colour; icon and ✕
 * take the text's colour. The label is a `type-heading`; a tone's colour
 * replaces its ink, the one colour beside a type role (D133's exception).
 * 40px high, rounded-lg as a row; where the label would get under 10rem,
 * the actions wrap beneath it.
 */
export function Banner({
  icon,
  children,
  dismissLabel,
  onDismiss,
  actions,
  tone,
  className,
  ...props
}: Omit<React.ComponentProps<'div'>, 'children'> &
  Dismiss & {
    icon?: React.ReactNode;
    children: React.ReactNode;
    actions?: readonly BannerAction[];
    tone?: BannerTone | null;
  }) {
  return (
    <div
      role="status"
      className={cn(
        'type-heading flex min-h-10 min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 rounded-lg bg-select py-1.5 pr-2 pl-3 [&_svg]:shrink-0',
        tone && tint(tone),
        className,
      )}
      {...props}
    >
      {/* The label keeps 10rem before the actions wrap under it. */}
      <span className={cn('flex min-w-0 flex-1 items-center gap-1.5', actions && 'basis-40')}>
        {icon}
        <span className="min-w-0 flex-1 truncate">{children}</span>
      </span>
      <span className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5">
        {actions?.map((a) => (
          <Button key={a.label} size="sm" variant={a.variant ?? 'secondary'} onClick={a.onAction}>
            {a.label}
          </Button>
        ))}
        {onDismiss && (
          <IconButton
            size="sm"
            title={dismissLabel}
            onClick={onDismiss}
            className="text-current hover:bg-current/10 hover:text-current"
          >
            <X size={14} strokeWidth={1.8} />
          </IconButton>
        )}
      </span>
    </div>
  );
}
