import type { editor as monacoEditor } from 'monaco-editor';
import { acquireWorking, release, retain, saveWorking, type DiskStamp } from '../../models';

/*
 * What the editor does to working files, for a test outside the editor that
 * drives the model registry (`models.ts`) as the app does: open a file in a
 * tab or a pane, let it go, reload it from disk, and save it as the editor
 * does (`saveWorking`).
 */

export { isDirty, onWorkingModel, workingPathIn, workingUri } from '../../models';

type Model = monacoEditor.ITextModel;

export type { DiskStamp };

/** What a write of the file answers: written (with its new stamp), refused
 *  because the disk moved on, or failed. */
export type WriteResult = { written: DiskStamp } | 'stale' | 'failed';

const read = (holder: string, absPath: string, text: string, stamp: DiskStamp, force: boolean) =>
  acquireWorking(holder, absPath, text, 'plaintext', stamp, force);

export const workingFiles = {
  /** A pane (`holder`) shows the file at `absPath`, read from disk as `text`
   *  stamped `stamp`. */
  show: (holder: string, absPath: string, text: string, stamp: DiskStamp): Model =>
    read(holder, absPath, text, stamp, false),
  /** `holder` no longer shows `model`. */
  release,
  /** The file at `absPath` read from disk into its tab, which `retainTabs`
   *  keeps alive; with `force`, over its unsaved edits (a reload). */
  load(absPath: string, text: string, stamp: DiskStamp, force = false): Model {
    const model = read('\0loading', absPath, text, stamp, force);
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
    write: (content: string, expected: DiskStamp) => Promise<WriteResult>,
    opts: { overwrite?: DiskStamp; written?: (content: string) => void } = {},
  ): Promise<void> {
    await saveWorking(
      model,
      async (content, stamp) => {
        const result = await write(content, stamp);
        if (typeof result !== 'object') return null;
        opts.written?.(content);
        return result.written;
      },
      opts.overwrite,
    );
  },
};
