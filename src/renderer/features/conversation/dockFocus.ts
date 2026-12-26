/** Marks what in the dock has the keyboard when the pane does: a field, or the list of a prompt's answers. */
export const TAKES_KEYS = { 'data-takes-keys': '' };

/** Marks the one of a prompt's answers that is chosen now: the keyboard starts there. */
export const CHOSEN = { 'data-chosen': '' };

const CONTROL = 'button:not(:disabled), input, textarea';

/**
 * Gives the keyboard to what in `dock` takes it (its first control, for a
 * list), or else to its first control. False when it has none.
 */
export function focusDock(dock: Element | null): boolean {
  const marked = dock?.querySelector<HTMLElement>('[data-takes-keys]');
  const within = marked ?? dock;
  const to = marked?.matches(CONTROL)
    ? marked
    : (within?.querySelector<HTMLElement>('[data-chosen]') ??
      within?.querySelector<HTMLElement>(CONTROL));
  // A draft in a field that never had focus goes on at its end, not before its first letter.
  if (to instanceof HTMLTextAreaElement && to.selectionEnd === 0) {
    to.setSelectionRange(to.value.length, to.value.length);
  }
  to?.focus();
  return !!to;
}

const MOVES: Readonly<Record<string, (at: number, last: number) => number>> = {
  ArrowDown: (at, last) => Math.min(at + 1, last),
  ArrowUp: (at, last) => (at < 0 ? last : Math.max(at - 1, 0)),
  Home: () => 0,
  End: (_, last) => last,
};

/** Moves the keyboard among a prompt's answers in `area` by an arrow key, Home or End; false for another key. */
export function moveAmongAnswers(area: Element, key: string): boolean {
  const move = MOVES[key];
  if (!move) return false;
  const answers = [
    ...area.querySelectorAll<HTMLElement>('[data-takes-keys] button:not(:disabled)'),
  ];
  const at = answers.indexOf(document.activeElement as HTMLElement);
  answers[move(at, answers.length - 1)]?.focus();
  return true;
}
