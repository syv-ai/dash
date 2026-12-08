import * as React from 'react';
import { X } from 'lucide-react';
import { cn } from '@renderer/lib';
import { Button, Tooltip } from '@renderer/ui/primitives';
import { IconButton } from '@renderer/ui/components';
import { useTruncated } from '@renderer/ui/hooks';

/** A banner's colour, neutral without: `warn` (a caution the person answers,
 *  the `warn` role) or a PR's state, a logged colour exception (`prTone`):
 *  `idle`, `merged`, `fail` (closed), `quiet` (a draft). An error is a
 *  neutral banner with a `FailMark` as its `icon`, never `fail`. */
export type BannerTone = 'warn' | 'fail' | 'idle' | 'merged' | 'quiet';

const TINT: Record<BannerTone, string> = {
  warn: 'bg-warn/10 text-warn',
  fail: 'bg-state-fail/12 text-state-fail',
  idle: 'bg-state-idle/12 text-state-idle',
  merged: 'bg-pr-merged/12 text-pr-merged',
  quiet: 'bg-ink-3/15 text-ink-2',
};

/** A way to answer the banner: a small text button after its label. */
export interface BannerAction {
  label: string;
  onAction: () => void;
  /** `secondary` (the default), `destructive` or `ghost` (a quiet way out:
   *  Cancel, Dismiss), as `Button`'s. */
  variant?: 'secondary' | 'destructive' | 'ghost';
}

type Dismiss =
  | {
      /** The ✕'s tooltip and accessible name. */
      dismissLabel: string;
      onDismiss: () => void;
      /** Keycaps of the chord that does what ✕ does, in its tooltip. */
      dismissShortcut?: readonly string[];
    }
  | { dismissLabel?: undefined; onDismiss?: undefined; dismissShortcut?: undefined };

/** The plain text a node renders, for measuring a label that changes. */
export function nodeText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node))
    return nodeText(node.props.children);
  return '';
}

/**
 * A mode the surface is in, or a state it waits on you to answer, said in a
 * band across it, with a ✕ that ends it (its tooltip names what ✕ does). A
 * cut-off label shows in full in a tooltip and takes focus, so it can be read
 * from the keyboard.
 */
export function Banner({
  icon,
  children,
  dismissLabel,
  onDismiss,
  dismissShortcut,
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
  const [labelRef, cut] = useTruncated<HTMLSpanElement>(nodeText(children));
  const dismiss =
    onDismiss && dismissLabel !== undefined
      ? { label: dismissLabel, onDismiss, shortcut: dismissShortcut }
      : undefined;
  return (
    <div
      role="status"
      className={cn(
        'type-body flex min-h-10 min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 rounded-lg bg-select py-1.5 pr-2 pl-3 [&_svg]:shrink-0',
        tone && TINT[tone],
        className,
      )}
      {...props}
    >
      {/* The label keeps 10rem before the actions wrap under it. */}
      <span className={cn('flex min-w-0 flex-1 items-center gap-1.5', actions && 'basis-40')}>
        {icon}
        <Tooltip content={cut ? children : null}>
          <span ref={labelRef} tabIndex={cut ? 0 : undefined} className="min-w-0 flex-1 truncate">
            {children}
          </span>
        </Tooltip>
      </span>
      <BannerControls actions={actions} dismiss={dismiss} />
    </div>
  );
}

/** The banner's buttons: each action as a small text button, then the ✕;
 *  null when there are none. No hooks, so a test can read what it returns. */
export function BannerControls({
  actions,
  dismiss,
}: {
  actions?: readonly BannerAction[];
  dismiss?: { label: string; onDismiss: () => void; shortcut?: readonly string[] };
}) {
  if (!actions?.length && !dismiss) return null;
  return (
    <span className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5">
      {actions?.map((a) => (
        <Button key={a.label} size="sm" variant={a.variant ?? 'secondary'} onClick={a.onAction}>
          {a.label}
        </Button>
      ))}
      {dismiss && (
        <IconButton
          size="sm"
          title={dismiss.label}
          shortcut={dismiss.shortcut}
          onClick={dismiss.onDismiss}
        >
          <X size={14} strokeWidth={1.8} />
        </IconButton>
      )}
    </span>
  );
}
