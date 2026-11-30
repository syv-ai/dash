import * as React from 'react';
import { Slot } from 'radix-ui';
import { IS_MAC } from '@renderer/lib';

/** The button Enter in a text field submits by: the form's first submit button. */
function defaultButton(form: HTMLFormElement): HTMLButtonElement | HTMLInputElement | undefined {
  return [...form.elements].find(
    (el): el is HTMLButtonElement | HTMLInputElement =>
      (el instanceof HTMLButtonElement || el instanceof HTMLInputElement) && el.type === 'submit',
  );
}

/**
 * A form whose ⌘Enter (Ctrl+Enter off macOS) submits it from any field, as
 * Enter does from a text field: by its default button, and not while that is
 * disabled. It is taken before the field's own Enter (a list's row, a new
 * line), so it submits from those too.
 */
export function Form({ onKeyDownCapture, ...props }: React.ComponentProps<'form'>) {
  return (
    <form
      {...props}
      onKeyDownCapture={(e) => {
        onKeyDownCapture?.(e);
        if (e.defaultPrevented || e.key !== 'Enter' || !(IS_MAC ? e.metaKey : e.ctrlKey)) return;
        e.preventDefault();
        const button = defaultButton(e.currentTarget);
        if (!button) e.currentTarget.requestSubmit();
        else if (!button.disabled) e.currentTarget.requestSubmit(button);
      }}
    />
  );
}

/** The one control a `Label` names by `htmlFor` (shadcn's `FormControl`): its
 *  child takes the label's `id`, so the label names it and a click on the
 *  label reaches it, while what sits beside the label (an ⓘ) stays out of
 *  its name. `describedBy` (a note, an error) joins any description the
 *  child has of its own. */
export function FormControl({
  id,
  describedBy,
  children,
}: {
  id: string;
  describedBy?: string;
  children: React.ReactElement<{ 'aria-describedby'?: string }>;
}) {
  const described =
    [children.props['aria-describedby'], describedBy].filter(Boolean).join(' ') || undefined;
  // Slot lets the child's own props win, so the description is joined on
  // the child itself.
  return (
    <Slot.Root id={id}>{React.cloneElement(children, { 'aria-describedby': described })}</Slot.Root>
  );
}
