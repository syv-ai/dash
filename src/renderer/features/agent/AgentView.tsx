import { useMemo } from 'react';
import { Brain, Copy, FolderOpen, MoreHorizontal } from 'lucide-react';
import type { Task } from '@shared/types';
import type { TaskScratchpad } from '@shared/agent';
import { useProjects } from '@renderer/state/projects';
import { FilesTopRow, FileTree } from '@renderer/features/files/views';
import { buildTree, type TreeSection } from '@renderer/features/files';
import { copyText, ipc, revealLabel } from '@renderer/platform';
import { revealMemoryFolder, useProjectMemory } from '@renderer/features/memory';
import { MemoryPane } from '@renderer/features/memory/views';
import { instructionFiles, scratchpadScope, type AgentPane } from './agentTab';
import { useTaskScratchpad } from './store';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  Tooltip,
} from '@renderer/ui/primitives';
import { CopyButton, ViewPanel, ViewTabs, type ViewTabsOption } from '@renderer/ui/blocks';
import { useTruncated } from '@renderer/ui/hooks';
import { IconButton } from '@renderer/ui/components';
import { tildePath } from '@renderer/lib';
import { typeIntoTask } from '@renderer/features/terminal/browser';
import { pathIn } from '@shared/paths';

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
}) {
  const { scratchpad, error: scratchpadError } = useTaskScratchpad(task.id);
  const project = useProjects((s) => s.projects.find((p) => p.id === task.projectId) ?? null);
  // Read on either pane: the Memory tab counts the memories.
  const { memory, error } = useProjectMemory(project?.path ?? null);
  const instructions = useMemo(() => instructionFiles(repoPaths), [repoPaths]);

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
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <FilesTopRow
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
              scratchpad={scratchpad}
              error={scratchpadError}
              activePath={activePath}
              onOpenFile={onOpenFile}
            />
          </>
        ) : (
          <>
            {project && (
              <PaneScope
                text={`Memory for ${project.name}`}
                tooltip={`Claude Code's auto memory for ${project.name}, shared by all its tasks.`}
              />
            )}
            {error ? (
              <EmptyState illustration={Brain} title="Could not read memory" description={error} />
            ) : (
              memory &&
              project && (
                <MemoryPane
                  projectId={project.id}
                  projectPath={project.path}
                  memory={memory}
                  instructions={instructions}
                  activePath={activePath}
                  onOpenFile={onOpenFile}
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
  scratchpad,
  error,
  activePath,
  onOpenFile,
}: {
  scratchpad: TaskScratchpad | null | undefined;
  error: string | null;
  activePath: string | null;
  onOpenFile: (path: string) => void;
}) {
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
  const selected = activePath ? pathIn(scratchpad.dir, activePath) : null;
  return (
    <FileTree
      sections={sections}
      cwd={scratchpad.dir}
      selected={selected ? { path: selected } : null}
      onOpenFile={(row) => onOpenFile(`${scratchpad.dir}/${row.file.path}`)}
      canOpenToSide={false}
      gapAbove
    />
  );
}
