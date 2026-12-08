import type { Command } from '@renderer/state/keyboard';

export const REVIEW_NEXT_THREAD = 'review.nextThread';
export const REVIEW_PREV_THREAD = 'review.prevThread';
export const REVIEW_NEXT_FILE = 'review.nextFile';
export const REVIEW_PREV_FILE = 'review.prevFile';
export const REVIEW_EXIT = 'review.exit';

/**
 * Review mode's commands. The views on screen in review mode answer them
 * (the task sidebar the files and leaving, a PR file's toolbar the threads),
 * so they work from the list and the editor alike and are inert outside it.
 * The file steps and leaving have no default chord: ⌥ with F7 and F8 are
 * Monaco's own diff and problem steps.
 */
export const reviewCommands: readonly Command[] = [
  // VS Code's comment-thread keys.
  {
    id: REVIEW_NEXT_THREAD,
    label: 'Next thread or draft',
    category: 'Review',
    keys: { darwin: ['Alt+F9'], other: ['Alt+F9'] },
  },
  {
    id: REVIEW_PREV_THREAD,
    label: 'Previous thread or draft',
    category: 'Review',
    keys: { darwin: ['Alt+Shift+F9'], other: ['Alt+Shift+F9'] },
  },
  { id: REVIEW_NEXT_FILE, label: 'Next changed file', category: 'Review' },
  { id: REVIEW_PREV_FILE, label: 'Previous changed file', category: 'Review' },
  { id: REVIEW_EXIT, label: 'Leave review mode', category: 'Review' },
];
