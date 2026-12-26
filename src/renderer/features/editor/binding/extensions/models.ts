import type { editor as monacoEditor } from 'monaco-editor';
import { absolutePath } from '@renderer/features/files';
import type { LoadState } from '../../editor/useFileLoad';
import { installLinkOpener } from '../../linkOpener';
import { installLsp } from '../../lsp';
import { acquireSnapshot, acquireWorking, release } from '../../models';
import { shownRevision, type EditorView } from '../../types';
import type { EditorExtension } from '../EditorController';
import { createSignal, type Signal } from '../signal';

type Model = monacoEditor.ITextModel;

/** The revisions a view diffs: the original side's, and the modified side's
 *  (null: the working file itself). */
function viewRevisions(view: EditorView): { original: string; modified: string | null } {
  const modified = shownRevision(view);
  switch (view.kind) {
    case 'working':
      return { original: view.ref, modified };
    case 'commit':
      return { original: `${view.hash}^`, modified };
    case 'pr':
      return { original: view.base, modified };
  }
}

export interface ModelsContext {
  holder: string;
  cwd: string;
  filePath: string;
  view: EditorView;
  state: LoadState;
}

export interface PaneModels {
  /** The load whose models the widget shows (0: none yet). What decorates
   *  the models waits for this to match the load. */
  attachedLoadId: number;
  /** The working file's shared model, when the modified side is the working
   *  tree (editable); null for frozen views, deleted files, and before attaching. */
  working: Model | null;
  /** The file they are of, by its absolute path, and the commit it is from (null: the working
   *  file): while the next one loads, still the last. */
  file: string | null;
  revision: string | null;
}

const NONE: PaneModels = { attachedLoadId: 0, working: null, file: null, revision: null };

export interface ModelsExtension extends EditorExtension<ModelsContext> {
  attached: Signal<PaneModels>;
  /** The next load takes the disk's text even over unsaved edits (reload
   *  from disk), once. */
  forceNext(): void;
}

/**
 * Gives the pane's diff widget its models for each completed load: a snapshot
 * for the original side and, in the live views, the working file's shared
 * model for the modified side. Keeps each file's scroll and cursor across tab
 * switches, and releases the models it no longer shows.
 */
export function modelsExtension(): ModelsExtension {
  const attached = createSignal<PaneModels>(NONE);
  // Where each file was scrolled, for the pane's life (its widget may be replaced).
  const viewStates = new Map<string, monacoEditor.IDiffEditorViewState | null>();
  let force = false;

  return {
    attached,
    forceNext: () => {
      force = true;
    },
    attach({ diff }, first) {
      // Code intelligence and the link opener start with the first widget (once per window).
      installLsp();
      installLinkOpener();
      let shownLoad = 0;
      let letGo: (() => void) | null = null;

      const show = ({ holder, cwd, filePath, view, state }: ModelsContext) => {
        // While the next file loads, the widget keeps showing (and holding)
        // the previous one.
        if (state.kind === 'loading') return;
        const loadId =
          state.kind === 'loaded' && !state.isBinary && !state.isLargeFile ? state.loadId : 0;
        if (loadId === shownLoad) return;
        shownLoad = loadId;
        // Remember where the file on screen was scrolled, and let it go.
        // Disposal waits a macrotask, by when the widget has its new models,
        // and skips a model this load takes again.
        letGo?.();
        letGo = null;
        if (state.kind !== 'loaded' || loadId === 0) {
          attached.set(NONE);
          return;
        }

        const abs = absolutePath(cwd, filePath);
        const revs = viewRevisions(view);
        const original = acquireSnapshot(
          holder,
          abs,
          revs.original,
          state.originalContent,
          state.language,
        );
        const isWorking = revs.modified === null && state.modifiedPresent;
        const modified = isWorking
          ? acquireWorking(
              holder,
              abs,
              state.modifiedContent,
              state.language,
              { mtimeMs: state.mtimeMs, sizeBytes: state.sizeBytes },
              force,
            )
          : acquireSnapshot(
              holder,
              abs,
              revs.modified ?? 'deleted',
              state.modifiedContent,
              state.language,
            );
        force = false;

        diff.setModel({ original, modified });
        const key = modified.uri.toString();
        const saved = viewStates.get(key);
        if (saved) diff.restoreViewState(saved);
        letGo = () => {
          // A widget being disposed has dropped its models already.
          if (diff.getModel()) viewStates.set(key, diff.saveViewState());
          release(holder, original);
          release(holder, modified);
        };
        attached.set({
          attachedLoadId: loadId,
          working: isWorking ? modified : null,
          file: abs,
          revision: revs.modified,
        });
      };

      show(first);
      return {
        update: show,
        dispose() {
          letGo?.();
          letGo = null;
          attached.set(NONE);
        },
      };
    },
  };
}
