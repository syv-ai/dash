import { Info } from 'lucide-react';
import { cn } from '@renderer/lib';
import { Button, Tooltip, type TooltipContent } from '@renderer/ui/primitives';

/**
 * An explanation behind an ⓘ beside a label or heading: the `Tooltip` shows
 * on hover (quickly: the reader is asking) and on keyboard focus. Short,
 * essential warnings stay in the open; what a setting does goes here. A
 * button that does nothing but show its tip, so Tab reaches it; never inside
 * a `<label>`, where it would become the label's control and its name part
 * of the control's (a `Field` names its control by `htmlFor`).
 */
export function InfoTip({
  content,
  label = 'More info',
  side = 'top',
  className,
}: {
  /** Plain text, or a `RichTooltip` card. */
  content: TooltipContent;
  /** The icon's accessible name; the tooltip describes it. */
  label?: string;
  side?: 'top' | 'bottom' | 'left' | 'right';
  className?: string;
}) {
  return (
    <Tooltip content={content} side={side} delay={150}>
      <Button
        variant="bare"
        aria-label={label}
        className={cn(
          'inline-flex shrink-0 cursor-help rounded-full text-icon transition-colors hover:text-ink',
          className,
        )}
      >
        <Info size={14} strokeWidth={1.8} aria-hidden />
      </Button>
    </Tooltip>
  );
}
