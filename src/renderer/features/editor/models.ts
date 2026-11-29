import type { editor as monacoEditor, IDisposable } from 'monaco-editor';
import { tellBuffer } from './buffers';
import { monaco } from './monaco-workers';

/*
 * A working-tree file is one model per absolute path, at `file://<abs>`,
 * shared by every tab and group that shows it: an edit in one group shows in
 * the other, and the file is dirty once, not per view. Language servers sync
 * exactly these documents (`onWorkingModel` is the hook).
 *
 * Everything else (HEAD, the index, a commit, a branch base: the frozen side
 * of a diff) is a snapshot at `git:<abs>?<rev>`, a scheme nothing syncs.
 *
 * A model lives while something holds it: a pane holds the pair it shows
 * (`acquire*`/`release`), and the tab layout retains the working files that
 * are open in a tab (`retain`), so a background tab keeps its unsaved edits.
 * Released models are disposed a macrotask later, after any diff widget that
 * showed them has been given its next models (the reverse order throws).
 */

type Model = monacoEditor.ITextModel;

/** When the file on disk was last read or written: the guard a save sends. */
export interface DiskStamp {
  mtimeMs: number;
  sizeBytes: number;
}

interface Entry {
  model: Model;
  holders: Set<string>;
  /** Working files only: the alternative version id at the last load or save
   *  (undoing back to it is clean again), and the disk stamp then; and the
   *  stamps the saves since the last read wrote over: a read that answers
   *  one of them was of the file before a save of this model. */
  saved?: { versionId: number; stamp: DiskStamp; dirty: boolean; writtenOver: DiskStamp[] };
  sub?: IDisposable;
}

const entries = new Map<string, Entry>();
/** Per holder (a tab layout), the uris it keeps alive without showing them. */
const retained = new Map<string, Set<string>>();

/** The working-tree file's uri. */
export function workingUri(absPath: string): string {
  return monaco.Uri.file(absPath).toString();
}

/** A frozen revision of a file (`rev`: HEAD, index, a sha, a base ref). */
export function snapshotUri(absPath: string, rev: string): string {
  return monaco.Uri.from({ scheme: 'git', path: absPath, query: rev }).toString();
}

/** The working file at `uri` as a path inside the folder `dir` (forward
 *  slashes, as git names it); null for a file outside it. Compared as
 *  written: a uri that names the file another way (a language server's
 *  realpath, another case on a case-insensitive disk) is outside. */
export function workingPathIn(dir: string, uri: string): string | null {
  const prefix = workingUri(dir.replace(/[\\/]+$/, '')) + '/';
  return uri.startsWith(prefix) ? decodeURIComponent(uri.slice(prefix.length)) : null;
}

// ── Change feed (dirty flags) ────────────────────────────────

let version = 0;
const listeners = new Set<() => void>();

function notify(): void {
  version++;
  for (const l of listeners) l();
}

/** For useSyncExternalStore: fires when any working file's dirty flag flips. */
export function subscribeDirty(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function dirtyVersion(): number {
  return version;
}

export function isDirty(uri: string): boolean {
  return entries.get(uri)?.saved?.dirty ?? false;
}

/** Any unsaved working file whose uri passes `where`. */
export function anyDirty(where: (uri: string) => boolean): boolean {
  for (const [uri, e] of entries) if (e.saved?.dirty && where(uri)) return true;
  return false;
}

/** Any unsaved working file under `dir`. */
export function anyDirtyUnder(dir: string): boolean {
  return anyDirty((uri) => workingPathIn(dir, uri) !== null);
}

function updateDirty(e: Entry): void {
  if (!e.saved) return;
  const dirty = e.model.getAlternativeVersionId() !== e.saved.versionId;
  if (dirty === e.saved.dirty) return;
  e.saved.dirty = dirty;
  notify();
}

/** The model matches the disk as of `versionId`. */
function settle(e: Entry, stamp: DiskStamp, versionId: number): void {
  if (!e.saved) return;
  e.saved.versionId = versionId;
  e.saved.stamp = stamp;
  updateDirty(e);
}

// ── Working-model lifecycle hook (language servers, 5b) ──────

export interface WorkingModelListener {
  opened(model: Model): void;
  closed(model: Model): void;
}

const workingListeners = new Set<WorkingModelListener>();

/** Follow working-tree models as they open and close: document sync hooks in
 *  here (`didOpen`/`didClose`; `model.onDidChangeContent` for `didChange`).
 *  Models already open are reported at once. */
export function onWorkingModel(listener: WorkingModelListener): () => void {
  workingListeners.add(listener);
  for (const e of entries.values()) if (e.saved) listener.opened(e.model);
  return () => workingListeners.delete(listener);
}

// ── Acquire / release ────────────────────────────────────────

function setLanguage(model: Model, language: string): void {
  const lang = language || 'plaintext';
  if (model.getLanguageId() !== lang) monaco.editor.setModelLanguage(model, lang);
}

const sameStamp = (a: DiskStamp, b: DiskStamp) =>
  a.mtimeMs === b.mtimeMs && a.sizeBytes === b.sizeBytes;

/** The working file at `absPath`, held by `holder`. Unsaved edits win over
 *  the freshly read `text`, unless `force` (reload from disk: it always loads
 *  `text`, ending the undo history); so does the model's version when `text`
 *  is the file as a save of it found it (a read made before the save,
 *  answered after). Judged by the stamps the saves wrote over, not by which
 *  is older: a file moved in keeps its older mtime (`mv`, `cp -p`, an
 *  unzip), and a coarse clock gives two writes one. */
export function acquireWorking(
  holder: string,
  absPath: string,
  text: string,
  language: string,
  stamp: DiskStamp,
  force = false,
): Model {
  const uri = workingUri(absPath);
  const existing = entries.get(uri);
  if (existing?.saved) {
    existing.holders.add(holder);
    setLanguage(existing.model, language);
    const { saved } = existing;
    const writtenOver = saved.writtenOver.some((over) => sameStamp(over, stamp));
    if (force || (!saved.dirty && !writtenOver)) {
      const hadEdits = saved.dirty;
      saved.writtenOver = [];
      // A reload from disk loads even the text the buffer has: `setValue`
      // ends the undo history (a flush), so no undo brings back the edits
      // given up, though they had come back round to the file's text.
      if (force || existing.model.getValue() !== text) existing.model.setValue(text);
      settle(existing, stamp, existing.model.getAlternativeVersionId());
      // The disk's text over unsaved edits (a reload from disk).
      if (hadEdits) tellBuffer('discarded', uri);
    }
    return existing.model;
  }
  const model = monaco.editor.createModel(text, language || 'plaintext', monaco.Uri.parse(uri));
  const entry: Entry = {
    model,
    holders: new Set([holder]),
    saved: { versionId: model.getAlternativeVersionId(), stamp, dirty: false, writtenOver: [] },
  };
  entry.sub = model.onDidChangeContent(() => {
    const wasDirty = entry.saved!.dirty;
    updateDirty(entry);
    // Undone back to what is on disk.
    if (wasDirty && !entry.saved!.dirty) tellBuffer('discarded', uri);
  });
  entries.set(uri, entry);
  for (const l of workingListeners) l.opened(model);
  return model;
}

/** A frozen revision of `absPath`, held by `holder`. */
export function acquireSnapshot(
  holder: string,
  absPath: string,
  rev: string,
  text: string,
  language: string,
): Model {
  const uri = snapshotUri(absPath, rev);
  const existing = entries.get(uri);
  if (existing) {
    existing.holders.add(holder);
    setLanguage(existing.model, language);
    // HEAD and the index move; a sha's text never changes.
    if (existing.model.getValue() !== text) existing.model.setValue(text);
    return existing.model;
  }
  const model = monaco.editor.createModel(text, language || 'plaintext', monaco.Uri.parse(uri));
  entries.set(uri, { model, holders: new Set([holder]) });
  return model;
}

/** `holder` no longer shows `model`. */
export function release(holder: string, model: Model): void {
  const uri = model.uri.toString();
  entries.get(uri)?.holders.delete(holder);
  scheduleDispose(uri);
}

/** Held until a tab layout retains it: see `holdUntilRetained`. */
const UNTIL_RETAINED = '\0until-retained';

/** Keep exactly these working files alive for `holder` (the open tabs). */
export function retain(holder: string, absPaths: readonly string[]): void {
  const next = new Set(absPaths.map(workingUri));
  for (const uri of next) entries.get(uri)?.holders.delete(UNTIL_RETAINED);
  const prev = retained.get(holder);
  if (next.size === 0) retained.delete(holder);
  else retained.set(holder, next);
  if (prev) for (const uri of prev) if (!next.has(uri)) scheduleDispose(uri);
}

/** Drop everything `holder` retains (its layout went away). */
export function releaseRetained(holder: string): void {
  retain(holder, []);
}

/** Keep `model` alive until a tab layout retains it: a file an edit touched
 *  (a rename across files) whose tab is being opened, so its unsaved edits
 *  survive until the tab holds it. */
export function holdUntilRetained(model: Model): void {
  const uri = model.uri.toString();
  const e = entries.get(uri);
  if (!e) return;
  for (const set of retained.values()) if (set.has(uri)) return;
  e.holders.add(UNTIL_RETAINED);
}

function isHeld(uri: string): boolean {
  const e = entries.get(uri);
  if (!e) return false;
  if (e.holders.size > 0) return true;
  for (const set of retained.values()) if (set.has(uri)) return true;
  return false;
}

function scheduleDispose(uri: string): void {
  setTimeout(() => {
    const e = entries.get(uri);
    if (!e || isHeld(uri)) return;
    entries.delete(uri);
    e.sub?.dispose();
    const wasDirty = e.saved?.dirty ?? false;
    if (e.saved) for (const l of workingListeners) l.closed(e.model);
    e.model.dispose();
    if (wasDirty) notify();
    // Closed with unsaved edits; or, clean only as of the last save, while
    // the save under way writes edits it no longer has (undone since).
    if (wasDirty || writing.has(uri)) tellBuffer('discarded', uri);
  }, 0);
}

// ── Save state ───────────────────────────────────────────────

/** The save of each working file under way, by uri: the last one queued. */
const saves = new Map<string, Promise<unknown>>();
/** The working files being written: from `beginSave` to its end (`saveWorking`). */
const writing = new Set<string>();

/**
 * Run `save` of `model`'s file once the one before it has ended: one save of a
 * file at a time. Each reads the disk stamp the one before left (a save sent
 * beside another would carry the stamp the other replaces). What rides on the
 * buffer hears each save begin and end before the next begins (`beginSave` …
 * `markSaved`/`failSave`).
 */
function queueSave<T>(model: Model, save: () => Promise<T>): Promise<T> {
  const uri = model.uri.toString();
  const prev = saves.get(uri);
  const queued = prev ? prev.then(save, save) : save();
  saves.set(uri, queued);
  void queued
    .finally(() => {
      if (saves.get(uri) === queued) saves.delete(uri);
    })
    .catch(() => undefined);
  return queued;
}

/** A save of `model` begins. Returns the version being written: what
 *  `markSaved` takes once it is on disk. */
function beginSave(model: Model): number {
  tellBuffer('saving', model.uri.toString());
  return model.getAlternativeVersionId();
}

/** The model was written to disk over the file stamped `over`: at
 *  `versionId`, the version written, when edits may have landed since. A
 *  model closed meanwhile has nothing left to settle. */
function markSaved(model: Model, over: DiskStamp, stamp: DiskStamp, versionId: number): void {
  const uri = model.uri.toString();
  const e = entries.get(uri);
  if (e?.saved && e.model === model) {
    e.saved.writtenOver.push(over);
    settle(e, stamp, versionId);
  }
  // Said of a file closed since the save began, too: it was written all the
  // same, and its close (`discarded`) must not be the last word on what
  // rides on its edits.
  tellBuffer('saved', uri);
}

/** The save of `model` that began wrote nothing (refused, failed, the disk
 *  moved on). */
function failSave(model: Model): void {
  tellBuffer('saveFailed', model.uri.toString());
}

/**
 * Save `model`'s file: after any save of it under way, only while it is
 * dirty, the text as the save begins, guarded by the disk stamp of its last
 * load or save (or `expected`, what the stale prompt's Overwrite learned).
 * `write` puts the text on disk and answers its new stamp, or null when it
 * wrote nothing. Edits typed during the write stay dirty. Answers the text
 * written, or null.
 */
export async function saveWorking(
  model: Model,
  write: (content: string, stamp: DiskStamp) => Promise<DiskStamp | null>,
  expected?: DiskStamp,
): Promise<string | null> {
  const uri = model.uri.toString();
  return queueSave(model, async () => {
    if (!isDirty(uri)) return null;
    const stamp = expected ?? diskStamp(model);
    if (!stamp) return null;
    writing.add(uri);
    const versionId = beginSave(model);
    const content = model.getValue();
    let next: DiskStamp | null = null;
    try {
      next = await write(content, stamp);
    } finally {
      writing.delete(uri);
      if (!next) failSave(model);
    }
    if (!next) return null;
    // Also for a model closed since: what rode on its edits was saved.
    markSaved(model, stamp, next, versionId);
    return content;
  });
}

/** The disk stamp a save of `model` checks against. */
export function diskStamp(model: Model): DiskStamp | null {
  return entries.get(model.uri.toString())?.saved?.stamp ?? null;
}
