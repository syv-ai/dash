import { useState } from 'react';
import { storage } from '@renderer/platform';
import type { TabState } from '../tabs/editorLayout';
import type { EditorView } from '../types';
import { RENDERED_MARKDOWN } from './editorPrefs';
import { previewKind, type PreviewKind } from './previewDocument';

interface FilePreviewInput {
  filePath: string;
  view: EditorView;
  /** The tab's own state, if it has any. */
  tab: TabState | null;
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
 * Whether a pane shows its file rendered: as the person picked on its tab;
 * else, in the working tree, as its open asked, or a Markdown file as they
 * last chose for any of them. A commit or a PR opens in the source, where its
 * changes are.
 */
export function useFilePreview({ filePath, view, tab, onRendered }: FilePreviewInput): FilePreview {
  const kind = previewKind(filePath);
  const working = view.kind === 'working';

  // Read as a file opens (each open gives its tab a new state), not followed: a toggle in the
  // other group leaves the file beside it.
  const readChoice = () => ({ filePath, tab, on: storage.get(RENDERED_MARKDOWN) });
  const [held, setHeld] = useState(readChoice);
  let choice = held;
  if (held.filePath !== filePath || held.tab !== tab) {
    choice = readChoice();
    setHeld(choice);
  }

  const opened = tab?.as ? tab.as === 'rendered' : kind === 'markdown' && choice.on;
  return {
    kind,
    previewing: kind !== null && (tab?.picked ?? (working && opened)),
    setPreviewing: (on) => {
      onRendered(on);
      // A look at one change says nothing of the files opened to read.
      if (kind === 'markdown' && working && tab?.as !== 'change') {
        storage.set(RENDERED_MARKDOWN, on);
      }
    },
  };
}
