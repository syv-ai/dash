import type * as React from 'react';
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
