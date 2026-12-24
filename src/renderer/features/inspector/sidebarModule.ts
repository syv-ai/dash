import { hiddenTabs } from '@shared/sidebarTabs';
import { WORKING_VIEW } from '@renderer/features/editor';
import { editorWorkspace } from '@renderer/features/editor/browser';
import { projectSidebarTabs } from '@renderer/features/projects';
import { heldRelevant, modeOf, onRelevantData, useReviewModes } from '@renderer/features/review';
import { anyOf, onSelect, shallowEqual, type StoreModule } from '@renderer/platform';
import { commands } from '@renderer/state/keyboard';
import { selectActiveTask, useProjects } from '@renderer/state/projects';
import { useSettings } from '@renderer/state/settings';
import { useUi } from '@renderer/state/ui';
import { editorViewOnPick, sidebarViewAvailable, viewsAvailable } from './sidebarState';
import { tabLevels } from './tabLevels';
import { taskSidebar, useTaskSidebar } from './taskSidebar';
import { reviewSurface } from './reviewSurface';
import { inspectorCommands } from './commands';

export interface SidebarShell {
  /** Show the task sidebar narrow if it rests on its rail. */
  showNarrow(): void;
}

const activeTask = () => selectActiveTask(useProjects.getState()) ?? null;

/**
 * The task sidebar's boot module: the open task's views and review mode's surface for it,
 * the asks to show its memory or a PR, a view whose reason went giving way to Files, and
 * the view chords (the sidebar on screen answers them).
 * Browser-only (the workspace reaches Monaco's models): it boots from `browser.ts`, after
 * the workspace opens the task.
 */
export const sidebarModule = (shell: SidebarShell): StoreModule => ({
  name: 'taskSidebar',
  after: ['projects', 'review', 'editorWorkspace', 'workspaceHost', 'keyboard'],
  init({ add }) {
    add(commands.register(inspectorCommands));
    // ── The open task's views, and review mode's surface for it ──
    let detach: (() => void) | null = null;
    add(
      onSelect(
        useProjects,
        (s) => selectActiveTask(s)?.id ?? null,
        (taskId) => {
          detach?.();
          detach = null;
          taskSidebar.open(taskId);
          if (!taskId) return;
          const surface = reviewSurface(
            {
              currentView: () => editorWorkspace.currentView(taskId),
              selectView: (view) => editorWorkspace.selectView(taskId, view),
              showPr: (pr, signal) => editorWorkspace.showPr(taskId, pr, signal),
            },
            {
              currentView: () => taskSidebar.current(),
              showView: (next) => taskSidebar.show(next),
            },
          );
          detach = useReviewModes.getState().attach(taskId, surface);
        },
        { immediate: true },
      ),
    );
    add(() => detach?.());

    // ── Asked for the task's memory (a menu's "Memories", a project's
    // count): Agent on its Memory pane, shown narrow if collapsed.
    // Agent is normal mode's alone, so the ask ends review mode first. ──
    add(
      onSelect(
        anyOf(useUi, useProjects),
        () => {
          const asked = useUi.getState().memoryRequestTaskId;
          return asked !== null && asked === activeTask()?.id ? asked : null;
        },
        (taskId) => {
          if (!taskId) return;
          useUi.getState().setMemoryRequestTaskId(null);
          if (modeOf(taskId)) useReviewModes.getState().setMode(taskId, null);
          taskSidebar.visit('agent');
          taskSidebar.setAgentPane('memory');
          shell.showNarrow();
        },
        { immediate: true },
      ),
    );

    // ── Asked to show a PR (`dashctl review open`): review mode for it,
    // which lands on Overview, shown narrow if collapsed. ──
    add(
      onSelect(
        anyOf(useUi, useProjects),
        () => {
          const asked = useUi.getState().prRequest;
          return asked && asked.taskId === activeTask()?.id ? asked : null;
        },
        (asked) => {
          if (!asked) return;
          useUi.getState().setPrRequest(null);
          useReviewModes.getState().setMode(asked.taskId, asked.pr);
          shell.showNarrow();
        },
        { immediate: true },
      ),
    );

    // ── Each listed project's own choice of tabs, read with the list, so its
    // first task's tabs don't change once they show. ──
    add(
      onSelect(
        useProjects,
        (s) => s.projects.map((p) => p.path),
        (paths) => {
          for (const path of paths) void projectSidebarTabs.ensure(path);
        },
        { immediate: true, equals: shallowEqual },
      ),
    );

    // ── PRs is normal mode's view while the branch has PRs from or into
    // it, Issues while the project's remote is on a forge whose items a task
    // links, History, Issues and PRs while the folder has git, and each while
    // the person doesn't hide its tab: once that goes, the view leaves for
    // Files. ──
    const keepAvailable = () => {
      const task = activeTask();
      const { taskId, view, visiting } = useTaskSidebar.getState();
      if (!task || task.id !== taskId) return;
      const projects = useProjects.getState();
      const { levels, known } = tabLevels(projects, task, useSettings.getState().taskSidebarTabs);
      const hidden = modeOf(task.id) ? [] : hiddenTabs(levels);
      // Not before the project's own choice is in: it may hide the tab yet.
      if (visiting && known && !hidden.some((tab) => tab === visiting)) {
        taskSidebar.endVisit();
        return;
      }
      const has = viewsAvailable(projects, task.projectId, heldRelevant(task.id));
      if (sidebarViewAvailable(view, { has, hidden, visiting }) === view) return;
      taskSidebar.show('files');
      // As a pick of Files does: the editor doesn't keep the commit History showed.
      const viewKind = editorWorkspace.currentView(task.id).kind;
      if (editorViewOnPick({ reviewing: !!modeOf(task.id), to: 'files', viewKind }) === 'working') {
        editorWorkspace.selectView(task.id, WORKING_VIEW);
      }
    };
    add(useTaskSidebar.subscribe(keepAvailable));
    add(useProjects.subscribe(keepAvailable));
    add(onRelevantData(keepAvailable));
    add(useReviewModes.subscribe(keepAvailable));
    add(onSelect(useSettings, (s) => s.taskSidebarTabs, keepAvailable));
    add(projectSidebarTabs.watch(keepAvailable));
  },
});
