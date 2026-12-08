import { ipc, onSelect, type StoreModule } from '@renderer/platform';
import { commands, focus, type Command } from '@renderer/state/keyboard';
import { rotationTasksOf, selectActiveTask, useProjects } from '@renderer/state/projects';
import { liveSessionIds, useRuntime } from '@renderer/state/runtime';
import { useSettings } from '@renderer/state/settings';
import { useUi } from '@renderer/state/ui';
import { useGit } from '@renderer/features/git';
import { sessionRegistry } from '@renderer/features/terminal/browser';
import type { LayoutActions } from './layout/layoutStore';

/*
 * The shell's commands: its panels (the layout's, which hold their handles),
 * the terminal, Escape's way back and its ladder over the app's overlays, and Ctrl+Tab's walk
 * over the most recent tasks.
 */

/**
 * MRU cycling for Ctrl+Tab. A single tap toggles the two most recent tasks;
 * holding Ctrl and tapping Tab walks a frozen snapshot, and releasing Ctrl
 * commits the landing task to the front.
 */
class TaskCycle {
  private mru: string[] = [];
  private walk: { snapshot: string[]; pointer: number } | null = null;

  /** An ordinary task switch: to the front of the MRU, except while a walk
   *  previews, so the snapshot it steps through stays stable. */
  viewed(taskId: string): void {
    if (this.walk) return;
    this.mru = [taskId, ...this.mru.filter((id) => id !== taskId)];
  }

  /**
   * One Tab of a walk over `eligible` (the rotation's task ids): starts a walk
   * ordered by recency on the first, then steps. The id to land on, or
   * undefined when fewer than two are eligible.
   */
  step(eligible: readonly string[], activeTaskId: string | null, direction: 1 | -1) {
    if (!this.walk) {
      if (eligible.length < 2) return undefined;
      const pos = new Map(this.mru.map((id, i) => [id, i]));
      const snapshot = [...eligible].sort(
        (a, b) => (pos.get(a) ?? Infinity) - (pos.get(b) ?? Infinity),
      );
      // Begin at the active task (MRU[0]); if it isn't eligible, start at -1
      // so the first forward step still lands on snapshot[0].
      this.walk = { snapshot, pointer: snapshot.indexOf(activeTaskId ?? '') };
    }
    const walk = this.walk;
    const n = walk.snapshot.length;
    walk.pointer = (walk.pointer + direction + n) % n;
    return walk.snapshot[walk.pointer];
  }

  /** Ctrl released (or the window blurred mid-walk): the landed task goes
   *  to the front of the MRU and the walk ends. */
  commit(): void {
    const walk = this.walk;
    if (!walk) return;
    const landed = walk.snapshot[walk.pointer]!;
    this.mru = [landed, ...this.mru.filter((id) => id !== landed)];
    this.walk = null;
  }
}

/** Commits a walk when Ctrl is released or the window loses focus. */
function bindCycleCommit(
  target: Pick<Window, 'addEventListener' | 'removeEventListener'>,
  commit: () => void,
): () => void {
  const onKeyUp = (e: KeyboardEvent) => {
    if (e.key === 'Control') commit();
  };
  target.addEventListener('keyup', onKeyUp);
  target.addEventListener('blur', commit);
  return () => {
    target.removeEventListener('keyup', onKeyUp);
    target.removeEventListener('blur', commit);
  };
}

/** One step of the walk, switching to the task it lands on as it goes. */
function cycleRotation(cycle: TaskCycle, direction: 1 | -1): void {
  const { tasksByProject, activeTaskId, setActiveProject, setActiveTask } = useProjects.getState();
  const settings = useSettings.getState();
  const rotation = rotationTasksOf(
    tasksByProject,
    liveSessionIds(useRuntime.getState().taskActivity),
    settings.rotationExclusions,
    settings.rotationOrder,
  );
  const landing = cycle.step(
    rotation.map((t) => t.id),
    activeTaskId,
    direction,
  );
  const next = rotation.find((t) => t.id === landing);
  if (!next) return;
  setActiveProject(next.projectId);
  setActiveTask(next.id);
}

/** What Escape closes now: the top-most thing open, or null with nothing to close. */
function backStep(layout: LayoutActions): (() => void) | null {
  const ui = useUi.getState();
  const git = useGit.getState();
  const projects = useProjects.getState();
  if (ui.remoteControlModalPtyId) return () => ui.setRemoteControlModalPtyId(null);
  if (ui.deleteTaskTarget) return () => ui.setDeleteTaskTarget(null);
  if (ui.deleteProjectTarget) return () => ui.setDeleteProjectTarget(null);
  // Narrow or collapsed, the sidebar keeps the editor out of sight; Escape
  // doesn't close what can't be seen.
  if (layout.editorShown()) {
    const task = selectActiveTask(projects);
    return () => {
      if (task) layout.closeEditor(task.path);
    };
  }
  if (git.showCommitGraph) return () => git.setShowCommitGraph(false);
  if (ui.showSettings) return () => ui.closeSettings();
  if (ui.showTaskModal && !projects.isCreatingTask) return () => ui.setShowTaskModal(false);
  if (ui.showAddProjectModal) return () => ui.setShowAddProjectModal(false);
  return null;
}

/** The agent's pane, or the drawer when the agent's isn't shown. */
function focusTerminal(): void {
  const id = useProjects.getState().activeTaskId;
  if (id && !sessionRegistry.focusActive(id, 'agent')) sessionRegistry.focusActive(id, 'drawer');
}

function shellCommands(layout: LayoutActions, cycle: TaskCycle): readonly Command[] {
  return [
    {
      id: 'app.toggleSidebar',
      label: 'Toggle sidebar',
      category: 'Navigation',
      keys: { darwin: ['Meta+b'], other: ['Ctrl+Shift+b', 'Ctrl+b'] },
      run: () => layout.toggleSidebar(),
    },
    {
      id: 'task.toggleSidebar',
      label: 'Toggle task sidebar',
      category: 'Navigation',
      keys: { darwin: ['Meta+Alt+b'], other: ['Ctrl+Alt+b'] },
      run: () => layout.toggleInspector(),
    },
    // Back before close: out of what Enter opened, to where it was opened
    // from; only with nowhere to go back to does it close the top-most thing.
    {
      id: 'app.back',
      label: 'Back or close',
      category: 'Navigation',
      keys: { darwin: ['Escape'], other: ['Escape'] },
      enabled: () => focus.canGoBack() || backStep(layout) !== null,
      run: () => {
        if (!focus.back()) backStep(layout)?.();
      },
    },
    {
      id: 'pane.terminal',
      label: 'Focus terminal',
      category: 'Navigation',
      // By code with Shift: it turns ` into ~.
      keys: { darwin: ['Meta+`'], other: ['Ctrl+Shift+code:Backquote', 'Ctrl+`'] },
      run: focusTerminal,
    },
    {
      id: 'terminal.toggleShell',
      label: 'Toggle shell',
      category: 'Navigation',
      keys: { darwin: ['Meta+j'], other: ['Ctrl+Alt+j', 'Ctrl+j'] },
      run: () => layout.toggleShellDrawer(),
    },
    {
      id: 'window.close',
      label: 'Close window',
      category: 'Window',
      keys: { darwin: ['Meta+Shift+w'], other: ['Ctrl+Shift+w'] },
      run: () => ipc().closeWindow(),
    },
    // Taken on auto-repeat too, and run once: one step per physical press,
    // like the OS's own app switcher.
    {
      id: 'task.switchNext',
      label: 'Next active task',
      category: 'Tasks',
      keys: { darwin: ['Ctrl+Tab'], other: ['Ctrl+Tab'] },
      rebindable: false,
      run: () => cycleRotation(cycle, 1),
    },
    {
      id: 'task.switchPrev',
      label: 'Previous active task',
      category: 'Tasks',
      keys: { darwin: ['Ctrl+Shift+Tab'], other: ['Ctrl+Shift+Tab'] },
      rebindable: false,
      run: () => cycleRotation(cycle, -1),
    },
  ];
}

/** The shell's commands and Ctrl+Tab's MRU, kept from every task switch and committed on Ctrl's release. */
export const shellCommandsModule = (layout: LayoutActions): StoreModule => ({
  name: 'shellCommands',
  after: ['keyboard', 'settings', 'runtime', 'projects', 'git'],
  init({ add }) {
    const cycle = new TaskCycle();
    add(
      onSelect(
        useProjects,
        (s) => s.activeTaskId,
        (id) => {
          if (id) cycle.viewed(id);
        },
        { immediate: true },
      ),
    );
    add(commands.register(shellCommands(layout, cycle)));
    add(bindCycleCommit(window, () => cycle.commit()));
  },
});
