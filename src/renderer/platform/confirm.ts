/*
 * An in-app confirm, awaited like `window.confirm` without its native dialog:
 * `if (!(await confirm({ ... }))) return;`. A queue of one (refactor plan D19): the one
 * `app/hosts/ConfirmHost`, mounted after the app's other modals, shows the pending
 * ask over them and answers it.
 */

export interface ConfirmOptions {
  /** A short question above the message; omit when the message is one. */
  title?: string;
  message: string;
  confirmLabel: string;
  /** A confirm that throws work away (Discard). */
  destructive?: boolean;
  /** Cancel has the focus, so Enter says no: a confirm whose safe answer is
   *  no (a link that may not go where it says). */
  focusCancel?: boolean;
}

export interface PendingConfirm extends ConfirmOptions {
  id: number;
  /** The host's answer, as it is chosen: true on confirm, false on cancel.
   *  The first answer holds. */
  settle: (confirmed: boolean) => void;
  /** The host is done showing it (its exit has run): off the queue. */
  close: () => void;
}

let pending: PendingConfirm | null = null;
let nextId = 0;
const listeners = new Set<() => void>();

function set(next: PendingConfirm | null): void {
  pending = next;
  for (const listener of listeners) listener();
}

/** Ask; resolves true on confirm, false on cancel. A newer ask cancels an
 *  unanswered one and takes the host from one still closing; an answered one
 *  keeps its answer. */
export function confirm(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    pending?.settle(false);
    const id = ++nextId;
    set({
      ...options,
      id,
      settle: resolve,
      close: () => {
        if (pending?.id === id) set(null);
      },
    });
  });
}

/** What the host reads: the pending ask, and a subscription to its changes
 *  (the shape `useSyncExternalStore` takes). */
export const confirmQueue = {
  pending: (): PendingConfirm | null => pending,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
