import { create } from 'zustand';

/** The Threads tab's switch: every exchange with the author, and the notes
 *  to the agent. */
export type ReviewThreadsPane = 'threads' | 'notes';

interface ReviewPrefs {
  /** Which side of the Threads tab's switch shows. */
  threadsPane: ReviewThreadsPane;
  /** Files lists every file at the PR's head, not only the changed ones. */
  allFiles: boolean;
}

/** Review mode's view choices: session-only, the same for every task. */
export const useReviewPrefs = create<ReviewPrefs>(() => ({
  threadsPane: 'threads',
  allFiles: false,
}));
