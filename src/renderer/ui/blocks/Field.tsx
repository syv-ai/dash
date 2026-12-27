import * as React from 'react';
import { cn } from '@renderer/lib';
import { InfoTip } from '@renderer/ui/components';
import {
  CautionText,
  FormControl,
  Label,
  type TooltipContent,
  ErrorText,
} from '@renderer/ui/primitives';

/**
 * Form rows for dialogs (see `Dialog`). `FormSection` titles a group;
 * `SettingRow` is a setting, strictly one row (its name on the left, its
 * control at the end); `Field` is a labelled input (label above). What a
 * row does goes behind an ⓘ (`hint`); only a short, essential line (a
 * consequence, an error) stays in the open (`note`).
 *
 * Each names its one column (`grid-cols-1`): the one a bare `grid` makes is
 * never narrower than its longest unbroken text, so a long branch name would
 * push the row past the column it sits in instead of being cut.
 */

/** A titled group of rows. No card, no fill, no rules: rows are set apart by
 *  their height. */
export function FormSection({
  ref,
  title,
  hint,
  action,
  className,
  children,
}: {
  /** For a link that lands on this section (it scrolls it into view). */
  ref?: React.Ref<HTMLElement>;
  title?: React.ReactNode;
  /** What the section is for, behind an ⓘ beside the title. */
  hint?: TooltipContent;
  action?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section ref={ref} className={cn('grid content-start', className)}>
      {(title || action) && (
        <header className="flex min-h-6 items-center gap-3 pb-1">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {title && <h3 className="type-heading truncate">{title}</h3>}
            {hint && <InfoTip content={hint} />}
          </div>
          {action && <div className="flex shrink-0 items-center gap-1">{action}</div>}
        </header>
      )}
      <div className="grid grid-cols-1 gap-1">{children}</div>
    </section>
  );
}

/** A visible line under a row: kept short, for what mustn't hide in a tooltip. */
function Note({ id, children }: { id?: string; children: React.ReactNode }) {
  // A note can name a setting or a path, one long word: it breaks anywhere so
  // it never widens the column it sits in.
  return (
    <div id={id} className="type-caption wrap-anywhere">
      {children}
    </div>
  );
}

/** `fail`: an error that stops the form (a blocked flag), said in the note's
 *  ink after its `FailMark`; `warn`: a caution that lets it through (a
 *  risky flag), in the `warn` ink after its `WarnMark`. Neutral notes need no line. */
export type NoteTone = 'fail' | 'warn';

/**
 * One toned line inside a `note`, so a note can hold an error and a caution
 * side by side: `note={<NoteLine tone="fail">…</NoteLine>}`. The note keeps
 * its caption size.
 */
export function NoteLine({ tone, children }: { tone: NoteTone; children: React.ReactNode }) {
  if (tone === 'warn') return <CautionText>{children}</CautionText>;
  return <ErrorText>{children}</ErrorText>;
}

/** What a `Field`'s function child spreads onto the control its label names and its note describes. */
export interface FieldControlProps {
  id: string;
  'aria-describedby': string | undefined;
}

/**
 * A labelled input, a `note` under it only when it must be seen (a validation
 * error). Its `Label` names the one control in `children` by `htmlFor`, so
 * clicking the label focuses it and the ⓘ beside the label stays out of its
 * name; `group` when the row holds more than one control, which the label
 * then names as a group.
 */
export function Field({
  label,
  hint,
  note,
  trailing,
  fill = false,
  className,
  ...control
}: {
  label: React.ReactNode;
  hint?: TooltipContent;
  note?: React.ReactNode;
  /** At the label's end, quiet ("optional", "Drafted by the agent"). */
  trailing?: React.ReactNode;
  /** Take the height left in a flex column, the control stretching to its
   *  bottom edge (a summary beside a pane it lines up with). */
  fill?: boolean;
  className?: string;
} & (
  | {
      group?: false;
      /** One control that takes an `id` (`Input`, `Textarea`, `Select`); a
       *  function when something sits beside it (a text field's Add button):
       *  it spreads `control` onto the one the label names. */
      children:
        | React.ReactElement<{ id?: string; 'aria-describedby'?: string }>
        | ((control: FieldControlProps) => React.ReactNode);
    }
  | { group: true; children: React.ReactNode }
)) {
  const generated = React.useId();
  const group = control.group === true;
  // A control that brings its own id keeps it (Slot lets the child's win),
  // so the label names that one.
  const own = !control.group && typeof control.children !== 'function';
  const id =
    (own && (control.children as React.ReactElement<{ id?: string }>).props.id) || generated;
  const noteId = note ? `${generated}-note` : undefined;
  const name = group ? (
    <span id={id} className="type-label min-w-0 truncate-control">
      {label}
    </span>
  ) : (
    <Label htmlFor={id} className="type-label min-w-0 truncate-control">
      {label}
    </Label>
  );
  return (
    <div
      role={group ? 'group' : undefined}
      aria-labelledby={group ? id : undefined}
      aria-describedby={group ? noteId : undefined}
      className={cn(
        'grid min-w-0 grid-cols-1 content-start gap-1.5 py-1',
        fill && 'flex-1 grid-rows-fill content-stretch pb-0',
        className,
      )}
    >
      <span className="flex min-h-4 items-center gap-1.5">
        {name}
        {hint && <InfoTip content={hint} />}
        {trailing && <span className="type-caption ml-auto shrink-0 pl-2">{trailing}</span>}
      </span>
      {control.group ? (
        control.children
      ) : typeof control.children === 'function' ? (
        control.children({ id, 'aria-describedby': noteId })
      ) : (
        <FormControl id={id} describedBy={noteId}>
          {control.children}
        </FormControl>
      )}
      {note && <Note id={noteId}>{note}</Note>}
    </div>
  );
}

/**
 * A setting, strictly one row, whose name takes a second line where the row is
 * too narrow for it. `note` is a short line under it that must stay
 * visible (a consequence); `children` go under the row at full width, for
 * what the setting reveals (a path to copy, a download's progress).
 */
export function SettingRow({
  label,
  hint,
  note,
  control,
  htmlFor,
  disabled,
  children,
}: {
  label: React.ReactNode;
  hint?: TooltipContent;
  note?: React.ReactNode;
  control?: React.ReactNode;
  htmlFor?: string;
  /** Dims the name with the control. */
  disabled?: boolean;
  children?: React.ReactNode;
}) {
  const Name = htmlFor ? Label : 'span';
  return (
    <div className="grid grid-cols-1 gap-2 py-1">
      <div className="flex min-h-7.5 items-center gap-6 max-sm:gap-3">
        <div className="grid min-w-0 flex-1 gap-0.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <Name
              htmlFor={htmlFor}
              className={cn(
                'type-body min-w-0 wrap-anywhere',
                htmlFor && 'cursor-pointer',
                disabled && 'opacity-50',
              )}
            >
              {label}
            </Name>
            {hint && <InfoTip content={hint} />}
          </div>
          {note && <Note>{note}</Note>}
        </div>
        {control && <div className="flex shrink-0 items-center">{control}</div>}
      </div>
      {children}
    </div>
  );
}
