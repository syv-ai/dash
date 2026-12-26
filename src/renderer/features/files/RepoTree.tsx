import * as React from 'react';
import { useMemo } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { IconButton } from '@renderer/ui/components';
import { LIST_ACT, useChordKeys } from '@renderer/state/keyboard';
import { LineStats, TopRow } from '@renderer/ui/blocks';
import type { OpenOptions } from './openOptions';
import type { FileChange } from '@shared/git';
import type { RepoListing } from '@shared/editor';
import { FileTree } from './FileTree';
import { useTreeVersion } from './store';
import { viewedAct, type RowAct, type ViewedColumn } from './rowAct';
import {
  buildTree,
  withViewed,
  type FileBadges,
  type FolderTally,
  type ItemRow,
  type TreeSection,
} from './model';

interface RepoTreeProps {
  /** Repo root — needed to lazily list gitignored files under "show all files". */
  cwd: string;
  /** `cwd` is a task's worktree. Otherwise it is plain files: no changes to
   *  filter on, no ignored files. */
  git: boolean;
  /** The files are the working tree's: gitignored ones show, and the tree
   *  follows the disk. A commit's or a PR's files do neither. */
  working: boolean;
  /** Unfold down to a folder (`FileTree`'s `expand`). */
  expand?: { path: string; nonce: number } | null;
  /** All file paths in the current view's source (whole repo, sorted). */
  allPaths: readonly string[];
  /** Directories the listing names as one entry (symlinked ones): shown as
   *  folders, listed when opened. */
  repoDirs?: readonly string[];
  /** The working tree's gitignored files and folders. */
  repoIgnored?: RepoListing;
  changedFiles: readonly FileChange[];
  /** List only the changed files (and their folders), not the whole repo. */
  changedOnly: boolean;
  filesLoading: boolean;
  /** The file showing in the focused editor group. */
  selectedPath: string;
  /** Open a file in the focused group, or `toSide` in the other one. */
  onOpenFile: (path: string, opts?: OpenOptions) => void;
  /** The editor shows one pane: a file's menu offers "Open in new pane". */
  canOpenToSide: boolean;
  badgeCounts: ReadonlyMap<string, FileBadges>;
  /** Open one of a file's notes (`FileTree`'s). */
  onOpenComment?: (path: string, commentId: string) => void;
  /** Review mode's viewed marks (a changed file read through is quiet, with
   *  a check beside its counts): they take the rows' hover action and ⌘↵. */
  viewed?: ViewedColumn;
  /** A row's hover actions (Files' stage and discard); absent: copy its path. */
  actions?: (row: ItemRow) => React.ReactNode;
  /** A row's ⌘↵ (Files' stage); see `FileTree`. */
  rowAct?: RowAct;
  /** A control at the header's end (review Files' "All files"): the header
   *  is then the pane's top row. */
  headerAction?: React.ReactNode;
  /** Draws its tally; false: the host's top row shows it (Files). */
  tally?: boolean;
}

const NO_DIRS: readonly string[] = [];
const NO_LISTING: RepoListing = { files: [], dirs: [] };

/** A view's files as one tree, its changes or the whole repo, under its `TreeHeader`. */
export function RepoTree({
  cwd,
  git,
  working,
  expand,
  allPaths,
  repoDirs = NO_DIRS,
  repoIgnored = NO_LISTING,
  changedFiles,
  changedOnly: changedOnlyProp,
  filesLoading,
  selectedPath,
  onOpenFile,
  canOpenToSide,
  badgeCounts,
  onOpenComment,
  viewed,
  actions,
  rowAct,
  headerAction,
  tally = true,
}: RepoTreeProps) {
  // Plain files have no changes to filter on, and nothing git ignores.
  const changedOnly = git && changedOnlyProp;

  // "All files" includes gitignored ones, so a local-only config can be
  // reached; a commit's tree can't hold them. Git collapses fully ignored
  // folders to one entry, which keeps `node_modules/` from flooding the tree.
  const showIgnored = git && !changedOnly && working;
  const ignored = showIgnored ? repoIgnored : NO_LISTING;
  // The disk changed under the tree: its open lazy folders read again.
  const treeVersion = useTreeVersion(cwd, !changedOnly && working);

  const tree = useMemo(
    () =>
      buildTree(
        changedFiles,
        changedOnly ? undefined : { paths: allPaths, dirs: repoDirs, ignored },
      ),
    [changedOnly, allPaths, changedFiles, ignored, repoDirs],
  );
  const sections = useMemo<TreeSection[]>(() => [{ id: 'files', tree }], [tree]);
  const selected = useMemo(() => (selectedPath ? { path: selectedPath } : null), [selectedPath]);
  const changed = tree.tally.changed;
  const badges = useMemo(
    () => (viewed ? withViewed(badgeCounts, changedFiles, viewed.paths) : badgeCounts),
    [viewed, badgeCounts, changedFiles],
  );
  // Review: a changed file's hover action and ⌘↵ mark it viewed or not.
  const viewedOf = (row: ItemRow) =>
    viewed && row.kind === 'file' && row.file.change ? row.file.path : null;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {tally && <TreeHeader tally={tree.tally} viewed={viewed?.paths.size} action={headerAction} />}
      {filesLoading && allPaths.length === 0 ? (
        <TreePlaceholder>Loading…</TreePlaceholder>
      ) : changedOnly && changed === 0 ? (
        <TreePlaceholder>No changed files</TreePlaceholder>
      ) : (
        <FileTree
          sections={sections}
          cwd={cwd}
          listingVersion={treeVersion}
          expand={expand}
          selected={selected}
          onOpenFile={(row, opts) => onOpenFile(row.file.path, opts)}
          canOpenToSide={canOpenToSide}
          badges={badges}
          onOpenComment={onOpenComment}
          quiet={viewed?.paths}
          actions={
            viewed
              ? (row) => {
                  const path = viewedOf(row);
                  return path === null ? null : <ViewedAction path={path} viewed={viewed} />;
                }
              : actions
          }
          rowAct={viewed ? viewedAct(viewed) : rowAct}
          gapAbove={(changed === 0 || !tally) && !headerAction}
        />
      )}
    </div>
  );
}

/** A tree's tally ("7 changed · 2 viewed +580 −10"); with a control at its
 *  end (review Files' "All files" switch), as the pane's divided top row.
 *  Nothing with neither. */
export function TreeHeader({
  tally,
  viewed,
  action,
}: TreeTallyProps & { action?: React.ReactNode }) {
  const any = tally.changed > 0;
  if (action) {
    return (
      <TopRow
        start={any && <TreeTallyFitted tally={tally} viewed={viewed} />}
        startLeast={any && <TreeTallyLeast tally={tally} viewed={viewed} />}
        end={action}
      />
    );
  }
  if (!any) return null;
  return (
    <div className="type-caption flex h-8 shrink-0 items-center gap-2 px-3">
      <TreeTally tally={tally} viewed={viewed} />
    </div>
  );
}

interface TreeTallyProps {
  tally: FolderTally;
  /** Review mode's viewed count. */
  viewed?: number;
}

/** What a tree's tally says: "7 changed · 2 viewed +580 −10". */
export function TreeTally({ tally, viewed }: TreeTallyProps) {
  return (
    <>
      <TreeTallyLeast tally={tally} viewed={viewed} />
      <LineStats add={tally.add + tally.untrackedAdd} del={tally.del} />
    </>
  );
}

/** `TreeTally` in a row it shares: where its line counts don't fit, they wrap out of sight whole. */
export function TreeTallyFitted({ tally, viewed }: TreeTallyProps) {
  return (
    <span className="flex h-lh min-w-0 flex-wrap gap-x-2 overflow-hidden">
      <TreeTally tally={tally} viewed={viewed} />
    </span>
  );
}

/** `TreeTallyFitted` at its least. */
export function TreeTallyLeast({ tally, viewed }: TreeTallyProps) {
  return (
    <span className="tabular-nums">
      {tally.changed} changed
      {viewed !== undefined && ` · ${viewed} viewed`}
    </span>
  );
}

/** A changed file's hover action: mark it viewed, or not. */
function ViewedAction({ path, viewed }: { path: string; viewed: ViewedColumn }) {
  const on = viewed.paths.has(path);
  const Icon = on ? EyeOff : Eye;
  const shortcut = useChordKeys(LIST_ACT);
  return (
    <IconButton
      title={on ? 'Mark unviewed' : 'Mark viewed'}
      shortcut={shortcut}
      size="sm"
      onClick={(e) => {
        e.stopPropagation();
        viewed.onToggle(path, !on);
      }}
    >
      <Icon size={14} strokeWidth={1.8} />
    </IconButton>
  );
}

function TreePlaceholder({ children }: { children: React.ReactNode }) {
  return <div className="type-caption px-3 py-2">{children}</div>;
}
