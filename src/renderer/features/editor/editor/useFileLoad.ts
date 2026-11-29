import { useCallback, useMemo, useState } from 'react';
import type { IpcErrorCode } from '@shared/types';
import { createResource, ipc, useResource, type Resource } from '@renderer/platform';
import { useLatest } from '@renderer/ui';
import { frozenCommit, type EditorView } from '../types';

export type LoadState =
  | { kind: 'loading' }
  /** No file selected (e.g. a clean working tree has nothing to auto-pick). */
  | { kind: 'empty' }
  /** `code` IS_DIRECTORY: the path names a folder (a stale tab). */
  | { kind: 'error'; message: string; code?: IpcErrorCode }
  | {
      kind: 'loaded';
      /** Monotonic id, bumped once per completed read. Consumers that must
       *  reset their buffers on a *fresh load* key off this instead of the
       *  state object's identity — in-place patches (save updating mtime/size)
       *  create a new object but keep the same loadId. */
      loadId: number;
      /** The file this load read. */
      filePath: string;
      originalContent: string;
      modifiedContent: string;
      mtimeMs: number;
      sizeBytes: number;
      isBinary: boolean;
      isLargeFile: boolean;
      language: string;
      modifiedPresent: boolean;
    };

interface FileKey {
  cwd: string;
  filePath: string;
  view: EditorView;
  /** The pane's read count: each read (new inputs, a reload) is a new key. */
  read: number;
}

/** What one read settles at: the file, or why it couldn't be read. */
type Settled = Extract<LoadState, { kind: 'loaded' | 'error' }>;

/** Bumped once per completed read, across every pane. */
let loadSeq = 0;

const failure = (resp: { error?: string; code?: IpcErrorCode }): Settled => ({
  kind: 'error',
  message: resp.error ?? 'Failed to load file',
  code: resp.code,
});

/** One read of working-tree or commit content for (cwd, filePath, view). */
async function readFile({ cwd, filePath, view }: FileKey): Promise<Settled> {
  if (view.kind === 'working' || (view.kind === 'pr' && view.live)) {
    // The working file on disk, against HEAD or the index, or against a
    // PR's base when the checkout is at its head (a live PR view).
    const resp =
      view.kind === 'working'
        ? await ipc().editorReadWorking({ cwd, filePath, ref: view.ref })
        : await ipc().editorReadAgainstBase({ cwd, filePath, base: view.base });
    if (!resp.success || !resp.data) return failure(resp);
    return {
      kind: 'loaded',
      loadId: ++loadSeq,
      filePath,
      originalContent: resp.data.originalContent,
      modifiedContent: resp.data.workingContent ?? '',
      mtimeMs: resp.data.mtimeMs,
      sizeBytes: resp.data.sizeBytes,
      isBinary: resp.data.isBinary,
      isLargeFile: resp.data.isLargeFile,
      language: resp.data.language,
      modifiedPresent: resp.data.workingContent !== null,
    };
  }
  const frozen = frozenCommit(view)!;
  const resp = await ipc().editorReadCommit({
    cwd,
    filePath,
    hash: frozen.hash,
    base: frozen.base,
  });
  if (!resp.success || !resp.data) return failure(resp);
  return {
    kind: 'loaded',
    loadId: ++loadSeq,
    filePath,
    originalContent: resp.data.originalContent,
    modifiedContent: resp.data.modifiedContent,
    mtimeMs: 0,
    sizeBytes: 0,
    isBinary: resp.data.isBinary,
    isLargeFile: resp.data.isLargeFile,
    language: resp.data.language,
    modifiedPresent: true,
  };
}

/**
 * One pane's file reads, latest wins. Each read has its own key (`read`), so
 * a file opened again is read again and nothing cached is shown. It keeps
 * one key it isn't showing (`keep: 1`): the one the render that switches
 * keys reads before it subscribes; with none kept, the old key's release
 * would evict it and its subscriber would never settle. A path that names a
 * folder (`IS_DIRECTORY`) is reported as its read lands.
 */
function createFileReads(isDirectory: (path: string) => void): Resource<FileKey, Settled> {
  return createResource<FileKey, Settled>({
    name: 'editor file',
    key: ({ cwd, filePath, view, read }) => JSON.stringify([cwd, filePath, view, read]),
    fetch: async (key) => {
      const settled = await readFile(key);
      if (settled.kind === 'error' && settled.code === 'IS_DIRECTORY') isDirectory(key.filePath);
      return settled;
    },
    keep: 1,
    // Every read is its own load (its own `loadId`), the same text or not.
    equal: () => false,
  });
}

const LOADING: LoadState = { kind: 'loading' };
const EMPTY: LoadState = { kind: 'empty' };

/** Loads working-tree or commit content for one (cwd, filePath, view), for
 *  one pane. The returned `state` is always for the most recent set of
 *  inputs: `loading` from the render that changes them. The hook does NOT
 *  handle decorations or draft buffers — those are caller concerns. */
export function useFileLoad(
  cwd: string,
  filePath: string,
  view: EditorView,
  /** `filePath` turned out to be a folder (a tab from before it was one). */
  onIsDirectory?: (path: string) => void,
): {
  state: LoadState;
  /** Read the file again (reload from disk), `loading` meanwhile. */
  reload(): void;
} {
  const isDirectory = useLatest(onIsDirectory);
  const [reads] = useState(() => createFileReads((path) => isDirectory.current?.(path)));
  // Each read is a new key: another (cwd, filePath, view), or a reload.
  // Derived while rendering, so a reload is safe to ask for in render too.
  const inputs = JSON.stringify([cwd, filePath, view]);
  const [read, setRead] = useState({ inputs, n: 0 });
  const n = read.inputs === inputs ? read.n : read.n + 1;
  if (read.inputs !== inputs) setRead({ inputs, n });
  const reload = useCallback(() => setRead((r) => ({ ...r, n: r.n + 1 })), []);
  const empty = !filePath;
  const shown = useResource(reads, empty ? null : { cwd, filePath, view, read: n });
  const state = useMemo((): LoadState => {
    if (empty) return EMPTY;
    if (shown.data !== undefined) return shown.data;
    // The read itself threw (the bridge, not the file).
    if (shown.status === 'error') {
      return failure({ error: shown.error instanceof Error ? shown.error.message : undefined });
    }
    return LOADING;
  }, [shown, empty]);
  return { state, reload };
}
