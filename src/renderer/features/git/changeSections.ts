/*
 * The working tree's changes as Files shows them, pure: the staged and
 * unstaged sections (its changes alone), one change per path (all files),
 * which row reads as the editor's file, what a row's stage button and hover
 * actions do, and which files a whole tree marks staged.
 */
import type { FileChange } from '@shared/git';
import {
  buildTree,
  subtreeChanges,
  type FileBadges,
  type ItemRow,
  type TreeFolder,
  type TreeSection,
  type TreeSelection,
} from '@renderer/features/files';
import type { EditorView } from '@renderer/features/editor';

export type ChangeSectionId = 'staged' | 'unstaged';

/** Staged changes, then unstaged ones, each headed with its count; a
 *  section with nothing in it is left out. */
export function changeSections(files: readonly FileChange[]): TreeSection[] {
  const staged = files.filter((f) => f.staged);
  const unstaged = files.filter((f) => !f.staged);
  const sections: TreeSection[] = [];
  if (staged.length > 0) {
    sections.push({ id: 'staged', label: `Staged · ${staged.length}`, tree: buildTree(staged) });
  }
  if (unstaged.length > 0) {
    sections.push({
      id: 'unstaged',
      label: `Unstaged · ${unstaged.length}`,
      tree: buildTree(unstaged),
    });
  }
  return sections;
}

/** One change per path, for a tree that lists each file once (all
 *  files): the unstaged one where a file is partly staged, so its letter,
 *  stats and discard are the working tree's. */
export function oneChangePerPath(files: readonly FileChange[]): FileChange[] {
  const byPath = new Map<string, FileChange>();
  for (const f of files) if (!f.staged || !byPath.has(f.path)) byPath.set(f.path, f);
  return [...byPath.values()];
}

/** How many files `files` change: a partly staged one is two changes of one file. */
export const changedFileCount = (files: readonly FileChange[]): number =>
  new Set(files.map((f) => f.path)).size;

/** Where `paths` stand in the index: every change staged (true), none
 *  (false), or some ('mixed'; a partly staged file is). Its stage button
 *  stages unless it is true. */
export function stagedState(
  files: readonly FileChange[],
  paths: readonly string[],
): boolean | 'mixed' {
  const wanted = new Set(paths);
  let staged = 0;
  let unstaged = 0;
  for (const f of files) {
    if (!wanted.has(f.path)) continue;
    if (f.staged) staged++;
    else unstaged++;
  }
  return unstaged === 0 ? staged > 0 : staged === 0 ? false : 'mixed';
}

/** What a changed row's stage button (and Space on it) does. */
export interface StageAction {
  /** Stage `paths`; else unstage them. */
  stage: boolean;
  paths: string[];
}

/** A row's stage action, null on one with nothing to stage (unchanged,
 *  ignored). A row of the Staged or Unstaged section goes the other way;
 *  a row of a whole tree stages unless every change under it is staged. */
export function stageAction(row: ItemRow, files: readonly FileChange[]): StageAction | null {
  const paths =
    row.kind === 'folder'
      ? subtreeChanges(row.folder).map((c) => c.path)
      : row.file.change && row.file.change.status !== 'ignored'
        ? [row.file.path]
        : [];
  if (paths.length === 0) return null;
  const stage =
    row.section === 'staged'
      ? false
      : row.section === 'unstaged'
        ? true
        : stagedState(files, paths) !== true;
  return { stage, paths };
}

/** A whole tree's badges with each file's place in the index: the tree has
 *  no Staged section to say so. */
export function withStaged(
  badges: ReadonlyMap<string, FileBadges>,
  files: readonly FileChange[],
): ReadonlyMap<string, FileBadges> {
  const unstaged = new Set(files.filter((f) => !f.staged).map((f) => f.path));
  const out = new Map(badges);
  for (const { path, staged } of files) {
    if (!staged) continue;
    const base = out.get(path) ?? { comments: 0, threads: 0 };
    out.set(path, { ...base, staged: unstaged.has(path) ? 'mixed' : true });
  }
  return out;
}

/** The section a file opened from Files' changes shows in the editor: the staged
 *  diff is the index view, the unstaged one the working tree's. */
export const sectionOfView = (view: EditorView): ChangeSectionId | null =>
  view.kind !== 'working' ? null : view.ref === 'index' ? 'staged' : 'unstaged';

/** The row that reads as the editor's file: in the section its view shows
 *  (the staged diff, or the working tree's), or else wherever it is listed. */
export function changeSelection(
  path: string | null,
  view: EditorView,
  files: readonly FileChange[],
): TreeSelection | null {
  if (!path) return null;
  const listed = files.filter((f) => f.path === path);
  if (listed.length === 0) return null;
  const want = sectionOfView(view);
  const hit = listed.find((f) => (f.staged ? 'staged' : 'unstaged') === want) ?? listed[0]!;
  return { path, section: hit.staged ? 'staged' : 'unstaged' };
}

/** The view a change opens in: staged against HEAD, or the working tree. */
export const viewOfSection = (section: string): Extract<EditorView, { kind: 'working' }> => ({
  kind: 'working',
  ref: section === 'staged' ? 'index' : 'HEAD',
});

/** What a folder's hover actions may do with the changes beneath it:
 *  discard its unstaged ones (not deletions), or .gitignore it when every
 *  file in it is untracked (ignoring tracked files with it is rarely meant). */
export function folderActions(folder: TreeFolder) {
  const changes = subtreeChanges(folder);
  const discardable = changes.filter((f) => !f.staged && f.status !== 'deleted').map((f) => f.path);
  const canIgnore = changes.length > 0 && changes.every((f) => f.status === 'untracked');
  return { discardable, canIgnore };
}

/** What a file's hover actions may do: discard an unstaged change, or
 *  .gitignore an untracked file. Discard can't be undone and asks nothing, so
 *  it waits (`discardReady`) while its status isn't `fresh`. */
export function fileActions(change: FileChange, fresh = true) {
  const canDiscard = !change.staged && change.status !== 'deleted' && change.status !== 'ignored';
  return {
    canDiscard,
    discardReady: canDiscard && fresh,
    canIgnore: change.status === 'untracked',
  };
}
