import type { PrReview, PrReviewThread } from '@shared/types';
import {
  createSignal,
  createTrackedZones,
  type EditorExtension,
  type Page,
  type PaneSurface,
  type Signal,
} from '@renderer/features/editor';
import { prReviews, type PrTarget } from '../prStore';
import { inlineThreads } from './prViewPolicy';

export const THREAD_PAD_PX = 8;
// Before a card is measured: close enough that the first paint barely shifts.
const INITIAL_HEIGHT_PX = 120;
// A resolved thread starts folded to its one-line header.
const INITIAL_FOLDED_PX = 44;

const NO_THREADS: PrReviewThread[] = [];
/** The one part of a thread's overlay: its card. */
const CARD = 'card';

const prOf = ({ view, projectId, cwd }: PaneSurface): PrTarget | null =>
  view.kind === 'pr' && projectId ? { projectId, cwd, number: view.number } : null;

/**
 * A PR's review threads under the lines of the file a pane shows, on its
 * Monaco widget, outside React: one tracked zone (`createTrackedZones`)
 * below each thread's last line, as tall as its card measured, and the card
 * (a React overlay in the editor area, `PrThreadOverlay`) kept on it. It
 * reads the PR cache itself and publishes the file's threads (`threads`);
 * the pane's render draws them and tells it the file and view, and it
 * reserves their room once that render is in the page, so a card and its
 * room arrive in one frame. Outside a PR's view it holds nothing.
 */
export function createThreadZones(page: Pick<Page, 'observe' | 'spacer'>) {
  /** The open file's threads on the PR's side, once the file has loaded. */
  const threads: Signal<PrReviewThread[]> = createSignal(NO_THREADS);
  /** Counts the editor's layouts: the cards' horizontal place follows them
   *  (side by side moves the modified column). */
  const layout = createSignal(0);
  const zones = createTrackedZones(page);

  const place = (id: string) => {
    const card = zones.element(CARD, id);
    const { top } = zones.box(id);
    if (card && top !== undefined) card.style.top = `${top + THREAD_PAD_PX}px`;
  };

  const zoneHeight = (t: Pick<PrReviewThread, 'id' | 'resolved'>) =>
    (zones.measured(CARD, t.id) ?? (t.resolved ? INITIAL_FOLDED_PX : INITIAL_HEIGHT_PX)) +
    THREAD_PAD_PX * 2;

  /** Room for the threads drawn: one zone each, below its last line. */
  const reserve = () =>
    zones.set(
      threads
        .get()
        .map((t) => ({ key: t.id, afterLineNumber: t.line ?? 0, height: zoneHeight(t) })),
    );

  const extension: EditorExtension<PaneSurface> = {
    attach(widget, first) {
      let pane = first;
      /** The PR whose review is followed, and how to stop. */
      let following: { id: string; stop: () => void } | null = null;
      /** What the threads were last read from. */
      let shown: { review: PrReview | null; filePath: string; loaded: boolean } | null = null;

      const show = () => {
        const pr = prOf(pane);
        const review = pr ? (prReviews.get(pr).data ?? null) : null;
        const next = { review, filePath: pane.filePath, loaded: pane.isFileLoaded };
        if (
          shown?.review === next.review &&
          shown.filePath === next.filePath &&
          shown.loaded === next.loaded
        ) {
          return;
        }
        shown = next;
        const on = review && next.loaded ? inlineThreads(review, next.filePath) : NO_THREADS;
        threads.set(on.length > 0 ? on : NO_THREADS);
      };

      const follow = () => {
        const pr = prOf(pane);
        const id = pr ? prReviews.id(pr) : null;
        if (id !== (following?.id ?? null)) {
          following?.stop();
          following = pr && id !== null ? { id, stop: prReviews.subscribe(pr, show) } : null;
        }
        show();
      };

      const laidOut = widget.modified.onDidLayoutChange(() => layout.set(layout.get() + 1));
      zones.attach(widget.modified, place);
      follow();
      reserve();

      return {
        // After each render: room for the threads it drew.
        update(next) {
          pane = next;
          follow();
          reserve();
        },
        dispose() {
          following?.stop();
          laidOut.dispose();
          zones.detach();
          threads.set(NO_THREADS);
        },
      };
    },
  };

  return {
    extension,
    threads,
    layout,

    /** A thread card's wrapper, as a ref (the same function each render):
     *  measured, and moved onto its zone. */
    wrapperRef: (id: string) =>
      zones.ref(CARD, id, (px) => zones.resize(id, px + THREAD_PAD_PX * 2)),
  };
}

export type ThreadZones = ReturnType<typeof createThreadZones>;
