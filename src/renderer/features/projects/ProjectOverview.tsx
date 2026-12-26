import { FolderOpen, GitGraph, Globe, Plus, Settings, Trash2 } from 'lucide-react';
import type { ActivityInfo } from '@shared/activity';
import type { Project, Task } from '@shared/types';
import { useShallow } from 'zustand/react/shallow';
import { useRuntime } from '@renderer/state/runtime';
import {
  selectProjectHasGit,
  selectProjectTokenRollup,
  selectTasksLoaded,
  useProjects,
} from '@renderer/state/projects';
import { useChordKeys } from '@renderer/state/keyboard';
import { useProjectMemory } from '@renderer/features/memory';
import { useProjectPrList, useReviewModes } from '@renderer/features/review';
import {
  agentState,
  openNewTask,
  selectTask,
  showCommitGraph,
  STATE_LABELS,
  STATE_ORDER,
} from '@renderer/features/tasks';
import { TokenBadge } from '@renderer/features/usage/views';
import { ViewPanel, ViewTabs, type ViewTabsOption } from '@renderer/ui/blocks';
import { DisclosureButton, IconButton, StatusDot, type AgentState } from '@renderer/ui/components';
import {
  Button,
  Collapsible,
  CollapsibleContent,
  EmptyState,
  Keys,
  TextLink,
  Tooltip,
} from '@renderer/ui/primitives';
import { cn, plural } from '@renderer/lib';
import { askDeleteProject, openProjectSettings } from './dialogFlows';
import { ProjectMemories } from './ProjectMemories';
import { ProjectPrs, type ProjectPrActions } from './ProjectPrs';
import { ArchivedTaskCard, ProjectTaskCard } from './ProjectTaskCard';
import { useProjectView, type ProjectView } from './projectView';
import { remoteLink } from './remoteLink';

interface ProjectOverviewProps {
  project: Project;
  tasks: Task[];
  archivedTasks: Task[];
}

const setView = (view: ProjectView) => useProjectView.setState({ view });

function RemoteLink({ remote }: { remote: string }) {
  const { href, label } = remoteLink(remote);
  if (!href)
    return (
      <Tooltip content={remote}>
        <span>{label}</span>
      </Tooltip>
    );
  return (
    <TextLink href={href} title={remote}>
      {label}
    </TextLink>
  );
}

/** How many of the tasks are in each live state; asleep isn't counted. */
function stateCounts(
  tasks: Task[],
  taskActivity: Record<string, ActivityInfo>,
): Partial<Record<AgentState, number>> {
  const counts: Partial<Record<AgentState, number>> = {};
  for (const task of tasks) {
    // The project page doesn't track what was seen, as its dots don't.
    const state = agentState(taskActivity[task.id], false);
    if (state !== 'asleep') counts[state] = (counts[state] ?? 0) + 1;
  }
  return counts;
}

/** A project's page: its header (path, remote, base branch, actions, counts)
 *  over its tasks as cards, its pull requests, or its memories. */
export function ProjectOverview({ project, tasks, archivedTasks }: ProjectOverviewProps) {
  const tasksLoaded = useProjects((s) => selectTasksLoaded(s, project.id));
  const newTaskKeys = useChordKeys('task.new');
  const graphKeys = useChordKeys('git.commitGraph');
  const settingsKeys = useChordKeys('project.settings');
  const projectTokens = useProjects(useShallow((s) => selectProjectTokenRollup(s, project.id)));
  // A plain folder has no PRs, as its tasks' sidebars have no git views (`normalViews`).
  const hasGit = useProjects((s) => selectProjectHasGit(s, project.id));
  const picked = useProjectView((s) => s.view);
  const view: ProjectView = picked === 'prs' && !hasGit ? 'tasks' : picked;
  const { memory, error: memoryError } = useProjectMemory(project.path);
  const prCount = useProjectPrList(project.id).listing?.prs?.length;
  // The counts, not the activity: a tool call that changes no count re-renders nothing.
  const counts = useRuntime(useShallow((s) => stateCounts(tasks, s.taskActivity)));
  const prActions: ProjectPrActions = {
    goToTask: (taskId) => selectTask(project.id, taskId),
    startTask: (pr, review) => void openNewTask(project.id, { fromPr: { pr, review } }),
    reviewInTask: (taskId, pr) => {
      useReviewModes.getState().setMode(taskId, { provider: pr.provider, number: pr.number });
      selectTask(project.id, taskId);
    },
  };

  const views: ViewTabsOption<ProjectView>[] = [
    {
      value: 'tasks',
      label: 'Tasks',
      count: tasksLoaded ? tasks.length : undefined,
      countLabel: 'Tasks',
    },
    ...(hasGit
      ? [
          {
            value: 'prs' as const,
            label: 'Pull requests',
            count: prCount,
            countLabel: 'Open pull requests',
          },
        ]
      : []),
    {
      value: 'memory',
      label: 'Memory',
      count: memory?.entries.length || undefined,
      countLabel: 'Memories',
    },
  ];

  return (
    <div className="flex h-full flex-col bg-ground">
      <header className="shrink-0 border-b border-line px-14 pt-8 pb-6">
        <div className="flex items-start justify-between">
          <div className="min-w-0 flex-1">
            <div className="mb-2 flex items-center gap-3">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-hover">
                <FolderOpen size={14} className="text-icon" strokeWidth={1.8} />
              </div>
              <h1 className="type-title truncate">{project.name}</h1>
            </div>

            <div className="type-caption ml-12 flex flex-wrap items-center gap-x-4 gap-y-1.5">
              {project.path && (
                <Tooltip content={project.path}>
                  <span className="max-w-75 truncate">{project.path}</span>
                </Tooltip>
              )}
              {project.gitRemote && (
                <span className="flex min-w-0 items-center gap-1">
                  <Globe size={14} strokeWidth={1.8} />
                  <span className="max-w-50 truncate">
                    <RemoteLink remote={project.gitRemote} />
                  </span>
                </span>
              )}
            </div>
          </div>

          <div className="ml-4 flex shrink-0 items-center gap-1">
            {project.isGitRepo && (
              <IconButton
                onClick={() => showCommitGraph(project.id)}
                title="Commit graph"
                shortcut={graphKeys}
              >
                <GitGraph size={14} strokeWidth={1.8} />
              </IconButton>
            )}
            <IconButton
              onClick={() => openProjectSettings(project.id)}
              title="Project settings"
              shortcut={settingsKeys}
            >
              <Settings size={14} strokeWidth={1.8} />
            </IconButton>
            <IconButton
              onClick={() => void askDeleteProject(project.id)}
              title="Delete project"
              variant="destructive"
            >
              <Trash2 size={14} strokeWidth={1.8} />
            </IconButton>
            <div className="mx-1.5 h-5 w-px bg-line" />
            <Tooltip content={newTaskKeys && { title: 'New task', shortcut: newTaskKeys }}>
              <Button variant="secondary" onClick={() => void openNewTask(project.id)}>
                <Plus size={14} strokeWidth={1.8} />
                <span>New task</span>
              </Button>
            </Tooltip>
          </div>
        </div>

        {tasks.length > 0 && (
          <div className="type-caption mt-3 ml-12 flex items-center gap-4">
            <span>{plural(tasks.length, 'task')}</span>
            {STATE_ORDER.filter((state) => counts[state]).map((state) => (
              <span key={state} className="flex items-center gap-1.5">
                <StatusDot state={state} size="sm" />
                {counts[state]} {STATE_LABELS[state].toLowerCase()}
              </span>
            ))}
            {projectTokens.totalTokens > 0 && (
              <TokenBadge
                totalTokens={projectTokens.totalTokens}
                totalCostUsd={projectTokens.totalCostUsd}
                size="sm"
              />
            )}
          </div>
        )}

        <ViewTabs<ProjectView>
          variant="pill"
          aria-label="Project view"
          className="mt-4 ml-12"
          value={view}
          onChange={setView}
          options={views}
        />
      </header>

      <div
        className={cn(
          'min-h-0 flex-1 px-14',
          // The memories scroll in their own list, whose headings stack at its edges.
          view === 'memory' ? 'overflow-hidden pt-2' : 'scrollbar-thin-hover overflow-y-auto py-6',
        )}
      >
        <ViewPanel
          value={view}
          order={views.map((v) => v.value)}
          onChange={setView}
          className={view === 'memory' ? 'h-full' : undefined}
        >
          {view === 'memory' ? (
            <ProjectMemories
              key={project.id}
              project={project}
              memory={memory}
              error={memoryError}
            />
          ) : view === 'prs' ? (
            <ProjectPrs project={project} actions={prActions} />
          ) : (
            <div className="w-full">
              {tasks.length === 0 ? (
                tasksLoaded && (
                  <div className="py-14">
                    <EmptyState
                      title="No tasks yet — create one to start a Claude session."
                      action={newTaskKeys && <Keys keys={newTaskKeys} />}
                    />
                  </div>
                )
              ) : (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {tasks.map((task) => (
                    <ProjectTaskCard key={task.id} project={project} task={task} />
                  ))}
                </div>
              )}

              {archivedTasks.length > 0 && (
                <Collapsible className="mt-6">
                  <DisclosureButton className="mb-3 flex-none items-center">
                    <span className="type-label">Archived ({archivedTasks.length})</span>
                  </DisclosureButton>
                  <CollapsibleContent lazy>
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                      {archivedTasks.map((task) => (
                        <ArchivedTaskCard key={task.id} project={project} task={task} />
                      ))}
                    </div>
                  </CollapsibleContent>
                </Collapsible>
              )}
            </div>
          )}
        </ViewPanel>
      </div>
    </div>
  );
}
