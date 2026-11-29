import type { editor as monacoEditor } from 'monaco-editor';
import type { PrReview, PrReviewThread } from '@shared/types';
import type { ZoneDeps } from '@renderer/features/comments/browser';
import {
  createSignal,
  type BoundEditor,
  type EditorExtension,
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

type ZoneEntry = { id: string; zone: monacoEditor.IViewZone };

const prOf = ({ view, projectId, cwd }: PaneSurface): PrTarget | null =>
  view.kind === 'pr' && projectId ? { projectId, cwd, number: view.number } : null;

/**
 * A PR's review threads under the lines of the file a pane shows, on its
 * Monaco widget, outside React: one view zone below each thread's last line,
 * as tall as its card measured, and the card (a React overlay in the editor
 * area, `PrThreadOverlay`) moved to the zone's top from Monaco's layout
 * callback: the pattern the comment bubbles use, minus editing and
 * animation. It reads the PR cache itself; the pane's render tells it the
 * file and view. Outside a PR's view it holds nothing.
 */
export function createThreadZones(deps: ZoneDeps) {
  /** The widget bound now: the overlay reads its geometry. */
  const editor = createSignal<BoundEditor | null>(null);
  /** The open file's threads on the PR's side, once the file has loaded:
   *  each has a zone. */
  const threads: Signal<PrReviewThread[]> = createSignal(NO_THREADS);
  /** Counts the editor's layouts: the cards' horizontal place follows them
   *  (side by side moves the modified column). */
  const layout = createSignal(0);

  const heights = new Map<string, number>();
  const tops = new Map<string, number>();
  const zones = new Map<string, ZoneEntry>();
  const wrappers = new Map<string, HTMLElement>();
  const refs = new Map<string, (el: HTMLElement | null) => void>();
  let modified: monacoEditor.ICodeEditor | null = null;

  const place = (id: string) => {
    const el = wrappers.get(id);
    const top = tops.get(id);
    if (el && top !== undefined) el.style.top = `${top + THREAD_PAD_PX}px`;
  };

  const zoneHeight = (t: Pick<PrReviewThread, 'id' | 'resolved'>) =>
    (heights.get(t.id) ?? (t.resolved ? INITIAL_FOLDED_PX : INITIAL_HEIGHT_PX)) + THREAD_PAD_PX * 2;

  /** One zone per thread, below its last line. */
  const reserve = (next: PrReviewThread[]) => {
    modified?.changeViewZones((accessor) => {
      for (const { id } of zones.values()) accessor.removeZone(id);
      zones.clear();
      tops.clear();
      for (const t of next) {
        const zone: monacoEditor.IViewZone = {
          afterLineNumber: t.line ?? 0,
          heightInPx: zoneHeight(t),
          domNode: deps.spacer(),
          onDomNodeTop: (top) => {
            tops.set(t.id, top);
            place(t.id);
          },
        };
        zones.set(t.id, { id: accessor.addZone(zone), zone });
      }
    });
  };

  /** A card's wrapper measured `px` tall: its zone follows. */
  const measured = (id: string, px: number) => {
    if (heights.get(id) === px) return;
    heights.set(id, px);
    const entry = zones.get(id);
    if (!entry) return;
    entry.zone.heightInPx = px + THREAD_PAD_PX * 2;
    modified?.changeViewZones((accessor) => accessor.layoutZone(entry.id));
  };

  const extension: EditorExtension<PaneSurface> = {
    attach(widget, first) {
      modified = widget.modified;
      let pane = first;
      /** The PR whose review is followed, and how to stop. */
      let following: { id: string; stop: () => void } | null = null;
      /** What the zones were last made from. */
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
        if (on.length === 0 && zones.size === 0) {
          threads.set(NO_THREADS);
          return;
        }
        reserve(on);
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
      editor.set(widget);
      follow();

      return {
        update(next) {
          pane = next;
          follow();
        },
        dispose() {
          following?.stop();
          laidOut.dispose();
          reserve(NO_THREADS);
          threads.set(NO_THREADS);
          editor.set(null);
          modified = null;
        },
      };
    },
  };

  return {
    extension,
    editor,
    threads,
    layout,

    /** A thread card's wrapper, as a ref (the same function each render):
     *  measured, and moved onto its zone. */
    wrapperRef(id: string): (el: HTMLElement | null) => void {
      let ref = refs.get(id);
      if (!ref) {
        let stop: (() => void) | null = null;
        ref = (el) => {
          stop?.();
          stop = null;
          if (!el) {
            wrappers.delete(id);
            return;
          }
          wrappers.set(id, el);
          place(id);
          stop = deps.observe(el, (px) => measured(id, px));
        };
        refs.set(id, ref);
      }
      return ref;
    },
  };
}

export type ThreadZones = ReturnType<typeof createThreadZones>;
