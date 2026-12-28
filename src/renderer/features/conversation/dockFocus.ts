/** Marks what in the dock has the keyboard when the pane does: a field, the list of a prompt's answers, or what stands there until either comes. */
export const TAKES_KEYS = { 'data-takes-keys': '' };

/** Marks the one of a prompt's answers that is chosen now: the keyboard starts there. */
export const CHOSEN = { 'data-chosen': '' };

/** Marks the strip of a panel's tabs. */
export const PANEL_TABS = { 'data-panel-tabs': '' };

/** Marks the field a panel's options are searched in. */
export const PANEL_SEARCH = { 'data-panel-search': '' };

/** Marks the foot of a conversation: its dock, and what runs under that. */
export const CONVERSATION_DOCK = { 'data-conversation-dock': '' };

/** Marks the list of what runs, under the message box. */
export const RUNNING = { 'data-running': '' };

/** The selector for what has the marker. */
const marked = (marker: object) => `[${Object.keys(marker)[0]}]`;

/** The first match in `within` but for one in the still a `Fade` leaves as it fades out: that has the markers too. */
const findIn = (within: Element | null | undefined, selector: string): HTMLElement | undefined =>
  [...(within?.querySelectorAll<HTMLElement>(selector) ?? [])].find((el) => !el.closest('[inert]'));

const CONTROL = 'button:not(:disabled), input, textarea';

/**
 * Gives the keyboard to what in `dock` takes it (its first control, for a
 * list), or else to its first control. False when it has none.
 */
export function focusDock(dock: Element | null): boolean {
  const taker = findIn(dock, marked(TAKES_KEYS));
  const within = taker ?? dock;
  const to = taker?.matches(`${CONTROL}, [tabindex]`)
    ? taker
    : (findIn(within, marked(CHOSEN)) ?? findIn(within, CONTROL));
  // A draft in a field that never had focus goes on at its end, not before its first letter.
  if (to instanceof HTMLTextAreaElement && to.selectionEnd === 0) {
    to.setSelectionRange(to.value.length, to.value.length);
  }
  to?.focus();
  return !!to;
}

/** Whether `el` is what takes the dock's keyboard, or in it. */
export const takesKeys = (el: Element | null): boolean => !!el?.closest(marked(TAKES_KEYS));

/** Gives the keyboard to the search of the panel `within` is in; false for a panel without one. */
export function focusSearch(within: Element | null): boolean {
  const field = findIn(within?.closest('section'), marked(PANEL_SEARCH));
  field?.focus();
  return !!field;
}

/** Gives the keyboard to the tab at `at` of the panel `within` is in, or the one shown; false for a panel without tabs. */
export function focusTab(within: Element | null, at?: number): boolean {
  const tabs = within
    ?.closest('section')
    ?.querySelectorAll<HTMLElement>(`${marked(PANEL_TABS)} button`);
  const tab = [...(tabs ?? [])].find((el, i) =>
    at === undefined ? el.getAttribute('aria-checked') === 'true' : i === at,
  );
  tab?.focus();
  return !!tab;
}

/** Gives the keyboard to the first of what runs under the message box `box`; false where nothing does. */
export function focusRunning(box: Element): boolean {
  const first = findIn(box.closest(marked(CONVERSATION_DOCK)), `${marked(RUNNING)} [data-key]`);
  first?.focus();
  return !!first;
}

const answersIn = (area: Element) => [
  ...area.querySelectorAll<HTMLElement>(`${marked(TAKES_KEYS)} button:not(:disabled)`),
];

/** Whether the keyboard is on the first of a prompt's answers in `area`. */
export const isOnFirst = (area: Element): boolean => answersIn(area)[0] === document.activeElement;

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
  const answers = answersIn(area);
  const at = answers.indexOf(document.activeElement as HTMLElement);
  answers[move(at, answers.length - 1)]?.focus();
  return true;
}
