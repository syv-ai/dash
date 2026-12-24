import { useState } from 'react';
import { storage } from '@renderer/platform';
import type { Shown } from '../editorTabsStore';
import { RENDERED_MARKDOWN } from './editorPrefs';
import { previewKind, type PreviewKind } from './previewDocument';

interface FilePreviewInput {
  filePath: string;
  /** Set while this is the file `dashctl show` put here last: its own choice wins. */
  show: Pick<Shown, 'nonce' | 'rendered'> | null;
  /** What an open pointing into the source asks to reveal (a line's request, a comment), null for
   *  none: the preview would hide it. A new one shows the source. */
  target: string | number | null;
}

interface FilePreview {
  /** How the file previews; null for one that doesn't. */
  kind: PreviewKind | null;
  previewing: boolean;
  setPreviewing(on: boolean): void;
}

/**
 * Whether a pane shows its file rendered. A Markdown file opens as the person
 * last chose for any of them; an HTML file, in its source.
 */
export function useFilePreview({ filePath, show, target }: FilePreviewInput): FilePreview {
  const kind = previewKind(filePath);
  const showNonce = show?.nonce ?? null;
  // Read from storage as the file opens, not held: the other editor group may have changed it.
  const opensRendered = () =>
    show ? show.rendered && kind !== null : kind === 'markdown' && storage.get(RENDERED_MARKDOWN);

  // State adjusted as the file, the show or the target changes, in the render that sees it.
  const [state, setState] = useState(() => ({
    filePath,
    showNonce,
    target,
    on: target === null && opensRendered(),
  }));
  let now = state;
  if (state.filePath !== filePath || state.showNonce !== showNonce || state.target !== target) {
    // A show that ended (another file was shown) leaves the file as it is.
    const opened =
      state.filePath !== filePath || (showNonce !== null && state.showNonce !== showNonce);
    const aimed = target !== null && state.target !== target;
    now = {
      filePath,
      showNonce,
      target,
      on: aimed ? false : opened ? opensRendered() : state.on,
    };
    setState(now);
  }

  return {
    kind,
    previewing: now.on,
    setPreviewing: (on) => {
      setState({ ...now, on });
      if (kind === 'markdown') storage.set(RENDERED_MARKDOWN, on);
    },
  };
}
