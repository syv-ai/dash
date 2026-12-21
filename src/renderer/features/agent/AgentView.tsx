import { useDeferredValue, useMemo, useRef, type RefObject } from 'react';
import { Brain, Copy, FolderOpen, MoreHorizontal } from 'lucide-react';
import type { Task } from '@shared/types';
import type { TaskScratchpad } from '@shared/agent';
import { selectProjectById, useProjects } from '@renderer/state/projects';
import { FileSearchResults, FileTree } from '@renderer/features/files/views';
import {
  buildTree,
  contentSearchFailure,
  describeSearchCount,
  useFileContentSearch,
  type OpenOptions,
  type TreeSection,
} from '@renderer/features/files';
import { useListSearch, type ListSearchField } from '@renderer/state/keyboard';
import { copyText, ipc, revealLabel } from '@renderer/platform';
import {
  memoryScope,
  memorySearchable,
  revealMemoryFolder,
  useProjectMemory,
} from '@renderer/features/memory';
import { MemoryPane } from '@renderer/features/memory/views';
import { instructionFiles, scratchpadScope, type AgentPane } from './agentTab';
import { useScratchpadSearch, useTaskScratchpad } from './store';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  Tooltip,
} from '@renderer/ui/primitives';
import {
  CopyButton,
  SearchField,
  SearchToggle,
  ViewPanel,
  ViewTabs,
  type ViewTabsOption,
  TopRow,
} from '@renderer/ui/blocks';
import { useScrollKeptHidden, useTruncated } from '@renderer/ui/hooks';
import { IconButton } from '@renderer/ui/components';
import { cn, isGlobQuery, searchFiles, tildePath, type TextRange } from '@renderer/lib';
import { typeIntoTask } from '@renderer/features/terminal/browser';
import { basename, pathIn } from '@shared/paths';

/**
 * The task sidebar's Agent tab: what Claude Code keeps beside the code,
 * one pane at a time under a switch in Files' top row: the session's
 * scratchpad as a tree, or the project's memories by type with MEMORY.md and
 * the repo's CLAUDE.md files. Both follow the disk live. Every file opens in
 * the task's own editor, expanding the sidebar: a scratchpad or memory
 * file by its absolute path, a CLAUDE.md by its worktree one.
 */
export function AgentView({
  task,
  pane,
  onPane,
  repoPaths,
  activePath,
  onOpenFile,
  onOpenFileAt,
  search,
  onSearch,
}: {
  task: Task;
  pane: AgentPane;
  onPane: (pane: AgentPane) => void;
  /** The worktree's files, for its CLAUDE.md files. */
  repoPaths: readonly string[];
  /** The file the task's editor shows, to mark its row. */
  activePath: string | null;
  /** Open a file in the task's editor (expanding the sidebar): worktree-relative or absolute. */
  onOpenFile: (path: string) => void;
  /** Open a file at a line a search matched, the match selected. */
  onOpenFileAt: (path: string, range: TextRange, opts?: OpenOptions) => void;
  /** Each pane's search box text. */
  search: Readonly<Record<AgentPane, string>>;
  onSearch: (pane: AgentPane, text: string) => void;
}) {
  const { scratchpad, error: scratchpadError } = useTaskScratchpad(task.id);
  const project = useProjects((s) => selectProjectById(s, task.projectId) ?? null);
  const scope = project && memoryScope(project);
  // Read on either pane: the Memory tab counts the memories.
  const { memory, error } = useProjectMemory(project?.path ?? null);
  const instructions = useMemo(() => instructionFiles(repoPaths), [repoPaths]);
  // The worktree's CLAUDE.md files are searched as Files searches its files.
  const instructionText = useFileContentSearch(task.path, search.memory, {
    enabled: pane === 'memory' && instructions.length > 0 && search.memory.trim() !== '',
    paths: instructions,
  });
  // One search box per pane, its toggle in the shared top row: the fold and keys are the view's.
  const listRef = useRef<HTMLDivElement>(null);
  const keys = useListSearch({
    query: search[pane],
    onQuery: (text) => onSearch(pane, text),
    listRef,
  });
  const paneSearch = { field: keys.field, listRef };
  const searchable =
    pane === 'scratchpad'
      ? !!scratchpad?.exists && scratchpad.listing.files.length > 0
      : !error && !!project && !!memory && memorySearchable(memory, instructions);

  const end =
    pane === 'scratchpad'
      ? scratchpad?.exists && (
          <CopyButton
            text={scratchpad.dir}
            title="Copy scratchpad path"
            description={scratchpad.dir}
          />
        )
      : project &&
        memory && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton size="sm" title="More">
                <MoreHorizontal size={14} strokeWidth={1.8} />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                disabled={!memory.exists}
                onSelect={() => void revealMemoryFolder(project.path)}
              >
                <FolderOpen size={14} strokeWidth={1.8} />
                {revealLabel()}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => copyText(memory.dir, 'path')}>
                <Copy size={14} strokeWidth={1.8} />
                Copy folder path
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        );

  return (
    <div ref={keys.offerRef} className="flex h-full min-h-0 flex-col overflow-hidden">
      <TopRow
        start={
          <ViewTabs<AgentPane>
            variant="pill"
            aria-label="Scratchpad or memory"
            value={pane}
            onChange={onPane}
            options={agentPaneTabs(memory?.entries.length)}
          />
        }
        end={end || undefined}
        tools={
          searchable && (
            <SearchToggle
              title={pane === 'scratchpad' ? 'Search scratchpad' : 'Search memories'}
              {...keys.toggle}
            />
          )
        }
      />
      <ViewPanel
        value={pane}
        order={AGENT_PANES}
        onChange={onPane}
        className="flex min-h-0 flex-1 flex-col"
      >
        {pane === 'scratchpad' ? (
          <>
            {scratchpad && <PaneScope {...scratchpadScope(task, scratchpad, homeDir())} />}
            <ScratchpadPane
              taskId={task.id}
              scratchpad={scratchpad}
              error={scratchpadError}
              activePath={activePath}
              onOpenFile={onOpenFile}
              onOpenFileAt={onOpenFileAt}
              query={search.scratchpad}
              onQuery={(text) => onSearch('scratchpad', text)}
              search={paneSearch}
            />
          </>
        ) : (
          <>
            {scope && <PaneScope text={scope.title} tooltip={scope.tooltip} />}
            {error ? (
              <EmptyState illustration={Brain} title="Could not read memory" description={error} />
            ) : (
              memory &&
              project &&
              scope && (
                <MemoryPane
                  projectId={project.id}
                  projectPath={project.path}
                  memory={memory}
                  emptyHint={scope.emptyHint}
                  instructions={instructions}
                  activePath={activePath}
                  onOpenFile={onOpenFile}
                  onOpenFileAt={onOpenFileAt}
                  query={search.memory}
                  onQuery={(text) => onSearch('memory', text)}
                  search={paneSearch}
                  instructionHits={instructionText.data}
                  searchingInstructions={instructionText.busy}
                  instructionsFailed={contentSearchFailure(instructionText)}
                  onMention={(mention) => void typeIntoTask(task.id, mention)}
                />
              )
            )}
          </>
        )}
      </ViewPanel>
    </div>
  );
}

/** Read when rendered, not at import: the gallery installs its bridge stub after imports. */
const homeDir = () => ipc().getHomeDir();

/** The panes, in order: the tabs' and the panel's slide. */
const AGENT_PANES: readonly AgentPane[] = ['scratchpad', 'memory'];

/** The panes' tabs; Memory counts memories, not MEMORY.md nor CLAUDE.md files. */
function agentPaneTabs(memoryCount: number | undefined): ViewTabsOption<AgentPane>[] {
  return AGENT_PANES.map((value) =>
    value === 'scratchpad'
      ? { value, label: 'Scratchpad' }
      : { value, label: 'Memory', count: memoryCount || undefined, countLabel: 'Memories' },
  );
}

/** A pane's first line: whose it is, and the tooltip saying more. Cut off, the
 *  tooltip leads with it in full and the line takes focus, so the text can be
 *  read from the keyboard too. */
function PaneScope({ text, tooltip }: { text: string; tooltip: string }) {
  const [ref, cut] = useTruncated<HTMLParagraphElement>(text);
  return (
    <Tooltip content={cut ? { title: text, body: tooltip } : tooltip}>
      <p
        ref={ref}
        tabIndex={cut ? 0 : undefined}
        className="type-caption shrink-0 truncate px-5.5 pt-2"
      >
        {text}
      </p>
    </Tooltip>
  );
}

function ScratchpadPane({
  taskId,
  scratchpad,
  error,
  activePath,
  onOpenFile,
  onOpenFileAt,
  query,
  onQuery,
  search,
}: {
  taskId: string;
  scratchpad: TaskScratchpad | null | undefined;
  error: string | null;
  activePath: string | null;
  onOpenFile: (path: string) => void;
  onOpenFileAt: (path: string, range: TextRange, opts?: OpenOptions) => void;
  query: string;
  onQuery: (text: string) => void;
  /** The search box's fold and keys, the Agent view's: its toggle is in the view's top row. */
  search: { field: ListSearchField; listRef: RefObject<HTMLDivElement | null> };
}) {
  const { listRef } = search;
  const listed = scratchpad?.exists ? scratchpad.listing.files : NO_FILES;
  const searching = listed.length > 0 && query.trim() !== '';
  const keptScroll = useScrollKeptHidden(searching);
  const typed = useDeferredValue(query);
  const names = useMemo(() => searchFiles(listed, typed), [listed, typed]);
  // A glob names paths: it has no text to look for in them.
  const textQuery = !isGlobQuery(query);
  const text = useScratchpadSearch(taskId, query, searching && textQuery);
  const textData = textQuery ? text.data : undefined;
  const content = useMemo(() => (textData ? { search: textData } : null), [textData]);
  const sections = useMemo<TreeSection[]>(
    () =>
      scratchpad
        ? [
            {
              id: 'scratchpad',
              tree: buildTree([], {
                paths: scratchpad.listing.files,
                dirs: scratchpad.listing.dirs,
              }),
            },
          ]
        : [],
    [scratchpad],
  );
  if (scratchpad === undefined) {
    return error ? (
      <EmptyState
        illustration={FolderOpen}
        title="Could not read the scratchpad"
        description={error}
      />
    ) : null;
  }
  if (!scratchpad?.exists) {
    return (
      <EmptyState
        illustration={FolderOpen}
        title="No scratchpad yet"
        description="Claude Code gives each session a folder for its working files. It shows here once the session has one."
      />
    );
  }
  const { files, dirs } = scratchpad.listing;
  if (files.length === 0 && dirs.length === 0) {
    return (
      <EmptyState
        illustration={FolderOpen}
        title="The scratchpad is empty"
        description={`Files Claude saves to ${tildePath(scratchpad.dir, homeDir())} show here.`}
      />
    );
  }
  const { dir } = scratchpad;
  const selected = activePath ? pathIn(dir, activePath) : null;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {files.length > 0 && (
        <SearchField
          {...search.field}
          value={query}
          onChange={onQuery}
          placeholder="Search scratchpad"
          count={searching ? describeSearchCount(names, textData) : undefined}
          busy={textQuery && text.busy}
        />
      )}
      <div ref={listRef} className="flex min-h-0 flex-1 flex-col">
        {searching && (
          <FileSearchResults
            names={names}
            entryOf={plainEntry}
            content={content}
            failed={textQuery ? contentSearchFailure(text) : null}
            cwd={dir}
            selectedPath={selected}
            onOpen={(row) => onOpenFile(`${dir}/${row.file.path}`)}
            onOpenMatch={(path, range, opts) => onOpenFileAt(`${dir}/${path}`, range, opts)}
            canOpenToSide={false}
          />
        )}
        <div ref={keptScroll} className={cn('flex min-h-0 flex-1 flex-col', searching && 'hidden')}>
          <FileTree
            sections={sections}
            cwd={dir}
            selected={selected ? { path: selected } : null}
            onOpenFile={(row) => onOpenFile(`${dir}/${row.file.path}`)}
            canOpenToSide={false}
            gapAbove
          />
        </div>
      </div>
    </div>
  );
}

const NO_FILES: readonly string[] = [];

/** A scratchpad file as a search lists it: no changes, nothing ignored. */
const plainEntry = (path: string) => ({
  file: { name: basename(path), path, change: null, ignored: false },
  folder: false,
});
