import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@renderer/lib';
import { Button, focusRing, Tooltip, type TooltipContent } from '@renderer/ui/primitives';

/** Each size's row height (px), for a list that places rows before it
 *  measures them (`VirtualList`'s `estimateSize`). In step with the `size`
 *  classes below. */
export const LIST_ROW_PX = { xs: 26, sm: 32, dense: 32, md: 36 } as const;

// The focus ring is `Button`'s (`RowFrame`), not the row's own.
const listRowVariants = cva(
  'group/row flex w-full min-w-0 items-center gap-2 rounded-lg px-2.5 text-left text-ink transition-colors hover:bg-hover data-[selected=true]:bg-select [&_svg]:shrink-0',
  {
    variants: {
      // `dense`: `sm`'s 32px with `md`'s 13px label, the left sidebar's
      // projects and tasks (the file tree's rhythm, T25).
      size: { xs: 'h-6.5 text-sm', sm: 'h-8 text-sm', dense: 'h-8 text-base', md: 'h-9 text-base' },
      // A second line: the row grows; leading and trailing centre on both
      // lines (T21).
      twoLine: { true: 'h-auto py-2', false: '' },
      dimmed: {
        true: 'text-ink-3 hover:text-ink data-[selected=true]:text-ink',
        false: '',
      },
      faint: {
        true: 'text-ink-4 hover:text-ink data-[selected=true]:text-ink',
        false: '',
      },
      // A changed file's name (G1); a dimmed row stays dimmed.
      changed: { true: '', false: '' },
      dragging: { true: 'opacity-40', false: '' },
      // `duration-quick` is a logged motion exception: direct manipulation
      // answers at once. `scale` takes no layout, so nothing beside it moves.
      // Tailwind's `transition` covers `scale` (which v4's scale-* sets).
      pressable: {
        true: 'transition duration-quick motion-safe:active:not-has-[button:active]:scale-98',
        false: '',
      },
    },
    compoundVariants: [{ changed: true, dimmed: false, faint: false, className: 'text-changed' }],
    defaultVariants: {
      size: 'md',
      twoLine: false,
      dimmed: false,
      faint: false,
      changed: false,
      dragging: false,
      pressable: false,
    },
  },
);

type ListRowOwnProps = Pick<VariantProps<typeof listRowVariants>, 'size'> & {
  /** Current row: the select tint (and aria-current). */
  selected?: boolean;
  /** A second line under the label (a reason, a path), in `type-caption`
   *  unless the node passed in colours itself. */
  description?: React.ReactNode;
  /** Right after the label on its line, never truncated (the label gives
   *  way): non-interactive marks such as the main-checkout M or a
   *  favourite's star. */
  badges?: React.ReactNode;
  /** Quiet row (ink-3) that reads normally on hover or when selected. */
  dimmed?: boolean;
  /** Quieter than `dimmed`: a row listed but outside the work (a gitignored
   *  path, the left sidebar's "Archived" and "Sleeping tasks" folds). */
  faint?: boolean;
  /** A changed file or folder: its label in the `changed` gold (G1). */
  changed?: boolean;
  dragging?: boolean;
  /** Shrinks a touch while pressed, a physical click (the task cards). */
  pressable?: boolean;
  /** The focused task or project: its label (not the second line) in semibold. */
  strong?: boolean;
  /** Before the label: a StatusDot, a file icon. An icon that doesn't
   *  colour itself rests in the icon token. */
  leading?: React.ReactNode;
  /** At the row's end: a count, a time, hover actions. */
  trailing?: React.ReactNode;
  children: React.ReactNode;
  /** Tree depth: each level indents the row by `indentStep`. */
  indent?: number;
  /** Pixels per tree level; TREE_INDENT_PX unless a tree spaces its levels wider. */
  indentStep?: number;
};

/** The row's label as a button of its own, beside `trailing`'s: its click,
 *  its context menu, and its `tooltip`, which keyboard focus shows too (a
 *  port row). `leading` and the second line are part of it, so a press on
 *  either is a press on the label. */
type LabelButtonProps = Omit<React.ComponentProps<'button'>, 'children' | 'type'> & {
  tooltip?: TooltipContent;
};

/** What only a control takes: a `div` row's press is its label button's,
 *  or its widget's (`widgetPress`). */
type Press = 'onClick' | 'onMouseDown' | 'onPointerDown';

/** The row is the button. */
type ButtonRowProps = Omit<React.ComponentProps<'button'>, 'children'> & {
  as?: 'button';
  labelButton?: undefined;
  widgetPress?: undefined;
};

/** The row is a `div`, as `trailing` holds buttons (buttons can't nest): a
 *  row of a widget that owns its role, focus and keys (`TreeRow`), or one
 *  that acts through `labelButton`. */
type ListRowDivProps = Omit<React.ComponentProps<'div'>, 'children' | Press> & {
  labelButton?: LabelButtonProps;
  /** The press of a widget's row that owns its role, focus and keys
   *  (`TreeRow`); a `div` row of no widget takes none. */
  widgetPress?: (e: React.MouseEvent) => void;
} & ({ as: 'div' } | { as?: undefined; labelButton: LabelButtonProps });

export type ListRowProps = ListRowOwnProps & (ButtonRowProps | ListRowDivProps);

/** A `strong` row's label weight: the type roles' heading weight. */
const STRONG = 'font-semibold';

/** Horizontal step per tree level in an indented `ListRow`. */
export const TREE_INDENT_PX = 12;

/** A sidebar or tree row: a leading slot, a truncating label (badges after
 *  it, an optional second line) and a trailing slot. */
export function ListRow({
  selected = false,
  description,
  dimmed = false,
  faint = false,
  changed = false,
  dragging = false,
  pressable = false,
  strong = false,
  badges,
  leading,
  trailing,
  size,
  as = 'button',
  labelButton,
  widgetPress,
  indent,
  indentStep = TREE_INDENT_PX,
  className,
  style,
  children,
  ...props
}: ListRowProps) {
  const text = <span className={cn('min-w-0 truncate', strong && STRONG)}>{children}</span>;
  // A faint row's leading icon (a fold's chevron) fades with its label: it
  // takes the row's ink-4, and the row's hover and selected ink.
  const lead = leading && (
    <span className={cn('flex h-5 shrink-0 items-center', faint ? 'text-current' : 'text-icon')}>
      {leading}
    </span>
  );
  const label = badges ? (
    <span className="flex min-w-0 items-center gap-1.5">
      {text}
      <span className="flex shrink-0 items-center gap-1">{badges}</span>
    </span>
  ) : (
    text
  );
  const lines = description ? (
    <span className="flex min-w-0 flex-1 flex-col">
      {label}
      <span className="truncate type-caption">{description}</span>
    </span>
  ) : (
    <span className="flex min-w-0 flex-1">{label}</span>
  );
  return (
    <RowFrame
      asDiv={!!labelButton || as === 'div'}
      onClick={widgetPress}
      data-selected={selected}
      aria-current={selected ? 'true' : undefined}
      className={cn(
        listRowVariants({
          size,
          dimmed: dimmed && !faint,
          faint,
          changed,
          dragging,
          pressable,
          twoLine: !!description,
        }),
        className,
        !!indent && 'pl-(--indent)',
      )}
      // px-2.5 is 10px; a tree row adds its depth to the left of it (`pl-(--indent)`).
      style={
        indent
          ? ({ ...style, '--indent': `${10 + indent * indentStep}px` } as React.CSSProperties)
          : style
      }
      {...(props as React.HTMLAttributes<HTMLElement>)}
    >
      {!labelButton && lead}
      {/* Label and trailing keep the badges' gap (gap-1), not the row's: a
          truncated name runs as close to the end as its marks sit to each
          other (T26). */}
      <span className="flex min-w-0 flex-1 items-center gap-1">
        {labelButton ? (
          <LabelButton {...labelButton}>
            {lead}
            {lines}
          </LabelButton>
        ) : (
          lines
        )}
        {trailing && (
          <span className="flex shrink-0 items-center gap-1.5 text-ink-3">{trailing}</span>
        )}
      </span>
    </RowFrame>
  );
}

/** The row's element, the row drawing its look: `Button`'s `bare`, or a
 *  `<div>` when it holds buttons, with the same focus ring for a widget
 *  that makes it focusable. */
function RowFrame({
  asDiv,
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLElement> & { asDiv: boolean }) {
  if (!asDiv)
    return (
      <Button variant="bare" className={className} {...props}>
        {children}
      </Button>
    );
  return (
    <div className={cn(focusRing, className)} {...props}>
      {children}
    </div>
  );
}

/** `ListRow`'s label as its own button, filling the label's room. */
function LabelButton({
  tooltip,
  className,
  children,
  ...props
}: LabelButtonProps & { children: React.ReactNode }) {
  return (
    <Tooltip content={tooltip}>
      <Button
        variant="bare"
        // The row's gap between the leading icon and the label.
        className={cn('flex min-w-0 flex-1 items-center gap-2 rounded-sm text-left', className)}
        {...props}
      >
        {children}
      </Button>
    </Tooltip>
  );
}
