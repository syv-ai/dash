import type { MouseEvent } from 'react';

/** A button's click inside a clickable row: its own, not the row's too. */
export const rowAction =
  (run: () => void) =>
  (e: MouseEvent): void => {
    e.stopPropagation();
    run();
  };
