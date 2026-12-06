import * as React from 'react';
import { cn } from '@renderer/lib';
import { Badge, BadgeButton, Tooltip, type TooltipContent } from '@renderer/ui/primitives';

type MarkTone = 'bare' | 'changed' | 'neutral';

interface MarkProps {
  /** What the mark says on hover; a rich card where it has more than a line. */
  tip: TooltipContent;
  /** Its accessible name: the mark is an icon or a figure, never words. */
  label: string;
  /** `changed` for the task marks' gold, `neutral` for a count's chip. */
  tone?: MarkTone;
  /** An 11px icon, or a count. */
  children: React.ReactNode;
}

/** One box for every mark, so a row's marks sit evenly whatever they are; a
 *  pressable one's is its target. Pulled in 3px a side: the 11px glyphs then
 *  sit 3px apart, close enough to read as one run after the name. A count's
 *  box grows with its digits. */
const BOX = '-mx-0.75 h-4 min-w-4 justify-center text-xs';

/**
 * A mark after a row's name (`ListRow`'s `badges`): what the task or project
 * is, at a glance, and why on hover. Marks keep their place: they follow the
 * name, never the row's end, so none moves as the row's trailing values and
 * hover actions come and go.
 */
export function RowMark({ tip, label, tone = 'bare', children }: MarkProps) {
  return (
    <Tooltip content={tip}>
      <Badge role="img" aria-label={label} tone={tone} className={BOX}>
        {children}
      </Badge>
    </Tooltip>
  );
}

type RowMarkButtonProps = MarkProps & Omit<React.ComponentProps<'button'>, 'title' | 'children'>;

/**
 * A `RowMark` that is pressed (it opens the PR's menu, the project's memory).
 * A press stays on the mark: it never reaches the row it sits in. Spreads
 * extra props and its ref onto the button, so it can be a Radix trigger's
 * `asChild` target.
 */
export function RowMarkButton({
  tip,
  label,
  tone = 'bare',
  className,
  onClick,
  children,
  ...rest
}: RowMarkButtonProps) {
  return (
    <Tooltip content={tip}>
      <BadgeButton
        tone={tone}
        aria-label={label}
        className={cn(BOX, className)}
        onClick={(e) => {
          e.stopPropagation();
          onClick?.(e);
        }}
        {...rest}
      >
        {children}
      </BadgeButton>
    </Tooltip>
  );
}
