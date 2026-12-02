import type { BlameLine } from '@shared/editor';
import { MOTION_MS } from '@renderer/lib';
import { blameResource, type BlameKey } from '../../blame/blameResource';
import { blameLabel, contiguousBlock, type BlameLabel } from '../../blame/formatBlame';
import type { BoundEditor, EditorExtension } from '../EditorController';
import { createSignal, type Signal } from '../signal';
import { frozenCommit, readOnlyView, type EditorView } from '../../types';

/**
 * The git ref to blame against for a view's *modified* side:
 *  - `working` → the working file on disk (no rev → `null`, which the
 *    IPC turns into a plain `git blame` that includes uncommitted lines)
 *  - `commit` → that commit's hash; `pr` → the PR's head, or the working
 *    file when the view is live on it
 * @internal Test seam: extensions.test.ts checks the ref alone.
 */
export function refForView(view: EditorView): string | null {
  return readOnlyView(view) ? (frozenCommit(view)?.hash ?? null) : null;
}

/** Rest-on-a-line delay before blame first appears (ms). */
const HOVER_DELAY_MS = 350;
/** The CSS fade-out's duration (`--motion-calm`). */
const BLOCK_FADE_MS = MOTION_MS.calm;
/** Grace period after the mouse leaves the editor before blame hides — lets the
 *  pointer travel onto the (interactive) label without it vanishing first. */
const LEAVE_GRACE_MS = 160;

/** A pixel band on the right overview-ruler strip marking the hovered commit's
 *  extent, plus a compact label. Positioned by `BlameCard` (top-relative). */
export interface BlameRulerMark {
  top: number;
  height: number;
  label: BlameLabel;
  /** 1-indexed inclusive line run of the hovered commit, surfaced on the card. */
  lineStart: number;
  lineEnd: number;
}

/** What blame shows now, for `BlameCard` to draw. */
export interface BlameShown {
  /** The last geometry and label: kept while hidden, so the band and card
   *  fade out in place. */
  mark: BlameRulerMark | null;
  visible: boolean;
  /** Only a move between two shown commits slides; a fresh appear doesn't
   *  glide in from the previous commit's position. */
  slide: boolean;
  /** A div inserted as the first child of Monaco's `.diffOverview` so the band
   *  paints BEHIND the ruler's diff add/delete marks; null until located. */
  host: HTMLElement | null;
}

export interface BlameContext {
  cwd: string;
  filePath: string;
  view: EditorView;
  /** Blame is on (the header's toggle, in a git worktree). Off, nothing is
   *  fetched or drawn. */
  blame: boolean;
  blameable: boolean;
}

export interface BlameExtension extends EditorExtension<BlameContext> {
  shown: Signal<BlameShown>;
  /** Keep blame shown while the pointer is over the card. */
  hold(): void;
  /** The pointer left the card: schedule the grace-period hide. */
  release(): void;
}

const HIDDEN: BlameShown = { mark: null, visible: false, slide: false, host: null };
const NO_LINES: BlameLine[] = [];
const noop = () => {};

function keyOf({ cwd, filePath, view, blame, blameable }: BlameContext): BlameKey | null {
  return blame && blameable && filePath ? { cwd, filePath, ref: refForView(view) } : null;
}

/**
 * Inline git blame for the modified editor: on a hover's rest, the hovered
 * commit's run of lines is highlighted and shown as a band + card on the
 * overview ruler (`shown`). Hovering only re-applies decorations — no IPC.
 */
export function blameExtension(): BlameExtension {
  const shown = createSignal<BlameShown>(HIDDEN);
  const patch = (next: Partial<BlameShown>) => {
    const now = shown.get();
    const keys = Object.keys(next) as Array<keyof BlameShown>;
    if (keys.some((k) => !Object.is(now[k], next[k]))) shown.set({ ...now, ...next });
  };
  let hold = noop;
  let release = noop;

  /** Follow the pointer over `lines`' file until the returned stop. */
  function hover({ modified, monaco }: BoundEditor, lines: BlameLine[]): () => void {
    const lineHeight = modified.getOption(monaco.editor.EditorOption.lineHeight);
    const block = modified.createDecorationsCollection();

    // Insert a host behind the ruler's diff marks for the band to portal into.
    // If the overview strip can't be found, the card falls back to the area.
    const overview = modified
      .getDomNode()
      ?.closest('.monaco-diff-editor')
      ?.querySelector('.diffOverview') as HTMLElement | null;
    let host: HTMLDivElement | null = null;
    if (overview) {
      host = document.createElement('div');
      host.className = 'monaco-blame-ruler-host';
      overview.insertBefore(host, overview.firstChild);
    }
    patch({ host });

    // 1-indexed, inclusive; suppresses re-renders while the mouse stays in it.
    let shownRun: { start: number; end: number } | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let outTimer: ReturnType<typeof setTimeout> | null = null;
    const clearTimer = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };
    const clearOutTimer = () => {
      if (outTimer) {
        clearTimeout(outTimer);
        outTimer = null;
      }
    };
    const paintBlock = (run: { start: number; end: number }, className: string) => {
      block.set([
        {
          range: new monaco.Range(run.start, 1, run.end, 1),
          options: { isWholeLine: true, className },
        },
      ]);
    };

    // The strip shows the whole file scaled into the editor's height, so this
    // is content→strip math, independent of scroll. Null until laid out.
    const buildMark = (run: { start: number; end: number }): BlameRulerMark | null => {
      const viewportHeight = modified.getLayoutInfo().height;
      const scrollHeight = modified.getScrollHeight();
      if (!scrollHeight || !viewportHeight) return null;
      const scale = Math.min(1, viewportHeight / scrollHeight);
      const top = modified.getTopForLineNumber(run.start) * scale;
      const bottom = (modified.getTopForLineNumber(run.end) + lineHeight) * scale;
      const blame = lines[run.start - 1];
      if (!blame) return null;
      return {
        top,
        height: Math.max(2, bottom - top),
        label: blameLabel(blame, Date.now() / 1000),
        lineStart: run.start,
        lineEnd: run.end,
      };
    };

    const hide = () => {
      clearTimer();
      if (!shownRun) return;
      const run = shownRun;
      shownRun = null;
      patch({ visible: false }); // band + label fade out, geometry retained
      clearOutTimer();
      paintBlock(run, 'monaco-blame-block-out');
      outTimer = setTimeout(() => {
        outTimer = null;
        block.clear();
      }, BLOCK_FADE_MS);
    };

    const show = (lineNumber: number) => {
      const model = modified.getModel();
      const blame = model ? lines[lineNumber - 1] : undefined;
      const run = blame ? contiguousBlock(lines, lineNumber) : null;
      if (!model || !blame || !run) {
        hide();
        return;
      }
      clearOutTimer();
      const moving = shownRun !== null;
      shownRun = run;
      paintBlock(run, 'monaco-blame-block');
      const mark = buildMark(run);
      if (mark) patch({ slide: moving, mark, visible: true });
    };

    // Hover-to-line: moving within the shown run is a no-op; another run (re)starts the
    // delay, and the current blame stays put until the new one is ready.
    const onLine = (lineNumber: number) => {
      clearTimer();
      if (shownRun && lineNumber >= shownRun.start && lineNumber <= shownRun.end) return;
      timer = setTimeout(() => {
        timer = null;
        show(lineNumber);
      }, HOVER_DELAY_MS);
    };

    // While the pointer is ON the label, no editor event (even a late
    // onMouseLeave) can hide it.
    let leaveTimer: ReturnType<typeof setTimeout> | null = null;
    let overLabel = false;
    const cancelHide = () => {
      if (leaveTimer) {
        clearTimeout(leaveTimer);
        leaveTimer = null;
      }
    };
    const scheduleHide = () => {
      if (overLabel) return; // card hover wins — never hide while on it
      clearTimer();
      cancelHide();
      leaveTimer = setTimeout(() => {
        leaveTimer = null;
        if (!overLabel) hide();
      }, LEAVE_GRACE_MS);
    };
    // Pins the shown commit: cancels the pending hide and a pending show armed
    // while crossing other lines en route.
    hold = () => {
      overLabel = true;
      clearTimer();
      cancelHide();
    };
    release = () => {
      overLabel = false;
      scheduleHide();
    };

    // On the strip's geometry changing (resize, wrap toggle, content height),
    // not on scroll, which doesn't move the band.
    const resync = () => {
      if (!shownRun) return;
      const mark = buildMark(shownRun);
      if (mark) patch({ mark });
    };
    const subs = [
      modified.onMouseMove((e) => {
        const ln = e.target.position?.lineNumber;
        if (ln) {
          cancelHide();
          onLine(ln);
        } else {
          scheduleHide();
        }
      }),
      modified.onMouseLeave(() => scheduleHide()),
      modified.onDidLayoutChange(resync),
      modified.onDidContentSizeChange(resync),
    ];

    return () => {
      clearTimer();
      clearOutTimer();
      cancelHide();
      for (const sub of subs) sub.dispose();
      block.clear();
      host?.remove();
      hold = noop;
      release = noop;
      patch({ host: null, visible: false });
    };
  }

  return {
    shown,
    hold: () => hold(),
    release: () => release(),
    attach(editor, first) {
      let id: string | null = null;
      let unsubscribe = noop;
      let lines = NO_LINES;
      let stop: (() => void) | null = null;

      const draw = (next: BlameLine[]) => {
        if (next === lines) return;
        lines = next;
        stop?.();
        stop = lines.length > 0 ? hover(editor, lines) : null;
      };

      const follow = (ctx: BlameContext) => {
        const key = keyOf(ctx);
        const nextId = key ? blameResource.id(key) : null;
        if (nextId === id) return;
        id = nextId;
        unsubscribe();
        unsubscribe = noop;
        if (!key) {
          draw(NO_LINES);
          return;
        }
        const read = () => draw(blameResource.get(key).data ?? NO_LINES);
        unsubscribe = blameResource.subscribe(key, read);
        read();
      };

      follow(first);
      return {
        update: follow,
        dispose() {
          unsubscribe();
          stop?.();
          stop = null;
        },
      };
    },
  };
}
