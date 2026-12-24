import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@renderer/lib';
import { Button, rowFocus, Tooltip, type TooltipContent } from '@renderer/ui/primitives';

/** Each size's row height (px), for a list that places rows before it
 *  measures them (`VirtualList`'s `estimateSize`). In step with the `size`
 *  classes below. */
export const LIST_ROW_PX = { xs: 26, sm: 32, dense: 32, md: 36 } as const;

// Keyboard focus is the row's wash (`rowFocus`, which drops `Button`'s ring),
// on whichever element takes it: the button row, the label button of a `div`
// row, the widget's own element (`TreeRow`).
const listRowVariants = cva(
  cn(
    rowFocus,
    'group/row flex w-full min-w-0 items-center gap-2 rounded-lg px-2.5 text-left text-ink transition-colors hover:bg-hover data-[selected=true]:bg-select [&_svg]:shrink-0',
  ),
  {
    variants: {
      // `dense`: `sm`'s 32px with `md`'s 13px label, the left sidebar's
      // projects and tasks (the file tree's rhythm).
      size: { xs: 'h-6.5 text-sm', sm: 'h-8 text-sm', dense: 'h-8 text-base', md: 'h-9 text-base' },
      // A second line: the row grows; leading and trailing centre on both
      // lines.
      twoLine: { true: 'h-auto py-2', false: '' },
      dimmed: {
        true: 'text-ink-3 hover:text-ink data-[selected=true]:text-ink',
        false: '',
      },
      faint: {
        true: 'text-ink-4 hover:text-ink data-[selected=true]:text-ink',
        false: '',
      },
      // A changed file's name; a dimmed row stays dimmed.
      changed: { true: '', false: '' },
      // Set apart at rest: the hover fill, a step firmer under the pointer.
      tinted: { true: 'bg-hover hover:bg-select', false: '' },
      dragging: { true: 'opacity-40', false: '' },
      // `duration-quick` is a logged motion exception: direct manipulation
      // answers at once. `scale` takes no layout, so nothing beside it moves.
      // Tailwind's `transition` covers `scale` (which v4's scale-* sets). A
      // press on one of the row's own buttons isn't the row's, but a press on
      // its label button (`data-row-label`) is.
      pressable: {
        true: 'transition duration-quick motion-safe:active:not-has-[button:not([data-row-label]):active]:scale-98',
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
      tinted: false,
      dragging: false,
      pressable: false,
    },
  },
);

/** A row's look and content, whatever element renders it. */
export type ListRowLookProps = Pick<VariantProps<typeof listRowVariants>, 'size'> & {
  /** Current row: the select tint (and aria-current). */
  selected?: boolean;
  /** A second line under the label (a reason, a path), in `type-caption`
   *  unless the node passed in colours itself. */
  description?: React.ReactNode;
  /** The second line wraps to show in full, however many lines it takes. */
  descriptionWraps?: boolean;
  /** Right after the label on its line, never truncated (the label gives
   *  way): non-interactive marks such as the main-checkout M or a
   *  favourite's star. */
  badges?: React.ReactNode;
  /** Quiet row (ink-3) that reads normally on hover or when selected. */
  dimmed?: boolean;
  /** Quieter than `dimmed`: a row listed but outside the work (a gitignored
   *  path, the left sidebar's "Archived" and "Sleeping tasks" folds). */
  faint?: boolean;
  /** A changed file or folder: its label in the `changed` gold. */
  changed?: boolean;
  /** A muted fill at rest, for a row to notice among its neighbours (a new memory). */
  tinted?: boolean;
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
type LabelButtonProps = Omit<React.ComponentProps<'button'>, 'children' | 'type' | 'title'> & {
  tooltip?: TooltipContent;
};

/** What only a control takes: a `div` row's press is its label button's.
 *  A widget whose rows take one (`TreeRow`) renders its own element in the
 *  row's look (`listRowParts`), where its role, focus and keys sit. */
type Press = 'onClick' | 'onMouseDown' | 'onPointerDown';

/** The row is the button. */
type ButtonRowProps = Omit<React.ComponentProps<'button'>, 'children' | 'title'> & {
  as?: 'button';
  labelButton?: undefined;
};

/** The row is a `div`, as `trailing` holds buttons (buttons can't nest):
 *  one that acts through `labelButton`, or a row of no action. */
type ListRowDivProps = Omit<React.ComponentProps<'div'>, 'children' | 'title' | Press> &
  (
    | { as: 'div'; labelButton?: LabelButtonProps }
    | { as?: undefined; labelButton: LabelButtonProps }
  );

export type ListRowProps = ListRowLookProps & (ButtonRowProps | ListRowDivProps);

/** A `strong` row's label weight: the type roles' heading weight. */
const STRONG = 'font-semibold';

/** Horizontal step per tree level in an indented `ListRow`. */
export const TREE_INDENT_PX = 12;

/** What a row's element takes to look like one: its class, its indent and
 *  state attributes, and its content (leading, label, badges, second line,
 *  trailing). */
export interface ListRowParts {
  className: string;
  style?: React.CSSProperties;
  'data-selected': boolean;
  'aria-current': 'true' | undefined;
  children: React.ReactNode;
}

/** A row's look and content for an element its widget renders itself, with
 *  its own role, focus and keys (`TreeRow`); `ListRow` renders the rest. */
export function listRowParts({
  selected = false,
  description,
  descriptionWraps = false,
  dimmed = false,
  faint = false,
  changed = false,
  tinted = false,
  dragging = false,
  pressable = false,
  strong = false,
  badges,
  leading,
  trailing,
  size,
  labelButton,
  indent,
  indentStep = TREE_INDENT_PX,
  className,
  style,
  children,
}: ListRowLookProps & {
  labelButton?: LabelButtonProps;
  className?: string;
  style?: React.CSSProperties;
}): ListRowParts {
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
      <span className={cn('type-caption', descriptionWraps ? 'wrap-break-word' : 'truncate')}>
        {description}
      </span>
    </span>
  ) : (
    <span className="flex min-w-0 flex-1">{label}</span>
  );
  return {
    'data-selected': selected,
    'aria-current': selected ? 'true' : undefined,
    className: cn(
      listRowVariants({
        size,
        dimmed: dimmed && !faint,
        faint,
        changed,
        tinted,
        dragging,
        pressable,
        twoLine: !!description,
      }),
      className,
      !!indent && 'pl-(--indent)',
    ),
    // px-2.5 is 10px; a tree row adds its depth to the left of it (`pl-(--indent)`).
    style: indent
      ? ({ ...style, '--indent': `${10 + indent * indentStep}px` } as React.CSSProperties)
      : style,
    children: (
      <>
        {!labelButton && lead}
        {/* Label and trailing keep the badges' gap (gap-1), not the row's: a
            truncated name runs as close to the end as its marks sit to each
            other. */}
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
      </>
    ),
  };
}

/** A sidebar or list row: a leading slot, a truncating label (badges after
 *  it, an optional second line) and a trailing slot. A button, or a `div`
 *  when it holds buttons, acting through `labelButton` if at all. */
export function ListRow({
  selected,
  description,
  descriptionWraps,
  dimmed,
  faint,
  changed,
  tinted,
  dragging,
  pressable,
  strong,
  badges,
  leading,
  trailing,
  size,
  as = 'button',
  labelButton,
  indent,
  indentStep,
  className,
  style,
  children,
  ...props
}: ListRowProps) {
  const parts = listRowParts({
    selected,
    description,
    descriptionWraps,
    dimmed,
    faint,
    changed,
    tinted,
    dragging,
    pressable,
    strong,
    badges,
    leading,
    trailing,
    size,
    labelButton,
    indent,
    indentStep,
    className,
    style,
    children,
  });
  if (labelButton || as === 'div')
    return <div {...(props as React.ComponentProps<'div'>)} {...parts} />;
  return <Button variant="bare" {...(props as React.ComponentProps<'button'>)} {...parts} />;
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
        // The row draws its focus (`row-focus` looks for the mark).
        data-row-label=""
        // The row's gap between the leading icon and the label.
        className={cn(
          'flex min-w-0 flex-1 items-center gap-2 rounded-sm text-left focus-visible:outline-none',
          className,
        )}
        {...props}
      >
        {children}
      </Button>
    </Tooltip>
  );
}
