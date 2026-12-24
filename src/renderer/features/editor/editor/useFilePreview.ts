import { useState } from 'react';
import { storage } from '@renderer/platform';
import type { TabMode } from '../tabs/editorLayout';
import type { EditorView } from '../types';
import { RENDERED_MARKDOWN } from './editorPrefs';
import { previewKind, type PreviewKind } from './previewDocument';

interface FilePreviewInput {
  filePath: string;
  view: EditorView;
  /** How the tab shows its file, where its open or the person said. */
  mode: TabMode | null;
  /** The person's own pick for the tab. */
  onRendered(on: boolean): void;
}

interface FilePreview {
  /** How the file previews; null for one that doesn't. */
  kind: PreviewKind | null;
  previewing: boolean;
  setPreviewing(on: boolean): void;
}

/**
 * Whether a pane shows its file rendered: as its tab says, else a Markdown
 * file of the working tree as the person last chose for any of them. A commit
 * or a PR opens in the source, where its changes are.
 */
export function useFilePreview({
  filePath,
  view,
  mode,
  onRendered,
}: FilePreviewInput): FilePreview {
  const kind = previewKind(filePath);
  const standing = kind === 'markdown' && view.kind === 'working';

  // Read as a file opens, not followed: a toggle in the other group leaves the file beside it.
  const opened = `${filePath}\0${mode === null}`;
  const readChoice = () => ({ opened, on: storage.get(RENDERED_MARKDOWN) });
  const [held, setHeld] = useState(readChoice);
  let choice = held;
  if (held.opened !== opened) {
    choice = readChoice();
    setHeld(choice);
  }

  return {
    kind,
    previewing: kind !== null && (mode?.rendered ?? (standing && choice.on)),
    setPreviewing: (on) => {
      onRendered(on);
      // A look at one change says nothing of the files opened to read.
      if (standing && !mode?.change) storage.set(RENDERED_MARKDOWN, on);
    },
  };
}
