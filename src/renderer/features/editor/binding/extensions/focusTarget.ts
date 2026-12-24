import type { Teardown } from '@renderer/platform';
import type { EditorExtension } from '../EditorController';
import { showsWidget } from '../openWidgets';

/** What a group's pane asks of the editor it shows. */
interface EditorHandle {
  focus(): void;
  showsWidget(): boolean;
}

/** Each mounted editor's handle, by its pane's holder id. */
const targets = new Map<string, EditorHandle>();

/** Focus the editor pane `holder` shows; false with none mounted. */
export function focusEditor(holder: string): boolean {
  const target = targets.get(holder);
  target?.focus();
  return target !== undefined;
}

/** Whether the editor pane `holder` shows has something open over its text that Escape closes. */
export const editorShowsWidget = (holder: string): boolean =>
  targets.get(holder)?.showsWidget() ?? false;

function offer(holder: string, handle: EditorHandle): Teardown {
  targets.set(holder, handle);
  return () => {
    if (targets.get(holder) === handle) targets.delete(holder);
  };
}

/** The rendered preview over the widget, while one is: it takes the keyboard, as typing would edit unseen. */
export interface PreviewCover {
  readonly current: HTMLElement | null;
  /** The last one had the keyboard as it went. */
  readonly wentFocused: boolean;
}

/** A pane's `PreviewCover`, and the ref that keeps it. */
export function createPreviewCover() {
  const cover = {
    current: null as HTMLElement | null,
    wentFocused: false,
    ref: (el: HTMLElement | null) => {
      cover.current = el;
      // React runs this while the element is still on the page; after, focus is on <body> whoever had it.
      return () => {
        cover.wentFocused = !!el?.contains(document.activeElement);
        cover.current = null;
      };
    },
  };
  return cover;
}

export interface FocusTargetContext {
  holder: string;
  cover: PreviewCover;
}

/**
 * Offers what the pane shows (the widget's modified side, where the cursor is, or the preview over
 * it) to whatever focuses the pane, and what either side has open.
 */
export function focusTargetExtension(): EditorExtension<FocusTargetContext> {
  return {
    attach({ modified, original, diff }, first) {
      let ctx = first;
      let covered = first.cover.current !== null;
      const handle: EditorHandle = {
        focus: () => (ctx.cover.current ?? modified).focus(),
        showsWidget: () => showsWidget(modified) || showsWidget(original),
      };
      let withdraw = offer(ctx.holder, handle);
      return {
        update(next) {
          const { holder } = ctx;
          ctx = next;
          const { current: cover, wentFocused } = next.cover;
          if (cover) {
            // Covered with the keyboard in it (a tab step onto a rendered file).
            if (diff.getContainerDomNode().contains(document.activeElement)) cover.focus();
          } else if (covered && wentFocused && document.activeElement === document.body) {
            // The preview went with the keyboard in it. Taken here, in the same commit: a task
            // later (`focus.lost`), a chord pressed meanwhile would find no pane to answer it.
            modified.focus();
          }
          covered = cover !== null;
          if (next.holder === holder) return;
          withdraw();
          withdraw = offer(next.holder, handle);
        },
        dispose: () => withdraw(),
      };
    },
  };
}
