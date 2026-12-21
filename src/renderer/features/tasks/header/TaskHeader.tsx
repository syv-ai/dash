import { ChevronRight, GitBranch, GitGraph, Globe, MoreHorizontal, PanelRight } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Project, Task } from '@shared/types';
import { upstreamBranchUrl } from '@shared/urls';
import { isOrchestratorProject } from '@shared/orchestrator';
import { useGitStatus, useTaskBranch } from '@renderer/features/git';
import { useRuntime } from '@renderer/state/runtime';
import { useSettings } from '@renderer/state/settings';
import { useChord, useChordKeys } from '@renderer/state/keyboard';
import { usePreferredIde } from '@renderer/features/ide';
import {
  Badge,
  TextLink,
  Tooltip,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@renderer/ui/primitives';
import { IconButton } from '@renderer/ui/components';
import { useFittedDensity } from '@renderer/ui/hooks';
import { IdeIcon } from '@renderer/features/ide/views';
import { useBranchPrs } from '@renderer/features/review';
import { BranchPrLabel } from '@renderer/features/review/views';
import { TaskTokenBadge } from '@renderer/features/usage/views';
import { TaskMenuItems, useTaskMenuFocus } from '../TaskMenuItems';
import { useTaskBilledPerToken, useTaskModelName } from '../modelName';
import { chordText, cn } from '@renderer/lib';
import { LinkedItemLinks } from './LinkedItemLinks';
import { RemoteControlMark } from './RemoteControlMark';
import { SidebarToggle } from '../SidebarToggle';
import { HEADER_LABELS, type HeaderLabel, fitTaskHeader, labelShows } from './headerFit';

interface TaskHeaderProps {
  task: Task;
  project: Project;
  sidebarCollapsed: boolean;
  inspectorCollapsed: boolean;
  onToggleSidebar: () => void;
  onToggleInspector: () => void;
  onOpenIde: () => void;
  onShowCommitGraph: () => void;
  onEnableRemoteControl: () => void;
  onTaskSettings: () => void;
  onArchiveTask: () => void;
  onDeleteTask: () => void;
}

/**
 * The task sheet's title row: the sidebar's toggle, the breadcrumb (project,
 * then task) and its labels, fitted by measurement
 * (`headerFit`), then the task's controls. The row drags the window; its
 * controls don't.
 */
export function TaskHeader({
  task,
  project,
  sidebarCollapsed,
  inspectorCollapsed,
  onToggleSidebar,
  onToggleInspector,
  onOpenIde,
  onShowCommitGraph,
  onEnableRemoteControl,
  onTaskSettings,
  onArchiveTask,
  onDeleteTask,
}: TaskHeaderProps) {
  const gitStatus = useGitStatus(project.isGitRepo ? task.path : null).data;
  const modelName = useTaskModelName(task);
  const billedPerToken = useTaskBilledPerToken(task.id);
  const branchPrs = useBranchPrs(task.id);
  const remoteControl = useRuntime((s) => s.remoteControlStates[task.id]);
  const commitGraphChord = useChord('git.commitGraph');
  const taskSidebarKeys = useChordKeys('task.toggleSidebar');
  const showTokens = useSettings((s) => s.showTaskTokens);
  const { ideId, openLabel } = usePreferredIde();
  const menuFocus = useTaskMenuFocus();
  const {
    rootRef,
    sizerRef,
    density: hidden,
    needs,
  } = useFittedDensity<number>(fitTaskHeader, 0, null);

  // A plain folder's task has no branch.
  const branch = useTaskBranch(task);
  const branchHref = branch ? upstreamBranchUrl(gitStatus, project.gitRemote) : null;
  // Each label once, rendered in the row and as its invisible measuring copy.
  const labels: Record<HeaderLabel, ReactNode> = {
    // A label like the model's, its icon saying which.
    branch: branch && (
      <Tooltip
        content={{
          title: branch,
          body: branchHref
            ? 'Open the branch on the remote'
            : gitStatus?.hasUpstream === false
              ? 'No upstream'
              : undefined,
        }}
      >
        <Badge size="md" weight="normal">
          <GitBranch size={12} strokeWidth={1.8} className="text-icon" />
          {/* Capped so a long branch doesn't crowd the row; the tooltip names it. */}
          <span className="max-w-64 truncate-control">
            {branchHref ? (
              <TextLink href={branchHref} inkAt="task-branch">
                {branch}
              </TextLink>
            ) : (
              branch
            )}
          </span>
        </Badge>
      </Tooltip>
    ),
    linked: task.linkedItems && task.linkedItems.length > 0 && (
      <LinkedItemLinks items={task.linkedItems} gitRemote={project.gitRemote ?? null} />
    ),
    // The model and the token count share one label look, the token
    // badge's, at md: its 8px sides keep the labels apart.
    model: modelName && (
      <Tooltip
        content={
          billedPerToken
            ? {
                title: 'Model',
                body: 'Billed per token through an API key or a cloud provider, not a Claude subscription.',
              }
            : 'Model'
        }
      >
        <Badge size="md" weight="normal">
          {modelName}
          {billedPerToken && (
            <>
              <span className="text-ink-3">·</span>
              <span>API</span>
            </>
          )}
        </Badge>
      </Tooltip>
    ),
    tokens: showTokens && <TaskTokenBadge taskId={task.id} size="md" precise />,
    pr: <BranchPrLabel prs={branchPrs} projectId={project.id} taskId={task.id} />,
  };
  // A label that renders nothing (no tokens, no PR) measures 0
  // and takes no slot, so it leaves no stray gap. Unmeasured, all show.
  const label = (name: HeaderLabel) =>
    labelShows(name, hidden) &&
    needs[HEADER_LABELS.indexOf(name) + 1] !== 0 && (
      <div className="titlebar-no-drag flex shrink-0 items-center">{labels[name]}</div>
    );
  // The breadcrumb: the project, then the task. The project gives way three
  // times as fast as the name, which is what the row is about. The
  // orchestrator's built-in project is none of the person's: no crumb.
  const crumb = !isOrchestratorProject(project.id) && (
    <>
      <span className="min-w-0 max-w-40 shrink-3 truncate">{project.name}</span>
      <ChevronRight size={12} strokeWidth={1.8} className="-mx-1 shrink-0 text-icon" />
    </>
  );
  const crumbClass = 'flex min-w-0 items-center gap-2.5';
  const nameClass = 'type-heading min-w-0 truncate';

  return (
    <div className="titlebar-drag flex h-11 shrink-0 items-center gap-2.5 pl-2 pr-2">
      <div className="titlebar-no-drag">
        <SidebarToggle collapsed={sidebarCollapsed} onToggle={onToggleSidebar} />
      </div>
      {/* The breadcrumb and the labels, fitted by measurement (`headerFit`):
          the breadcrumb truncates down to NAME_MIN_PX, then the labels give way one at
          a time, the token count first, the pull request last. */}
      <div
        ref={rootRef}
        className="relative flex min-w-0 flex-1 items-center gap-2.5 text-sm text-ink-3"
      >
        <div className={crumbClass}>
          {crumb}
          <h1 className={nameClass}>{task.name}</h1>
        </div>
        {label('branch')}
        {label('linked')}
        <div className="flex-1" />
        {label('model')}
        {label('tokens')}
        {label('pr')}
        <div
          ref={sizerRef}
          aria-hidden
          className="invisible absolute inset-x-0 top-0 h-0 overflow-hidden"
        >
          <div className={cn(crumbClass, 'w-max')}>
            {crumb}
            <div className={nameClass}>{task.name}</div>
          </div>
          {HEADER_LABELS.map((name) => (
            <div key={name} className="flex w-max">
              {labels[name]}
            </div>
          ))}
        </div>
      </div>

      <div className="titlebar-no-drag flex shrink-0 items-center gap-0.5">
        {remoteControl && (
          <RemoteControlMark state={remoteControl} onOpen={onEnableRemoteControl} />
        )}
        <IconButton title={openLabel} onClick={onOpenIde}>
          <IdeIcon ideId={ideId} />
        </IconButton>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton title="More">
              <MoreHorizontal size={14} strokeWidth={1.8} />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="min-w-52"
            onCloseAutoFocus={menuFocus.onCloseAutoFocus}
          >
            <DropdownMenuItem onSelect={onEnableRemoteControl}>
              <Globe size={13} strokeWidth={1.8} />
              Remote control
              {remoteControl && <DropdownMenuShortcut>On</DropdownMenuShortcut>}
            </DropdownMenuItem>
            {project.isGitRepo && (
              <DropdownMenuItem onSelect={onShowCommitGraph}>
                <GitGraph size={13} strokeWidth={1.8} />
                Commit graph
                {commitGraphChord && (
                  <DropdownMenuShortcut>{chordText(commitGraphChord)}</DropdownMenuShortcut>
                )}
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <TaskMenuItems
              menuFocus={menuFocus}
              taskId={task.id}
              onOpenIde={onOpenIde}
              onSettings={onTaskSettings}
              onArchive={onArchiveTask}
              onDelete={onDeleteTask}
            />
          </DropdownMenuContent>
        </DropdownMenu>
        <IconButton
          title={inspectorCollapsed ? 'Show task sidebar' : 'Hide task sidebar'}
          shortcut={taskSidebarKeys}
          onClick={onToggleInspector}
        >
          <PanelRight size={14} strokeWidth={1.8} />
        </IconButton>
      </div>
    </div>
  );
}
