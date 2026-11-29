import type { editor as monacoEditor } from 'monaco-editor';
import { acquireWorking, release, retain, saveWorking } from '../../models';

/*
 * What the editor does to working files, for a test outside the editor that
 * drives the model registry (`models.ts`) as the app does: open a file in a
 * tab or a pane, let it go, reload it from disk, and save it as the editor
 * does (`saveWorking`).
 */

export { isDirty, onWorkingModel, workingPathIn, workingUri } from '../../models';

type Model = monacoEditor.ITextModel;

/** What a write of the file answers: written (with its new stamp), refused
 *  because the disk moved on, or failed. */
export type WriteResult = { written: number } | 'stale' | 'failed';

const read = (holder: string, absPath: string, text: string, mtimeMs: number, force: boolean) =>
  acquireWorking(holder, absPath, text, 'plaintext', { mtimeMs, sizeBytes: 0 }, force);

export const workingFiles = {
  /** A pane (`holder`) shows the file at `absPath`, read from disk as `text`. */
  show: (holder: string, absPath: string, text: string, mtimeMs: number): Model =>
    read(holder, absPath, text, mtimeMs, false),
  /** `holder` no longer shows `model`. */
  release,
  /** The file at `absPath` read from disk into its tab, which `retainTabs`
   *  keeps alive; with `force`, over its unsaved edits (a reload). */
  load(absPath: string, text: string, mtimeMs: number, force = false): Model {
    const model = read('\0loading', absPath, text, mtimeMs, force);
    release('\0loading', model);
    return model;
  },
  /** The tabs open now: the working files kept alive without a pane. */
  retainTabs: (absPaths: readonly string[]) => retain('tabs', absPaths),
  /**
   * Save `model` as the editor does (`saveWorking`, `useEditorSave`'s),
   * against `overwrite`'s stamp when given (the stale prompt's choice).
   * `written` hears what was written before the buffer is told.
   */
  async save(
    model: Model,
    write: (content: string, expectedMtimeMs: number) => Promise<WriteResult>,
    opts: { overwrite?: number; written?: (content: string) => void } = {},
  ): Promise<void> {
    await saveWorking(
      model,
      async (content, stamp) => {
        const result = await write(content, stamp.mtimeMs);
        if (typeof result !== 'object') return null;
        opts.written?.(content);
        return { mtimeMs: result.written, sizeBytes: 0 };
      },
      opts.overwrite === undefined ? undefined : { mtimeMs: opts.overwrite, sizeBytes: 0 },
    );
  },
};
