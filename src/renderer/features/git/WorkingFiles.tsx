import {
  cn,
  errorText,
  includeMatcher,
  isGlobQuery,
  listFiles,
  searchFiles,
  type TextRange,
} from '@renderer/lib';
import { useDeferredValue, useMemo, useRef, useState, type ReactNode } from 'react';
import { EyeOff, FileDiff, Minus, Plus, Undo2 } from 'lucide-react';
import {
  EmptyState,
  Popover,
  PopoverArrow,
  PopoverContent,
  PopoverTrigger,
} from '@renderer/ui/primitives';
import { IconButton } from '@renderer/ui/components';
import { SearchField, SearchToggle, TopRow } from '@renderer/ui/blocks';
import { useScrollKeptHidden } from '@renderer/ui/hooks';
import {
  AllFilesSwitch,
  FileSearchResults,
  FileTree,
  RepoTree,
  TreeHeader,
  TreeTallyFitted,
  TreeTallyLeast,
  type FileHitRow,
} from '@renderer/features/files/views';
import {
  buildTree,
  contentSearchFailure,
  describeSearchCount,
  useFileContentSearch,
  type FileBadges,
  type FolderTally,
  type ItemRow,
} from '@renderer/features/files';
import { useEditorTabs, type EditorView } from '@renderer/features/editor';
import type { OpenOptions } from '@renderer/features/files';
import type { FilesScope } from './filesScope';
import { CommitRunView } from './CommitRunView';
import { DiscardFolderConfirm } from './DiscardFolderConfirm';
import { SyncText, SyncTextLeast, type SyncLinks } from './SyncStatus';
import { isOutOfSync } from './outOfSync';
import {
  changeSections,
  changeSelection,
  fileActions,
  folderActions,
  oneChangePerPath,
  stageAction,
  withStaged,
  type StageAction,
} from './changeSections';
import { runStage, stageAct } from './stageAct';
import { CURSOR_SKIP, LIST_ACT, useChordKeys, useListSearch } from '@renderer/state/keyboard';
import { filesSearchSource } from './filesSearch';
import type { CommitRun } from './commitRun';
import type { CommitRunState } from './commitRunReducer';
import { caught } from '@shared/caught';
import type { FileChange } from '@shared/git';
import type { RepoListing } from '@shared/editor';
import { useGitStatus } from './gitStore';
import { addToGitignore, discardFiles } from './actions';
import { toast } from '@renderer/platform';

/** The repo at the editor's view, for all files. */
export interface RepoView {
  /** `cwd` is a task's worktree. */
  git: boolean;
  paths: readonly string[];
  dirs: readonly string[];
  /** Its gitignored files and folders (the working tree's). */
  ignored: RepoListing;
  /** The view's changes (the working tree's, or a commit's). */
  changedFiles: readonly FileChange[];
  loading: boolean;
  badges: ReadonlyMap<string, FileBadges>;
  /** Open one of a file's notes in the editor (a badge opens the first). */
  openComment?: (path: string, commentId: string) => void;
}

interface WorkingFilesProps {
  /** The task's checkout: the status shown is its own, and every row acts in it. */
  cwd: string;
  scope: FilesScope;
  onScope: (scope: FilesScope) => void;
  /** Keycaps of the chord that flips `scope`, for the switch's tooltip. */
  scopeShortcut?: readonly string[];
  /** The commit in flight (or just finished): shown in place of the changes. */
  run: CommitRun;
  /** Open a change's diff: staged against HEAD, or the working tree's. */
  onOpenChange: (path: string, staged: boolean, opts?: OpenOptions) => void;
  onOpenFile: (path: string, opts?: OpenOptions) => void;
  /** The editor's file and view: its row reads as current. */
  activePath: string | null;
  view: EditorView;
  canOpenToSide: boolean;
  repo: RepoView;
  /** Where the sync text's ahead / behind counts lead. */
  syncLinks: SyncLinks;
  /** Open a file at a line its text matched, the match selected. */
  onOpenMatch: (path: string, range: TextRange, opts?: OpenOptions) => void;
  /** What the search box holds: while it holds text, the hits stand in for the tree. */
  query: string;
  onQuery: (text: string) => void;
  /** "Files to include": globs the search keeps to, names and contents alike. */
  include: string;
  onInclude: (text: string) => void;
}

const NO_FILES: readonly FileChange[] = [];
const NO_LISTING: RepoListing = { files: [], dirs: [] };

/**
 * Normal mode's Files: a top row with where the branch stands against its
 * upstream (while they differ; else the changes' tally, as review Files' row
 * has) and the "All files" switch, then one tree: the changes as staged
 * and unstaged sections (or the commit run, or "No changes"), or every file.
 * A plain folder (no git) has its files alone.
 */
export function WorkingFiles({
  cwd,
  scope,
  onScope,
  scopeShortcut,
  run,
  onOpenChange,
  onOpenFile,
  activePath,
  view,
  canOpenToSide,
  repo,
  syncLinks,
  onOpenMatch,
  query,
  onQuery,
  include,
  onInclude,
}: WorkingFilesProps) {
  const read = useGitStatus(repo.git ? cwd : null);
  const gitStatus = read.data ?? null;
  const fresh = !read.stale;
  const changedOnly = repo.git && scope === 'changed';
  const working = repo.git && view.kind === 'working';
  const files = gitStatus?.files ?? NO_FILES;
  const merged = useMemo(() => oneChangePerPath(files), [files]);
  // The tree's changes: the working tree's (merged per path), or, all files
  // at another view, that view's.
  const shown = changedOnly || working ? merged : repo.changedFiles;
  const tally = useMemo(() => buildTree(shown).tally, [shown]);
  const allBadges = useMemo(
    () => (working ? withStaged(repo.badges, files) : repo.badges),
    [working, repo.badges, files],
  );

  // The search looks through what the tree lists, so it follows the switch.
  const listRef = useRef<HTMLDivElement>(null);
  const search = useListSearch({
    query,
    onQuery,
    listRef,
    filled: query !== '' || include !== '',
    onClear: () => {
      onQuery('');
      onInclude('');
    },
  });
  const source = useMemo(
    () =>
      filesSearchSource({
        changes: shown,
        all: changedOnly
          ? undefined
          : {
              paths: repo.paths,
              dirs: repo.dirs,
              ignored: repo.git && view.kind === 'working' ? repo.ignored : NO_LISTING,
            },
      }),
    [shown, changedOnly, repo.paths, repo.dirs, repo.git, repo.ignored, view.kind],
  );
  const typed = useDeferredValue(query);
  const typedInclude = useDeferredValue(include);
  const included = useMemo(() => {
    const keep = includeMatcher(typedInclude);
    return keep ? source.paths.filter(keep) : null;
  }, [source, typedInclude]);
  const names = useMemo(() => {
    const paths = included ?? source.paths;
    // "Files to include" alone lists what it keeps.
    return typed.trim() === '' ? listFiles(paths) : searchFiles(paths, typed);
  }, [source, included, typed]);
  // Content is the working tree's: a commit's view searches names alone.
  const contentShown = !repo.git || changedOnly || view.kind === 'working';
  const changedPaths = useMemo(() => merged.map((c) => c.path), [merged]);
  const changedSet = useMemo(() => new Set(changedPaths), [changedPaths]);
  const expandFolder = useEditorTabs((s) => s.requestExpandFolder);
  const openHit = (row: FileHitRow, opts?: OpenOptions) => {
    const { path, change } = row.file;
    if (row.folder) {
      // A folder the listing names as one entry opens in the tree.
      onQuery('');
      expandFolder(path);
    } else if (changedOnly) onOpenChange(path, change?.staged ?? false, opts);
    else onOpenFile(path, opts);
  };
  const acts = working || changedOnly;

  const listing = !(repo.loading && repo.paths.length === 0);
  const showingRun = changedOnly && isShowingRun(run.state);
  const searchShown = !repo.git
    ? listing
    : !!gitStatus && !showingRun && (changedOnly ? files.length > 0 : listing);
  const searching = searchShown && (query.trim() !== '' || included !== null);
  const keptScroll = useScrollKeptHidden(searching);
  // A glob names paths: it has no text to look for in them.
  const textQuery = query.trim() !== '' && !isGlobQuery(query);
  const contentPaths = useMemo(
    () =>
      included && changedOnly
        ? included.filter((path) => changedSet.has(path))
        : (included ?? (changedOnly ? changedPaths : undefined)),
    [included, changedOnly, changedPaths, changedSet],
  );
  const text = useFileContentSearch(cwd, query, {
    enabled: searching && contentShown && textQuery,
    paths: contentPaths,
  });
  const content = useMemo(
    () =>
      !textQuery
        ? null
        : !contentShown
          ? { note: 'Content search covers the working tree' }
          : text.data
            ? { search: text.data }
            : null,
    [textQuery, contentShown, text.data],
  );

  const searchToggle = searchShown && <SearchToggle title="Search files" {...search.toggle} />;

  /** The search box over the tree, and while it holds text its hits in the tree's place;
   *  the tree stays mounted under them, its folders and scroll kept. */
  const searchable = (tree: ReactNode) => (
    <>
      {searchShown && (
        <SearchField
          {...search.field}
          value={query}
          onChange={onQuery}
          placeholder="Search files"
          count={
            searching ? describeSearchCount(names, textQuery ? text.data : undefined) : undefined
          }
          busy={textQuery && text.busy}
          filter={{
            value: include,
            onChange: onInclude,
            label: 'Files to include',
            placeholder: 'Files to include: src, *.ts',
            inputProps: CURSOR_SKIP,
          }}
        />
      )}
      <div ref={listRef} className="flex min-h-0 flex-1 flex-col">
        {searching && (
          <FileSearchResults
            names={names}
            entryOf={source.entryOf}
            content={content}
            failed={contentSearchFailure(text)}
            cwd={cwd}
            selectedPath={activePath}
            onOpen={openHit}
            onOpenMatch={onOpenMatch}
            canOpenToSide={canOpenToSide}
            badges={changedOnly ? (working ? repo.badges : undefined) : allBadges}
            onOpenComment={repo.openComment}
            actions={acts ? (row) => changeActions(row, files, cwd, fresh) : undefined}
            rowAct={acts ? stageAct(cwd, files) : undefined}
          />
        )}
        <div ref={keptScroll} className={cn('flex min-h-0 flex-1 flex-col', searching && 'hidden')}>
          {tree}
        </div>
      </div>
    </>
  );

  // A plain folder (no git): its files alone, with no changes to scope them to.
  if (!repo.git) {
    return (
      <div ref={search.offerRef} className="flex h-full min-h-0 flex-col overflow-hidden">
        <TopRow tools={searchToggle} />
        {searchable(
          <AllFiles
            files={NO_FILES}
            merged={NO_FILES}
            badges={repo.badges}
            tally={false}
            working={false}
            cwd={cwd}
            fresh={fresh}
            onOpenFile={onOpenFile}
            activePath={activePath}
            view={view}
            canOpenToSide={canOpenToSide}
            repo={repo}
          />,
        )}
      </div>
    );
  }
  if (!gitStatus) {
    if (read.status === 'error') {
      return (
        <EmptyState
          title="Couldn't read the changes"
          description={read.error instanceof Error ? read.error.message : undefined}
        />
      );
    }
    return <EmptyState title={read.status === 'loading' ? 'Loading…' : 'No task selected'} />;
  }
  const outOfSync = isOutOfSync(gitStatus);
  // No sync text to show: the tally takes its place in the top row.
  const tallyInRow = !outOfSync && !showingRun && tally.changed > 0;
  return (
    <div ref={search.offerRef} className="flex h-full min-h-0 flex-col overflow-hidden">
      <TopRow
        start={
          outOfSync ? (
            <SyncText status={gitStatus} links={syncLinks} />
          ) : (
            tallyInRow && <TreeTallyFitted tally={tally} />
          )
        }
        startLeast={
          outOfSync ? (
            <SyncTextLeast status={gitStatus} />
          ) : (
            tallyInRow && <TreeTallyLeast tally={tally} />
          )
        }
        end={
          !showingRun && (
            <AllFilesSwitch
              checked={!changedOnly}
              shortcut={scopeShortcut}
              onChange={(all) => onScope(all ? 'all' : 'changed')}
            />
          )
        }
        tools={searchToggle}
      />
      {searchable(
        changedOnly ? (
          <ChangedFiles
            files={gitStatus.files}
            tally={tallyInRow ? null : tally}
            cwd={cwd}
            fresh={fresh}
            run={run}
            onOpenChange={onOpenChange}
            activePath={activePath}
            view={view}
            canOpenToSide={canOpenToSide}
            // The badges count the editor's view; the changes are the working tree's.
            badges={working ? repo.badges : undefined}
            onOpenComment={repo.openComment}
          />
        ) : (
          <AllFiles
            files={gitStatus.files}
            merged={merged}
            badges={allBadges}
            tally={!tallyInRow}
            working={working}
            cwd={cwd}
            fresh={fresh}
            onOpenFile={onOpenFile}
            activePath={activePath}
            view={view}
            canOpenToSide={canOpenToSide}
            repo={repo}
          />
        ),
      )}
    </div>
  );
}

/** The commit run shows in place of the changes (a success is the footer's). */
const isShowingRun = (
  state: CommitRunState,
): state is Exclude<CommitRunState, { status: 'idle' } | { status: 'success' }> =>
  state.status !== 'idle' && state.status !== 'success';

/** The changes alone: Staged, then Unstaged. */
function ChangedFiles({
  files,
  tally,
  cwd,
  fresh,
  run,
  onOpenChange,
  activePath,
  view,
  canOpenToSide,
  badges,
  onOpenComment,
}: {
  files: readonly FileChange[];
  /** Its tally, drawn above the tree; null: the top row shows it. */
  tally: FolderTally | null;
  cwd: string;
  /** `files` are the checkout's as it stands (not a status kept from before, being read again). */
  fresh: boolean;
  run: CommitRun;
  onOpenChange: WorkingFilesProps['onOpenChange'];
  activePath: string | null;
  view: EditorView;
  canOpenToSide: boolean;
  badges?: ReadonlyMap<string, FileBadges>;
  onOpenComment?: (path: string, commentId: string) => void;
}) {
  const expand = useEditorTabs((s) => s.expandFolder);
  const sections = useMemo(() => changeSections(files), [files]);
  const selected = useMemo(
    () => changeSelection(activePath, view, files),
    [activePath, view, files],
  );

  const runState = run.state;
  if (isShowingRun(runState)) {
    const unstaged = new Set(files.filter((f) => !f.staged).map((f) => f.path));
    const autoFixPaths = run.autoFixPaths(unstaged);
    return (
      <div className="flex min-h-0 flex-1 flex-col animate-fade-in">
        <CommitRunView
          state={runState}
          autoFixCount={autoFixPaths.length}
          onCancel={run.cancel}
          onBackToFiles={run.dismiss}
          onStageFixesAndRetry={() => {
            run.stageFixesAndRetry(autoFixPaths).catch((err: unknown) => {
              caught('workingFiles.retryCommit', err);
              toast.error(errorText(err, 'Retry failed'));
            });
          }}
        />
      </div>
    );
  }

  if (files.length === 0) {
    return <EmptyState illustration={FileDiff} title="No changes" />;
  }

  return (
    <>
      {tally && <TreeHeader tally={tally} />}
      <FileTree
        sections={sections}
        cwd={cwd}
        expand={expand}
        selected={selected}
        onOpenFile={(row, opts) => onOpenChange(row.file.path, row.section === 'staged', opts)}
        canOpenToSide={canOpenToSide}
        badges={badges}
        onOpenComment={onOpenComment}
        actions={(row) => changeActions(row, files, cwd, fresh)}
        rowAct={stageAct(cwd, files)}
        gapAbove={!tally}
      />
    </>
  );
}

/** Every file at the editor's view, its changes marked (and, in the working
 *  tree's view, staged and discarded from here too). */
function AllFiles({
  files,
  merged,
  badges,
  tally,
  working,
  cwd,
  fresh,
  onOpenFile,
  activePath,
  view,
  canOpenToSide,
  repo,
}: {
  files: readonly FileChange[];
  /** `files`, one change per path. */
  merged: readonly FileChange[];
  /** Its rows' badges, staged marks included in the working tree's view. */
  badges: ReadonlyMap<string, FileBadges>;
  /** Draws the tree's tally (false: the top row shows it). */
  tally: boolean;
  working: boolean;
  cwd: string;
  fresh: boolean;
  onOpenFile: WorkingFilesProps['onOpenFile'];
  activePath: string | null;
  view: EditorView;
  canOpenToSide: boolean;
  repo: RepoView;
}) {
  const expand = useEditorTabs((s) => s.expandFolder);
  return (
    <div className="min-h-0 flex-1">
      <RepoTree
        cwd={cwd}
        git={repo.git}
        working={view.kind === 'working'}
        expand={expand}
        allPaths={repo.paths}
        repoDirs={repo.dirs}
        repoIgnored={repo.ignored}
        changedFiles={working ? merged : repo.changedFiles}
        changedOnly={false}
        filesLoading={repo.loading}
        selectedPath={activePath ?? ''}
        onOpenFile={onOpenFile}
        canOpenToSide={canOpenToSide}
        badgeCounts={badges}
        onOpenComment={repo.openComment}
        actions={working ? (row) => changeActions(row, files, cwd, fresh) : undefined}
        rowAct={working ? stageAct(cwd, files) : undefined}
        tally={tally}
      />
    </div>
  );
}

function StageButton({
  action,
  folder,
  cwd,
}: {
  action: StageAction;
  folder: boolean;
  cwd: string;
}) {
  const Icon = action.stage ? Plus : Minus;
  const shortcut = useChordKeys(LIST_ACT);
  return (
    <IconButton
      title={`${action.stage ? 'Stage' : 'Unstage'}${folder ? ' folder' : ''}`}
      shortcut={shortcut}
      size="sm"
      onClick={(e) => {
        e.stopPropagation();
        runStage(cwd, action);
      }}
    >
      <Icon size={14} strokeWidth={1.8} />
    </IconButton>
  );
}

/** A change's hover actions, each in `cwd`; a file's discard waits while
 *  `files` aren't `fresh`. Called as a function, not rendered: an element that
 *  renders nothing would still count as actions and hide the tree's default. */
function changeActions(
  row: ItemRow,
  files: readonly FileChange[],
  cwd: string,
  fresh: boolean,
): ReactNode {
  const stage = stageAction(row, files);
  const stageButton = stage && (
    <StageButton action={stage} folder={row.kind === 'folder'} cwd={cwd} />
  );
  if (row.kind === 'file') {
    const change = row.file.change;
    if (!change) return null;
    const { canDiscard, discardReady, canIgnore } = fileActions(change, fresh);
    if (!stage && !canDiscard && !canIgnore) return null;
    return (
      <>
        {stageButton}
        {canIgnore && <IgnoreAction cwd={cwd} path={change.path} folder={false} />}
        {canDiscard && (
          <IconButton
            title={
              discardReady ? 'Discard changes' : 'Discard changes (once the status is read again)'
            }
            size="sm"
            variant="destructive"
            disabled={!discardReady}
            onClick={(e) => {
              e.stopPropagation();
              void discardFiles(cwd, [change.path]);
            }}
          >
            <Undo2 size={14} strokeWidth={1.8} />
          </IconButton>
        )}
      </>
    );
  }
  const { discardable, canIgnore } = folderActions(row.folder);
  if (!stage && discardable.length === 0 && !canIgnore) return null;
  return (
    <>
      {stageButton}
      {canIgnore && <IgnoreAction cwd={cwd} path={`${row.folder.path}/`} folder />}
      {discardable.length > 0 && (
        <DiscardFolderAction
          cwd={cwd}
          name={row.name}
          folderPath={row.folder.path}
          paths={discardable}
        />
      )}
    </>
  );
}

function IgnoreAction({ cwd, path, folder }: { cwd: string; path: string; folder: boolean }) {
  return (
    <IconButton
      title={folder ? 'Add folder to .gitignore' : 'Add to .gitignore'}
      size="sm"
      onClick={(e) => {
        e.stopPropagation();
        void addToGitignore(cwd, path);
      }}
    >
      <EyeOff size={14} strokeWidth={1.8} />
    </IconButton>
  );
}

/** Discard a folder's unstaged changes, after a confirm listing them. */
function DiscardFolderAction({
  cwd,
  name,
  folderPath,
  paths,
}: {
  cwd: string;
  name: string;
  folderPath: string;
  paths: string[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <IconButton
          title="Discard folder changes"
          size="sm"
          variant="destructive"
          onClick={(e) => e.stopPropagation()}
        >
          <Undo2 size={14} strokeWidth={1.8} />
        </IconButton>
      </PopoverTrigger>
      <PopoverContent side="left" align="end" sideOffset={8} onClick={(e) => e.stopPropagation()}>
        <DiscardFolderConfirm
          folderName={name}
          folderBasePath={folderPath}
          paths={paths}
          onClose={() => setOpen(false)}
          onConfirm={async () => {
            await discardFiles(cwd, paths);
            setOpen(false);
          }}
        />
        <PopoverArrow />
      </PopoverContent>
    </Popover>
  );
}
