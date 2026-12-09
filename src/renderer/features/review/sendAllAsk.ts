import { create } from 'zustand';
import { useCommentsStore } from '@renderer/features/comments';
import { trayNotes } from './outline';
import { useReviewPrefs } from './reviewPrefs';

/** Send notes was asked for: the notes tray that shows next, or the one showing, focuses its Send all. */
export const useSendAllAsk = create<{ asked: boolean }>(() => ({ asked: false }));

/** Send all to take focus as the notes tray shows. */
export function askSendAll(): void {
  useSendAllAsk.setState({ asked: true });
}

/** Review mode's notes tray: Threads on its Notes, Send all focused as it shows. */
export function showReviewNotes(): void {
  useReviewPrefs.setState({ threadsPane: 'notes' });
  // With nothing to send the tray has no Send all to spend the ask, which
  // would then wait for the next tray to show.
  if (trayNotes(useCommentsStore.getState().byFile).unsent.length > 0) askSendAll();
}
