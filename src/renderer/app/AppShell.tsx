import React, { useState, useCallback, useMemo } from 'react';
import {
  ResizablePanelGroup,
  ResizablePanel,
  ResizableHandle,
  panelEaseMs,
  EXPAND_EASE_MS,
  RAIL_PX,
  HeldFrame,
  ConfirmHost,
  ErrorBoundary,
} from '@renderer/ui';
import { Toaster } from '@renderer/ui/browser';
import { RemoteControlModal } from '@renderer/features/terminal/views';
import { sessionRegistry } from '@renderer/features/terminal/browser';
import { LeftSidebar, TaskFinder } from '@renderer/features/sidebar/views';
import { MainContent } from './MainContent';
import { openInIde } from '@renderer/features/ide';
import { useIsDark } from '@renderer/features/settings';
import { confirmDeleteTask, headerModelName } from '@renderer/features/tasks';
import { RightInspector } from '@renderer/features/inspector/views';
import { CommitGraphModal } from '@renderer/features/git/views';
import { TaskModal, DeleteTaskModal, TaskSettingsModal } from '@renderer/features/tasks/views';
import { changeSessionSetting } from '@renderer/features/tasks/browser';
import {
  NewProjectDialog,
  DeleteProjectModal,
  WorktreeMigrationModal,
  ProjectSettingsModal,
  AdoSetupModal,
} from '@renderer/features/projects/views';
import {
  confirmDeleteProject,
  finishProjectCreation,
  useWorktreeMigration,
} from '@renderer/features/projects';
import { SettingsModal } from '@renderer/features/settings/views';
import { OrchestratorAccessPrompt } from '@renderer/features/control/views';
import type { Task, WorktreeMigrationResult, CreateTaskOptions } from '@shared/types';
import { folderSharers } from '@shared/folderSharing';
import { resolveTheme } from '@renderer/features/terminal';
import { useSettings } from '@renderer/state/settings';
import { useUi } from '@renderer/state/ui';
import { useGit } from '@renderer/features/git';
import { useEditors } from '@renderer/features/editor';
import { ClaudeUpdateHost } from '@renderer/features/claudeUpdate/views';
import { useRuntime } from '@renderer/state/runtime';
import { useShallow } from 'zustand/react/shallow';
import {
  useProjects,
  selectActiveProject,
  selectActiveTask,
  selectTaskById,
  selectActiveProjectTasks,
} from '@renderer/state/projects';
import { useReviewModes } from '@renderer/features/review';
import {
  INSPECTOR_MAX_PCT,
  inspectorMinSize,
  layout,
  MAIN_MIN_PX,
  sidebarMinSize,
  useLayout,
} from './layout/layoutStore';
import { openNewTask } from './newTask';

/** The shell group's panels; the task sidebar mounts only with an active task. */
const SHELL_PANELS = ['sidebar', 'main'];
const SHELL_PANELS_TASK = ['sidebar', 'main', 'changes'];

export function App() {
  // Projects/tasks domain state lives in projectsStore; subscribe via selectors.
  const projects = useProjects((s) => s.projects);
  const tasksByProject = useProjects((s) => s.tasksByProject);
  const activeProjectId = useProjects((s) => s.activeProjectId);
  const activeTaskId = useProjects((s) => s.activeTaskId);
  // Pre-resolved for the TaskModal so the issue picker + branch banner render at
  // their final size on first paint, instead of popping in mid-mount.
  const ghAvailable = useProjects((s) => s.ghAvailable);
  const adoConfiguredById = useProjects((s) => s.adoConfiguredById);
  const branchesByProject = useProjects((s) => s.branchesByProject);
  // Action aliases keep existing call sites compiling unchanged.
  const setActiveProjectId = useProjects((s) => s.setActiveProject);
  const setActiveTaskId = useProjects((s) => s.setActiveTask);
  // ── UI / modal state (uiStore) ───────────────────────────
  const showTaskModal = useUi((s) => s.showTaskModal);
  const setShowTaskModal = useUi((s) => s.setShowTaskModal);
  const taskModalProjectId = useUi((s) => s.taskModalProjectId);
  const showAddProjectModal = useUi((s) => s.showAddProjectModal);
  const setShowAddProjectModal = useUi((s) => s.setShowAddProjectModal);
  const deleteTaskTarget = useUi((s) => s.deleteTaskTarget);
  const setDeleteTaskTarget = useUi((s) => s.setDeleteTaskTarget);
  const deleteProjectTarget = useUi((s) => s.deleteProjectTarget);
  const setDeleteProjectTarget = useUi((s) => s.setDeleteProjectTarget);
  const projectSettingsTarget = useUi((s) => s.projectSettingsTarget);
  const setProjectSettingsTarget = useUi((s) => s.setProjectSettingsTarget);
  const taskSettingsTarget = useUi((s) => s.taskSettingsTarget);
  const setTaskSettingsTarget = useUi((s) => s.setTaskSettingsTarget);
  const adoSetup = useUi((s) => s.adoSetup);
  const setAdoSetup = useUi((s) => s.setAdoSetup);
  const showSettings = useUi((s) => s.showSettings);
  const taskFinderOpen = useUi((s) => s.taskFinderOpen);
  const setTaskFinderOpen = useUi((s) => s.setTaskFinderOpen);
  const setShowSettings = useUi((s) => s.setShowSettings);
  const settingsInitialTab = useUi((s) => s.settingsInitialTab);
  const setSettingsInitialTab = useUi((s) => s.setSettingsInitialTab);
  const isDark = useIsDark();
  const terminalTheme = useSettings((s) => s.terminalTheme);
  const availableIDEs = useProjects((s) => s.availableIDEs);

  // Store-level live subscriptions + reactive bootstrap (runtime init, token rollups,
  // git watcher/poll, PR detection). React schedules WHEN; the stores own HOW.

  // Activity, status line and remote-control state (runtimeStore; fed by its
  // init() subscriptions). App reads only the slices it renders: the whole
  // activity or status-line map would re-render the app on every hook.
  const remoteControlStates = useRuntime((s) => s.remoteControlStates);
  const remoteControlModalPtyId = useUi((s) => s.remoteControlModalPtyId);
  const setRemoteControlModalPtyId = useUi((s) => s.setRemoteControlModalPtyId);

  const latestRateLimits = useRuntime((s) => s.shownLimits);
  const paces = useRuntime((s) => s.paces);
  const activeLiveModel = useRuntime((s) =>
    activeTaskId ? s.statusLine[activeTaskId]?.model : undefined,
  );
  const activeContextUsage = useRuntime((s) =>
    activeTaskId ? s.contextUsage[activeTaskId] : undefined,
  );
  const settingsTargetLiveModel = useRuntime((s) =>
    taskSettingsTarget ? s.statusLine[taskSettingsTarget.id]?.model : undefined,
  );

  const unseenTaskIds = useSettings((s) => s.unseenTaskIds);

  // ── Git state (gitStore) ─────────────────────────────────
  const editors = useEditors((s) => s.byCwd);
  const showCommitGraph = useGit((s) => s.showCommitGraph);
  const setShowCommitGraph = useGit((s) => s.setShowCommitGraph);
  const commitGraphFocusHash = useGit((s) => s.commitGraphFocusHash);
  const setCommitGraphFocusHash = useGit((s) => s.setCommitGraphFocusHash);

  const sidebarCollapsed = useSettings((s) => s.sidebarCollapsed);
  const changesPanelCollapsed = useSettings((s) => s.changesPanelCollapsed);

  // Panels take their collapsed state at launch as their default size, and
  // keep it: a changing defaultSize re-registers the panel, which forgets the
  // size to expand back to.
  const [startedCollapsed] = useState(() => {
    const { sidebarCollapsed, changesPanelCollapsed } = useSettings.getState();
    return { sidebar: sidebarCollapsed, inspector: changesPanelCollapsed };
  });
  // The shell's layout (`layout/layoutStore`): the panels' handles, their
  // least widths and the planned motion every move of theirs takes.
  const { refs, actions } = layout;
  const expanded = useLayout((s) => s.expanded);
  const sidebarMotion = useLayout((s) => s.motion);
  const leftHold = useLayout((s) => s.leftHold);
  const motionPhase = useLayout((s) => s.motionPhase);
  const sidebarAnimating = useLayout((s) => s.sidebarAnimating);
  const changesAnimating = useLayout((s) => s.changesAnimating);
  const sidebarMinPx = useLayout(sidebarMinSize);
  const inspectorMinPx = useLayout(inspectorMinSize);
  const activeProject = useProjects(selectActiveProject);

  // Color of the active terminal bg — used to make the main-pane header strip
  // blend with whatever palette the user has selected (default / Dracula / Tokyo Night / …)
  const terminalBg = useMemo(
    () => resolveTheme(terminalTheme, isDark).background || undefined,
    [terminalTheme, isDark],
  );
  // Full ITheme passed to the file editor so its Monaco view matches the terminal.
  const resolvedTerminalTheme = useMemo(
    () => resolveTheme(terminalTheme, isDark),
    [terminalTheme, isDark],
  );

  const activeTask = useProjects(selectActiveTask);

  // Each task's editor lives in its sidebar (expanded while shown, kept out
  // of sight while narrow), Claude's own folders for the task included (A10).
  const inlineEditor = activeTask ? (editors[activeTask.path] ?? null) : null;

  // All non-archived tasks for the active project (for cycling).
  // selectActiveProjectTasks filters → a fresh array every call, so it must be wrapped in
  // useShallow; a raw subscription feeds useSyncExternalStore an ever-changing snapshot and
  // loops infinitely. (selectActiveProject/Task return existing objects, so they're stable.)
  const activeProjectTasks = useProjects(useShallow(selectActiveProjectTasks));

  const worktreeMigrationPlan = useWorktreeMigration((s) => s.plan);

  const handleWorktreesMigrated = useCallback(async (results: WorktreeMigrationResult[]) => {
    // Main killed the moved tasks' PTYs before `git worktree move`; drop the
    // renderer's cached terminals (they hold the old cwd) so the panes remount
    // against the new path once the reloaded tasks arrive.
    for (const r of results) {
      for (const taskId of [...r.moved, ...r.removed]) {
        await sessionRegistry.dispose(taskId);
        await sessionRegistry.disposeTaskShells(taskId);
      }
      await useProjects.getState().loadTasks(r.projectId);
    }
  }, []);

  // ── Data Loading (projectsStore actions) ─────────────────

  const loadProjects = useProjects((s) => s.loadProjects);
  const handleReorderProjects = useProjects((s) => s.reorderProjects);
  const handleReorderTasks = useProjects((s) => s.reorderTasks);
  const handleReorderTasksCommit = useProjects((s) => s.commitTaskReorder);
  const handleArchiveTask = useProjects((s) => s.archiveTask);
  const handleRestoreTask = useProjects((s) => s.restoreTask);
  const handleCloseTask = useProjects((s) => s.closeTask);

  // Git actions live in gitStore (they resolve the active task themselves).
  // Stable, so the commit run's success effect fires once.
  const refreshActiveGitStatus = useCallback(() => {
    const task = selectActiveTask(useProjects.getState());
    if (task) void useGit.getState().refreshGitStatus(task.path);
  }, []);

  // ── Handlers ─────────────────────────────────────────────

  // An archived project's tasks aren't in tasksByProject; the delete dialog
  // still needs them to offer worktree and branch cleanup.
  const [archivedDeleteTasks, setArchivedDeleteTasks] = useState<Task[]>([]);

  function handleDeleteProject(id: string) {
    const { projects: listed, archivedProjects } = useProjects.getState();
    const project = listed.find((p) => p.id === id);
    if (project) {
      setDeleteProjectTarget(project);
      return;
    }
    const archived = archivedProjects.find((p) => p.id === id);
    if (!archived) return;
    void window.electronAPI.getTasks(id).then((resp) => {
      setArchivedDeleteTasks(resp.success && resp.data ? resp.data : []);
      setDeleteProjectTarget(archived);
    });
  }

  function handleSelectTask(projectId: string, taskId: string) {
    useProjects.getState().selectTask(projectId, taskId);
  }

  // The new-task dialog's PR and project defaults, read as it opens (`openNewTask`).
  const taskModalFromPr = useUi((s) => s.taskModalFromPr);
  const taskModalDefaults = useUi((s) => s.taskModalDefaults);

  async function handleCreateTask(options: CreateTaskOptions): Promise<boolean> {
    // Modal-selected project (App-owned) takes precedence over the active one.
    const created = await useProjects
      .getState()
      .createTask(options, taskModalProjectId || activeProjectId || undefined);
    // A task started to review a PR enters review mode on it. createTask
    // selects the task it made.
    const newTaskId = useProjects.getState().activeTaskId;
    if (created && taskModalFromPr?.review && newTaskId) {
      const { pr } = taskModalFromPr;
      useReviewModes.getState().setMode(newTaskId, { provider: pr.provider, number: pr.number });
    }
    return created;
  }

  function handleDeleteTask(id: string) {
    const found = selectTaskById({ tasksByProject }, id);
    if (found) setDeleteTaskTarget(found);
  }

  function handleTaskSettings(id: string) {
    const found = selectTaskById({ tasksByProject }, id);
    if (found) setTaskSettingsTarget(found);
  }

  async function persistTaskUpdate(task: Task, patch: Partial<Task>): Promise<Task | null> {
    const updated = await useProjects.getState().updateTask(task, patch);
    // Keep the (App-owned) task-settings modal target in sync with the save.
    if (updated) setTaskSettingsTarget((prev) => (prev?.id === updated.id ? updated : prev));
    return updated;
  }

  // ── Git Handlers ─────────────────────────────────────────

  function handleViewDiff(filePath: string, staged: boolean) {
    if (!activeTask) return;
    // Monaco loads HEAD/index + working copy itself via files:readForEdit;
    // App.tsx just opens the modal with the file identity. Pin the working view
    // explicitly so clicking a specific file always shows its working diff
    // rather than restoring the editor's last (possibly commit/branch) view.
    useEditors.getState().open({
      cwd: activeTask.path,
      filePath,
      initialView: { kind: 'working', ref: staged ? 'index' : 'HEAD' },
    });
  }

  // The left sidebar shows its collapsed rail once its panel is there: while
  // the task sidebar's motion collapses or restores it (D259), it keeps its
  // full content through the ease, so collapsing switches after it and
  // restoring before it, not on the ease's first frame.
  const sidebarRail = sidebarCollapsed && !(motionPhase === 'easing' && sidebarAnimating);
  // The task sidebar shows its rail once it has closed and until it opens.
  const taskRailed = changesPanelCollapsed && !sidebarMotion;

  return (
    <div
      className="h-screen w-screen flex flex-col overflow-hidden"
      // The task sidebar's narrow ⇄ expanded ease, for every panel it moves.
      style={
        motionPhase
          ? ({
              '--panel-ease': `${panelEaseMs(EXPAND_EASE_MS)}ms`,
              '--panel-curve': 'var(--ease-calm)',
            } as React.CSSProperties)
          : undefined
      }
    >
      <ResizablePanelGroup
        orientation="horizontal"
        className="flex-1"
        autoSaveId="shell"
        panelIds={activeTask ? SHELL_PANELS_TASK : SHELL_PANELS}
      >
        <ResizablePanel
          id="sidebar"
          panelRef={refs.sidebarPanel}
          animate={sidebarAnimating}
          defaultSize={startedCollapsed.sidebar ? RAIL_PX : '18%'}
          minSize={sidebarMinPx}
          maxSize="28%"
          collapsible
          collapsedSize={RAIL_PX}
          dragOpen
          onCollapse={actions.sidebarCollapsed}
          onExpand={actions.sidebarExpanded}
        >
          {/* Crossing between its rail and its content in an ease, held at
              its open width and faded (`leftHold`). */}
          <HeldFrame held={leftHold} railed={sidebarRail} bodyRef={refs.sidebarBody}>
            <ErrorBoundary area="The sidebar">
              <LeftSidebar
                projects={projects}
                activeProjectId={activeProjectId}
                onSelectProject={(id) => {
                  setActiveProjectId(id);
                  setActiveTaskId(null);
                }}
                onOpenFolder={() => {
                  setShowAddProjectModal(true);
                }}
                onDeleteProject={handleDeleteProject}
                onProjectSettings={(id) => {
                  const p = projects.find((proj) => proj.id === id);
                  if (p) setProjectSettingsTarget(p);
                }}
                tasksByProject={tasksByProject}
                activeTaskId={activeTaskId}
                onSelectTask={handleSelectTask}
                onNewTask={(id) => void openNewTask(id)}
                onDeleteTask={handleDeleteTask}
                onArchiveTask={(id) => {
                  void handleArchiveTask(id);
                }}
                onRestoreTask={(id) => {
                  void handleRestoreTask(id);
                }}
                onCloseTask={(id) => void handleCloseTask(id)}
                onTaskSettings={handleTaskSettings}
                onOpenSettings={() => {
                  setSettingsInitialTab(undefined);
                  setShowSettings(true);
                }}
                onShowCommitGraph={(projectId) => {
                  setActiveProjectId(projectId);
                  setShowCommitGraph(true);
                }}
                collapsed={sidebarRail}
                unseenTaskIds={unseenTaskIds}
                onReorderProjects={handleReorderProjects}
                onReorderTasks={handleReorderTasks}
                onReorderTasksCommit={(projectId, reordered) => {
                  void handleReorderTasksCommit(projectId, reordered);
                }}
                onTabsMinWidth={actions.setSidebarTabsPx}
              />
            </ErrorBoundary>
          </HeldFrame>
        </ResizablePanel>
        <ResizableHandle />

        <ResizablePanel
          id="main"
          animate={sidebarAnimating || changesAnimating}
          minSize={MAIN_MIN_PX}
        >
          <ErrorBoundary area="This view" resetKey={activeTask?.id ?? activeProjectId}>
            <MainContent
              activeTask={activeTask}
              activeProject={activeProject}
              tasks={activeProjectTasks}
              terminalBg={terminalBg}
              sidebarCollapsed={sidebarCollapsed}
              inspectorCollapsed={changesPanelCollapsed}
              onToggleSidebar={actions.toggleSidebar}
              onToggleInspector={actions.toggleInspector}
              onSelectTask={setActiveTaskId}
              onEnableRemoteControl={() => activeTask && setRemoteControlModalPtyId(activeTask.id)}
              modelName={activeTask ? headerModelName(activeLiveModel, activeTask.model) : null}
              onOpenIde={() => {
                if (activeTask) void openInIde(activeTask.path);
              }}
              onNewTask={(fromPr) => {
                if (activeProjectId) void openNewTask(activeProjectId, fromPr);
              }}
              onProjectSettings={() => {
                if (activeProject) setProjectSettingsTarget(activeProject);
              }}
              onShowCommitGraph={() => setShowCommitGraph(true)}
              onDeleteProject={() => {
                if (activeProject) handleDeleteProject(activeProject.id);
              }}
              archivedTasks={
                activeProjectId
                  ? (tasksByProject[activeProjectId] || []).filter((t) => t.archivedAt)
                  : []
              }
              onCloseTask={(id) => void handleCloseTask(id)}
              onTaskSettings={handleTaskSettings}
              onDeleteTask={handleDeleteTask}
              onArchiveTask={(id) => {
                void handleArchiveTask(id);
              }}
              onRestoreTask={(id) => {
                void handleRestoreTask(id);
              }}
            />
          </ErrorBoundary>
        </ResizablePanel>

        {activeTask && (
          <>
            <ResizableHandle />
            <ResizablePanel
              id="changes"
              panelRef={refs.inspectorPanel}
              animate={changesAnimating}
              defaultSize={startedCollapsed.inspector ? RAIL_PX : '26%'}
              // Never narrower than its view tabs' labels, once measured.
              minSize={inspectorMinPx}
              maxSize={`${INSPECTOR_MAX_PCT}%`}
              collapsible
              collapsedSize={RAIL_PX}
              dragOpen
              onCollapse={actions.inspectorCollapsed}
              onExpand={actions.inspectorExpanded}
            >
              {/* Collapsed, it shows its rail once it has closed and until it
                  opens (`railed`), the rest mounted out of sight; Monaco and
                  xterm re-lay out once shown. */}
              {/* Held at its width while it eases (`sidebarMotion`), clipped
                  here (the panel itself would scroll); its content doesn't
                  fade (D264), its rail fades in as it comes. */}
              <HeldFrame
                held={sidebarMotion && { width: sidebarMotion.width }}
                railed={taskRailed}
                bodyRef={refs.inspectorBody}
              >
                <ErrorBoundary key={activeTask.id} area="The task sidebar">
                  <RightInspector
                    task={activeTask}
                    modelName={headerModelName(activeLiveModel, activeTask.model)}
                    rateLimits={latestRateLimits}
                    paces={paces}
                    contextUsage={activeContextUsage}
                    diff={inlineEditor?.target ?? null}
                    expanded={expanded}
                    motion={sidebarMotion}
                    onEditorMounted={actions.editorMounted}
                    terminalTheme={resolvedTerminalTheme}
                    isDark={isDark}
                    onViewDiff={handleViewDiff}
                    onOpenEditor={() => {
                      useEditors.getState().open({ cwd: activeTask.path, filePath: '' });
                    }}
                    onNarrow={actions.narrowEditor}
                    onCloseDiff={() => actions.closeEditor(activeTask.path)}
                    onCommitFinished={refreshActiveGitStatus}
                    shellDrawerRef={refs.shellDrawerPanel}
                    onTuiActiveChange={actions.tuiPanelActive}
                    onTaskSettings={() => handleTaskSettings(activeTask.id)}
                    onTabsMinWidth={actions.setInspectorTabsPx}
                    railed={taskRailed}
                    onShow={actions.showInspectorNarrow}
                  />
                </ErrorBoundary>
              </HeldFrame>
            </ResizablePanel>
          </>
        )}
      </ResizablePanelGroup>

      {showAddProjectModal && (
        <NewProjectDialog
          onClose={() => setShowAddProjectModal(false)}
          onCreated={(projectId) => void finishProjectCreation(projectId)}
        />
      )}

      {showTaskModal &&
        (() => {
          const modalProjectId = taskModalProjectId || activeProjectId;
          const modalProject = projects.find((p) => p.id === modalProjectId);
          const modalTasks = modalProjectId ? (tasksByProject[modalProjectId] ?? []) : [];
          const inPlaceTasks = modalProject
            ? folderSharers({ id: '', path: modalProject.path, useWorktree: false }, modalTasks)
            : [];
          return (
            <TaskModal
              projectPath={modalProject?.path ?? ''}
              fromPr={taskModalFromPr?.pr}
              projectId={modalProjectId || undefined}
              isGitRepo={modalProject?.isGitRepo ?? false}
              gitRemote={modalProject?.gitRemote ?? null}
              inPlaceTasks={inPlaceTasks}
              ghAvailable={ghAvailable}
              adoConfigured={modalProjectId ? (adoConfiguredById[modalProjectId] ?? false) : false}
              initialBranches={modalProjectId ? branchesByProject[modalProjectId] : undefined}
              taskDefaults={taskModalDefaults}
              onClose={() => setShowTaskModal(false)}
              onCreate={handleCreateTask}
              onGitInit={() => {
                if (modalProject) {
                  void window.electronAPI.detectGit(modalProject.path).then(async (gitResp) => {
                    const gitInfo = gitResp.success ? gitResp.data : null;
                    await window.electronAPI.saveProject({
                      ...modalProject,
                      isGitRepo: gitInfo?.isGitRepo ?? true,
                      gitRemote: gitInfo?.remote ?? null,
                      gitBranch: gitInfo?.branch ?? null,
                    });
                    await loadProjects();
                  });
                }
              }}
            />
          );
        })()}

      {adoSetup && (
        <AdoSetupModal
          projectId={adoSetup.projectId}
          organizationUrl={adoSetup.organizationUrl}
          project={adoSetup.project}
          onClose={() => setAdoSetup(null)}
        />
      )}

      <OrchestratorAccessPrompt />

      {taskSettingsTarget && (
        <TaskSettingsModal
          task={taskSettingsTarget}
          liveModel={headerModelName(settingsTargetLiveModel, taskSettingsTarget.model)}
          onClose={() => setTaskSettingsTarget(null)}
          onRename={(id, newName) => {
            if (!taskSettingsTarget || taskSettingsTarget.id !== id) return;
            void persistTaskUpdate(taskSettingsTarget, { name: newName });
          }}
          onSessionSettingChange={(change) => {
            const id = taskSettingsTarget.id;
            void changeSessionSetting(taskSettingsTarget, change).then((updated) => {
              if (updated) setTaskSettingsTarget((prev) => (prev?.id === id ? updated : prev));
            });
          }}
        />
      )}

      {projectSettingsTarget && (
        <ProjectSettingsModal
          project={projectSettingsTarget}
          onClose={() => setProjectSettingsTarget(null)}
          onRename={(id, newName) => {
            const proj = projects.find((p) => p.id === id);
            if (!proj) return;
            void (async () => {
              await window.electronAPI.saveProject({ ...proj, name: newName });
              await loadProjects();
              setProjectSettingsTarget((prev) =>
                prev?.id === id ? { ...prev, name: newName } : prev,
              );
            })();
          }}
        />
      )}

      {taskFinderOpen && (
        <TaskFinder onSelectTask={handleSelectTask} onClose={() => setTaskFinderOpen(false)} />
      )}

      {showSettings && (
        <SettingsModal
          initialTab={settingsInitialTab}
          activeProjectPath={activeProject?.path}
          availableIDEs={availableIDEs}
          latestRateLimits={latestRateLimits}
          onClose={() => setShowSettings(false)}
        />
      )}

      {deleteTaskTarget && (
        <DeleteTaskModal
          task={deleteTaskTarget}
          onClose={() => setDeleteTaskTarget(null)}
          onConfirm={confirmDeleteTask}
        />
      )}

      {worktreeMigrationPlan && (
        <WorktreeMigrationModal
          plan={worktreeMigrationPlan}
          onClose={useWorktreeMigration.getState().close}
          onMigrated={handleWorktreesMigrated}
        />
      )}

      {deleteProjectTarget && (
        <DeleteProjectModal
          project={deleteProjectTarget}
          tasks={tasksByProject[deleteProjectTarget.id] ?? archivedDeleteTasks}
          onClose={() => setDeleteProjectTarget(null)}
          onConfirm={confirmDeleteProject}
        />
      )}

      {remoteControlModalPtyId && (
        <RemoteControlModal
          ptyId={remoteControlModalPtyId}
          state={remoteControlStates[remoteControlModalPtyId] ?? null}
          onClose={() => setRemoteControlModalPtyId(null)}
        />
      )}

      {/* A plain folder has no commits to graph. */}
      {showCommitGraph && activeProject?.isGitRepo && (
        <CommitGraphModal
          projectPath={activeProject.path}
          projectName={activeProject.name}
          gitRemote={activeProject.gitRemote}
          taskBranches={
            new Map(
              (tasksByProject[activeProject.id] || [])
                .filter((t) => !t.archivedAt && t.branch)
                .map((t) => [t.branch, { id: t.id, name: t.name, useWorktree: t.useWorktree }]),
            )
          }
          focusHash={commitGraphFocusHash}
          onClose={() => {
            setShowCommitGraph(false);
            setCommitGraphFocusHash(null);
          }}
          onSelectTask={(taskId) => {
            setActiveTaskId(taskId);
            setShowCommitGraph(false);
            setCommitGraphFocusHash(null);
          }}
        />
      )}

      {/* After every other modal, so a confirm shows over the one that asked. */}
      <ConfirmHost />
      <ClaudeUpdateHost />
      <Toaster />
    </div>
  );
}
