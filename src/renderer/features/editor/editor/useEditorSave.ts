import { useCallback, useState } from 'react';
import type { editor as monacoEditor } from 'monaco-editor';
import {
  beginSave,
  diskStamp,
  failSave,
  isDirty,
  markSaved,
  queueSave,
  type DiskStamp,
} from '../models';
import { confirm } from '@renderer/platform';

export interface StaleInfo {
  currentMtimeMs: number;
  currentSizeBytes: number;
}

export interface SaveApi {
  saving: boolean;
  savedPill: boolean;
  stale: StaleInfo | null;
  setStale(info: StaleInfo | null): void;
  /** Set when a save fails outright (IPC error, path rejected, write failed) —
   *  distinct from a stale conflict, which is a successful response. */
  saveError: string | null;
  setSaveError(msg: string | null): void;
  /** `expected` overrides the disk stamp sent as the optimistic-lock guard
   *  (overwrite passes the on-disk values it just learned). */
  save(expected?: DiskStamp): Promise<void>;
  overwrite(): Promise<void>;
  reloadFromDisk(): Promise<void>;
}

interface Args {
  cwd: string;
  filePath: string;
  /** The working file's shared model; null when the pane shows a frozen view. */
  model: monacoEditor.ITextModel | null;
  /** The load on screen (0: none): a fresh one drops the last file's stale
   *  and failed-save notices. */
  loadId: number;
  /** Read the file again, taking the disk's text over the buffer. */
  reload(): void;
  /** The text just written, once it is on disk. */
  onSaved?: (content: string) => void;
}

/** Saves the working file's model to disk, guarded by the stamp of its last
 *  load or save. The dirty flag and stamp live with the model (models.ts), so
 *  a save from one group is seen by the other. */
export function useEditorSave({ cwd, filePath, model, loadId, reload, onSaved }: Args): SaveApi {
  const [saving, setSaving] = useState(false);
  const [savedPill, setSavedPill] = useState(false);
  const [stale, setStale] = useState<StaleInfo | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  // State adjusted as the load changes, in the render that sees it.
  const [noticesOf, setNoticesOf] = useState(loadId);
  if (noticesOf !== loadId) {
    setNoticesOf(loadId);
    if (loadId !== 0) {
      setStale(null);
      setSaveError(null);
    }
  }

  const save = useCallback(
    (expected?: DiskStamp) => {
      if (!model) return Promise.resolve();
      // After any save of the file under way: from the text and stamp it leaves.
      return queueSave(model, async () => {
        if (!isDirty(model.uri.toString())) return;
        const stamp = expected ?? diskStamp(model);
        if (!stamp) return;
        // What is written is this version: edits typed during the write stay dirty.
        const versionId = beginSave(model);
        const content = model.getValue();
        setSaving(true);
        setSaveError(null);
        let written = false;
        try {
          const resp = await window.electronAPI.editorWriteWorking({
            cwd,
            filePath,
            content,
            expectedMtimeMs: stamp.mtimeMs,
            expectedSizeBytes: stamp.sizeBytes,
          });
          // A genuine failure (path rejected, fs error) comes back as
          // success:false — surface it instead of faking a stale conflict, which
          // would show a phantom "changed on disk" prompt and drop the edit.
          if (!resp.success || !resp.data) {
            setSaveError(resp.error ?? 'Could not save the file.');
            return;
          }
          if (resp.data.ok === false) {
            setStale({
              currentMtimeMs: resp.data.currentMtimeMs,
              currentSizeBytes: resp.data.currentSizeBytes,
            });
            return;
          }
          // Also for a model closed since: what rode on its edits was saved.
          markSaved(
            model,
            { mtimeMs: resp.data.mtimeMs, sizeBytes: resp.data.sizeBytes },
            versionId,
          );
          written = true;
          onSaved?.(content);
          setStale(null);
          setSavedPill(true);
          window.setTimeout(() => setSavedPill(false), 1000);
        } finally {
          if (!written) failSave(model);
          setSaving(false);
        }
      });
    },
    [cwd, filePath, model, onSaved],
  );

  const reloadFromDisk = useCallback(async () => {
    if (model && isDirty(model.uri.toString())) {
      const discard = await confirm({
        message: 'Discard unsaved changes and reload from disk?',
        confirmLabel: 'Discard',
        destructive: true,
      });
      if (!discard) return;
    }
    setStale(null);
    setSaveError(null);
    reload();
  }, [model, reload]);

  const overwrite = useCallback(async () => {
    if (!stale) return;
    const expected = { mtimeMs: stale.currentMtimeMs, sizeBytes: stale.currentSizeBytes };
    setStale(null);
    await save(expected);
  }, [stale, save]);

  return {
    saving,
    savedPill,
    stale,
    setStale,
    saveError,
    setSaveError,
    save,
    overwrite,
    reloadFromDisk,
  };
}
