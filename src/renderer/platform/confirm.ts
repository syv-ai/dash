/*
 * An in-app confirm, awaited like `window.confirm` without its native dialog:
 * `if (!(await confirm({ ... }))) return;`, or `confirmWith` for one with a
 * checkbox. A queue of one: the one
 * `app/hosts/ConfirmHost`, mounted after the app's other modals, shows the pending
 * ask over them and answers it.
 */

export interface ConfirmOptions {
  /** A short question above the message; omit when the message is one. */
  title?: string;
  message: string;
  confirmLabel: string;
  /** The way out's label, "Cancel" without. */
  cancelLabel?: string;
  /** A confirm that throws work away (Discard). */
  destructive?: boolean;
  /** Cancel has the focus, so Enter says no: a confirm whose safe answer is
   *  no (a link that may not go where it says). */
  focusCancel?: boolean;
  /** A checkbox under the message, unticked; its state comes back through
   *  `confirmWith`. */
  checkbox?: string;
}

/** A confirm's answer: the button chosen, and the checkbox's state (false
 *  when there is none). A ticked Cancel reports `checked: true`; the asker
 *  decides what that means. */
export interface ConfirmAnswer {
  confirmed: boolean;
  checked: boolean;
}

const UNANSWERED: ConfirmAnswer = { confirmed: false, checked: false };

export interface PendingConfirm extends ConfirmOptions {
  id: number;
  /** The host's answer, as it is chosen. The first answer holds. */
  settle: (answer: ConfirmAnswer) => void;
  /** The host is done showing it (its exit has run): off the queue. */
  close: () => void;
}

let pending: PendingConfirm | null = null;
/** The ask still waiting for its answer, if any: the pending one until it is answered. */
let unansweredId: number | null = null;
let nextId = 0;
const listeners = new Set<() => void>();

function set(next: PendingConfirm | null): void {
  pending = next;
  for (const listener of listeners) listener();
}

/** Ask; resolves with the button chosen and the checkbox's state. A newer
 *  ask cancels an unanswered one (unticked) and takes the host from one still
 *  closing; an answered one keeps its answer. */
export function confirmWith(options: ConfirmOptions): Promise<ConfirmAnswer> {
  return new Promise((resolve) => {
    pending?.settle(UNANSWERED);
    const id = ++nextId;
    unansweredId = id;
    set({
      ...options,
      id,
      settle: (answer) => {
        if (unansweredId === id) unansweredId = null;
        resolve(answer);
      },
      close: () => {
        if (pending?.id === id) set(null);
      },
    });
  });
}

/** Ask; resolves true on confirm, false on cancel (`confirmWith`, without
 *  the checkbox). */
export function confirm(options: Omit<ConfirmOptions, 'checkbox'>): Promise<boolean> {
  return confirmWith(options).then((answer) => answer.confirmed);
}

/** What the host reads: the pending ask, and a subscription to its changes
 *  (the shape `useSyncExternalStore` takes). */
export const confirmQueue = {
  pending: (): PendingConfirm | null => pending,
  /** An ask is up and not yet answered (one still closing is answered). */
  asking: (): boolean => unansweredId !== null,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
