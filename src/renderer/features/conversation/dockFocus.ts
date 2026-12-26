/** Marks what in the dock has the keyboard when the pane does: a field, or the list of a prompt's answers. */
export const TAKES_KEYS = { 'data-takes-keys': '' };

const CONTROL = 'button:not(:disabled), input, textarea';

/**
 * Gives the keyboard to what in `dock` takes it (its first control, for a
 * list), or else to its first control. False when it has none.
 */
export function focusDock(dock: Element | null): boolean {
  const marked = dock?.querySelector<HTMLElement>('[data-takes-keys]');
  const within = marked ?? dock;
  const to = marked?.matches(CONTROL) ? marked : within?.querySelector<HTMLElement>(CONTROL);
  // A draft in a field that never had focus goes on at its end, not before its first letter.
  if (to instanceof HTMLTextAreaElement && to.selectionEnd === 0) {
    to.setSelectionRange(to.value.length, to.value.length);
  }
  to?.focus();
  return !!to;
}
