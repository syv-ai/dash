import { editorWorkspace } from '@renderer/features/editor/browser';
import {
  heldRelevant,
  modeOf,
  onRelevantData,
  prsTabShown,
  useReviewModes,
} from '@renderer/features/review';
import { anyOf, onSelect, type StoreModule } from '@renderer/platform';
import { selectActiveTask, selectProjectHasGit, useProjects } from '@renderer/state/projects';
import { useUi } from '@renderer/state/ui';
import { segmentAvailable } from './sidebarState';
import { taskSidebar, useTaskSidebar } from './taskSidebar';
import { reviewSurface } from './reviewSurface';

export interface SidebarShell {
  /** Show the task sidebar narrow if it rests on its rail. */
  showNarrow(): void;
}

const activeTask = () => selectActiveTask(useProjects.getState()) ?? null;

/**
 * The task sidebar's boot module: the open task's views (`taskSidebar`),
 * started over as each task becomes the open one; review mode's surface for
 * that task, wired once (the editor's workspace and the sidebar's views,
 * both outside React); the asks to show the task's memory or a PR; and a
 * view whose reason went (the branch's last PR, the folder's git) giving way
 * to Files. Browser-only (the workspace reaches Monaco's models), so it boots
 * from `browser.ts`, after the workspace opens the task.
 */
export const sidebarModule = (shell: SidebarShell): StoreModule => ({
  name: 'taskSidebar',
  after: ['projects', 'review', 'editorWorkspace', 'workspaceHost'],
  init({ add }) {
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
              currentSegment: () => taskSidebar.current(),
              showSegment: (next) => taskSidebar.show(next),
            },
          );
          detach = useReviewModes.getState().attach(taskId, surface);
        },
        { immediate: true },
      ),
    );
    add(() => detach?.());

    // ── Asked for the task's memory (a menu's "Memories", a project's
    // count): Agent on its Memory pane, shown narrow if collapsed (A12).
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
          taskSidebar.show('agent');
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

    // ── PRs is normal mode's view while the branch has PRs from or into
    // it, History and PRs while the folder has git: once that goes, the view
    // leaves for Files. ──
    const keepAvailable = () => {
      const task = activeTask();
      const { taskId, segment } = useTaskSidebar.getState();
      if (!task || task.id !== taskId) return;
      const available = {
        git: selectProjectHasGit(useProjects.getState(), task.projectId),
        prs: prsTabShown(heldRelevant(task.id)),
      };
      if (segmentAvailable(segment, available) !== segment) taskSidebar.show('files');
    };
    add(useTaskSidebar.subscribe(keepAvailable));
    add(useProjects.subscribe(keepAvailable));
    add(onRelevantData(keepAvailable));
  },
});
