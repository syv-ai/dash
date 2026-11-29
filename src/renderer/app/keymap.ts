import { useSettings, type KeyBindingMap } from '@renderer/state/settings';
import { matchesBinding } from '@renderer/lib';
import { ipc, onSelect, type StoreModule } from '@renderer/platform';
import {
  selectActiveProjectTasks,
  selectActiveTask,
  selectProjectHasGit,
  useProjects,
} from '@renderer/state/projects';
import { liveSessionIds, useRuntime } from '@renderer/state/runtime';
import { useUi } from '@renderer/state/ui';
import { stageAll, unstageAll, useGit } from '@renderer/features/git';
import { newTaskProjectId } from '@renderer/features/sidebar';
import { cycledTaskId, rotationTasksOf } from './appTaskRules';
import type { LayoutActions } from './layout/layoutStore';
import { openNewTask } from './newTask';

/*
 * The app's global keyboard handling: one keydown listener (`keymapModule`)
 * whose context reads the stores at the key and runs their actions, the
 * shell's panels included (the layout's, which hold their handles). The
 * decisions are `handleGlobalKey`'s, pinned in Node.
 */

/** What the global handler reads of a key event. */
export type GlobalKeyEvent = Pick<
  KeyboardEvent,
  | 'ctrlKey'
  | 'metaKey'
  | 'altKey'
  | 'shiftKey'
  | 'key'
  | 'code'
  | 'repeat'
  | 'defaultPrevented'
  | 'preventDefault'
> & {
  target: EventTarget | null;
};

/** App's state and actions, as the global key handler sees them. */
export interface GlobalKeyContext {
  isMac: boolean;
  keybindings: KeyBindingMap;
  cycleRotation: (direction: 1 | -1) => void;
  toggleSidebar: () => void;
  toggleInspector: () => void;
  toggleTaskFinder: () => void;
  newTask: () => void;
  cycleTask: (direction: 1 | -1) => void;
  stageAll: () => void;
  unstageAll: () => void;
  toggleCommitGraph: () => void;
  toggleSettings: () => void;
  openFolder: () => void;
  /** Escape closes the first of these that is open, top-most first. */
  remoteControlOpen: boolean;
  closeRemoteControl: () => void;
  deleteTaskOpen: boolean;
  closeDeleteTask: () => void;
  deleteProjectOpen: boolean;
  closeDeleteProject: () => void;
  /** The active task's editor is expanded in a shown sidebar (read at the key). */
  editorShown: () => boolean;
  closeEditor: () => void;
  commitGraphOpen: boolean;
  closeCommitGraph: () => void;
  settingsOpen: boolean;
  closeSettings: () => void;
  /** The task modal is open and not mid-create. */
  taskModalClosable: boolean;
  closeTaskModal: () => void;
  addProjectOpen: boolean;
  closeAddProject: () => void;
  projectCount: number;
  /** ⌘⇧1…9: project `index` (0-based) and its first live task. */
  jumpToProject: (index: number) => void;
  taskCount: number;
  /** ⌘1…9: the active project's task `index` (0-based). */
  jumpToTask: (index: number) => void;
  focusTerminal: () => void;
  toggleShellDrawer: () => void;
}

/** App's window keydown handler. */
export function handleGlobalKey(e: GlobalKeyEvent, ctx: GlobalKeyContext): void {
  const { keybindings } = ctx;
  // Ctrl+Tab / Ctrl+Shift+Tab — MRU walk (works even when terminal is
  // focused). Ignore auto-repeat so holding Tab doesn't spin: one step per
  // physical press, like OS alt-tab. Release of Ctrl commits (see keyup).
  if (e.ctrlKey && !e.metaKey && !e.altKey && e.key === 'Tab') {
    e.preventDefault();
    if (!e.repeat) ctx.cycleRotation(e.shiftKey ? -1 : 1);
    return;
  }

  // A component already handled this key (a menu's closing Escape, a
  // Monaco widget): don't also run a global shortcut for it. xterm marks
  // most keys handled, so the terminal is exempt and keeps its ⌘ chords.
  const target = e.target as HTMLElement | null;
  if (e.defaultPrevented && !target?.closest?.('.xterm')) return;

  // Skip global shortcuts when typing in text inputs — except the shell's
  // own ⌘ chords on macOS: ⌘ never types text or reaches the PTY, so
  // they work from the terminal (whose input is a textarea) too.
  const tag = (e.target as HTMLElement)?.tagName;
  const inTextField = tag === 'INPUT' || tag === 'TEXTAREA';
  const shellChord = !inTextField || (ctx.isMac && e.metaKey);
  if (shellChord && keybindings.toggleSidebar && matchesBinding(e, keybindings.toggleSidebar)) {
    e.preventDefault();
    ctx.toggleSidebar();
    return;
  }
  if (shellChord && keybindings.toggleInspector && matchesBinding(e, keybindings.toggleInspector)) {
    e.preventDefault();
    ctx.toggleInspector();
    return;
  }
  if (shellChord && keybindings.findTask && matchesBinding(e, keybindings.findTask)) {
    e.preventDefault();
    ctx.toggleTaskFinder();
    return;
  }
  if (inTextField) return;

  // Tasks
  if (keybindings.newTask && matchesBinding(e, keybindings.newTask)) {
    e.preventDefault();
    ctx.newTask();
  }
  if (keybindings.nextTask && matchesBinding(e, keybindings.nextTask)) {
    e.preventDefault();
    ctx.cycleTask(1);
  }
  if (keybindings.prevTask && matchesBinding(e, keybindings.prevTask)) {
    e.preventDefault();
    ctx.cycleTask(-1);
  }
  // Git
  if (keybindings.stageAll && matchesBinding(e, keybindings.stageAll)) {
    e.preventDefault();
    ctx.stageAll();
  }
  if (keybindings.unstageAll && matchesBinding(e, keybindings.unstageAll)) {
    e.preventDefault();
    ctx.unstageAll();
  }
  if (keybindings.commitGraph && matchesBinding(e, keybindings.commitGraph)) {
    e.preventDefault();
    ctx.toggleCommitGraph();
  }
  // Navigation
  if (keybindings.openSettings && matchesBinding(e, keybindings.openSettings)) {
    e.preventDefault();
    ctx.toggleSettings();
  }
  if (keybindings.openFolder && matchesBinding(e, keybindings.openFolder)) {
    e.preventDefault();
    ctx.openFolder();
  }
  if (keybindings.closeDiff && matchesBinding(e, keybindings.closeDiff)) {
    if (ctx.remoteControlOpen) {
      e.preventDefault();
      ctx.closeRemoteControl();
    } else if (ctx.deleteTaskOpen) {
      e.preventDefault();
      ctx.closeDeleteTask();
    } else if (ctx.deleteProjectOpen) {
      e.preventDefault();
      ctx.closeDeleteProject();
    } else if (ctx.editorShown()) {
      // Narrow or collapsed, the sidebar keeps the editor out of sight;
      // Escape doesn't close what can't be seen.
      e.preventDefault();
      ctx.closeEditor();
    } else if (ctx.commitGraphOpen) {
      e.preventDefault();
      ctx.closeCommitGraph();
    } else if (ctx.settingsOpen) {
      e.preventDefault();
      ctx.closeSettings();
    } else if (ctx.taskModalClosable) {
      e.preventDefault();
      ctx.closeTaskModal();
    } else if (ctx.addProjectOpen) {
      e.preventDefault();
      ctx.closeAddProject();
    }
  }
  // Cmd+Shift+1..9 to jump to project by index
  if (e.metaKey && e.shiftKey && !e.ctrlKey && !e.altKey) {
    const digit = e.code >= 'Digit1' && e.code <= 'Digit9' ? parseInt(e.code[5]!, 10) : 0;
    if (digit > 0 && digit <= ctx.projectCount) {
      e.preventDefault();
      ctx.jumpToProject(digit - 1);
    }
  }
  // Cmd+1..9 to jump to task by index
  if (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
    const digit = e.key >= '1' && e.key <= '9' ? parseInt(e.key, 10) : 0;
    if (digit > 0 && digit <= ctx.taskCount) {
      e.preventDefault();
      ctx.jumpToTask(digit - 1);
    }
  }
  if (keybindings.focusTerminal && matchesBinding(e, keybindings.focusTerminal)) {
    e.preventDefault();
    ctx.focusTerminal();
  }
  if (keybindings.toggleShellDrawer && matchesBinding(e, keybindings.toggleShellDrawer)) {
    e.preventDefault();
    ctx.toggleShellDrawer();
  }
}

/**
 * MRU (most-recently-used) cycling for Ctrl+Tab. The MRU holds rotation task
 * ids most-recent-first; a walk is the in-flight hold-Tab session. A quick
 * single Ctrl+Tab jumps to the last-viewed task; holding Ctrl and tapping Tab
 * walks further down a frozen snapshot, and releasing Ctrl commits the
 * landing task to the front of the MRU. Single taps toggle the two
 * most-recent while a held walk can reach deeper tasks.
 */
export class TaskCycle {
  private mru: string[] = [];
  private walk: { snapshot: string[]; pointer: number } | null = null;

  /** A walk is previewing tasks (Ctrl still held). */
  get cycling(): boolean {
    return this.walk !== null;
  }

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

  /** The MRU, most recent first. */
  order(): readonly string[] {
    return this.mru;
  }
}

/** Commits a walk when Ctrl is released or the window loses focus. Returns
 *  the cleanup. */
export function bindCycleCommit(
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

/**
 * The context `handleGlobalKey` reads. Built once; every field reads the
 * stores when the handler asks, so a key reads only what its
 * binding needs, as it is at the key.
 */
export function keyContext(
  isMac: boolean,
  cycle: TaskCycle,
  layout: LayoutActions,
): GlobalKeyContext {
  const projects = () => useProjects.getState();
  const gitTask = () => {
    const task = selectActiveTask(projects());
    return task && selectProjectHasGit(projects(), task.projectId) ? task : null;
  };
  const ui = () => useUi.getState();
  const repo = () => useGit.getState();
  const activeTasks = () => selectActiveProjectTasks(projects());
  return {
    isMac,
    get keybindings() {
      return useSettings.getState().keybindings;
    },
    cycleRotation: (direction) => {
      const { tasksByProject, activeTaskId, setActiveProject, setActiveTask } = projects();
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
    },
    toggleSidebar: () => layout.toggleSidebar(),
    toggleInspector: () => layout.toggleInspector(),
    toggleTaskFinder: () => ui().setTaskFinderOpen((v) => !v),
    newTask: () => {
      const { activeProjectId, projects: list, tasksByProject } = projects();
      const projectId = newTaskProjectId(
        activeProjectId,
        list,
        Object.values(tasksByProject).flat(),
      );
      if (projectId) void openNewTask(projectId);
    },
    cycleTask: (direction) => {
      const next = cycledTaskId(activeTasks(), projects().activeTaskId, direction);
      if (next) projects().setActiveTask(next);
    },
    // The keys act in the task open now, when its folder has git.
    stageAll: () => {
      const task = gitTask();
      if (task) void stageAll(task.path);
    },
    unstageAll: () => {
      const task = gitTask();
      if (task) void unstageAll(task.path);
    },
    toggleCommitGraph: () => repo().setShowCommitGraph((v) => !v),
    toggleSettings: () => ui().setShowSettings((v) => !v),
    openFolder: () => ui().setShowAddProjectModal(true),
    get remoteControlOpen() {
      return !!ui().remoteControlModalPtyId;
    },
    closeRemoteControl: () => ui().setRemoteControlModalPtyId(null),
    get deleteTaskOpen() {
      return !!ui().deleteTaskTarget;
    },
    closeDeleteTask: () => ui().setDeleteTaskTarget(null),
    get deleteProjectOpen() {
      return !!ui().deleteProjectTarget;
    },
    closeDeleteProject: () => ui().setDeleteProjectTarget(null),
    editorShown: () => layout.editorShown(),
    closeEditor: () => {
      const task = selectActiveTask(projects());
      if (task) layout.closeEditor(task.path);
    },
    get commitGraphOpen() {
      return repo().showCommitGraph;
    },
    closeCommitGraph: () => repo().setShowCommitGraph(false),
    get settingsOpen() {
      return ui().showSettings;
    },
    closeSettings: () => ui().setShowSettings(false),
    get taskModalClosable() {
      return ui().showTaskModal && !projects().isCreatingTask;
    },
    closeTaskModal: () => ui().setShowTaskModal(false),
    get addProjectOpen() {
      return ui().showAddProjectModal;
    },
    closeAddProject: () => ui().setShowAddProjectModal(false),
    get projectCount() {
      return projects().projects.length;
    },
    jumpToProject: (index) => {
      const { projects: list, tasksByProject, setActiveProject, setActiveTask } = projects();
      const projectId = list[index]!.id;
      setActiveProject(projectId);
      const tasks = (tasksByProject[projectId] || []).filter((t) => !t.archivedAt);
      if (tasks.length > 0) setActiveTask(tasks[0]!.id);
    },
    get taskCount() {
      return activeTasks().length;
    },
    jumpToTask: (index) => projects().setActiveTask(activeTasks()[index]!.id),
    focusTerminal: () =>
      document
        .querySelector<HTMLTextAreaElement>('.terminal-container .xterm-helper-textarea')
        ?.focus(),
    toggleShellDrawer: () => layout.toggleShellDrawer(),
  };
}

/**
 * The one global keydown listener, Ctrl+Tab's MRU (kept fresh on every
 * ordinary task switch, not while a walk previews) and its commit on Ctrl's
 * release or blur. Bindings are read at the key, so a rebinding needs no
 * reload.
 */
export const keymapModule = (layout: LayoutActions): StoreModule => ({
  name: 'keymap',
  after: ['settings', 'runtime', 'projects', 'git'],
  init({ add }) {
    const isMac = ipc().getPlatform() === 'darwin';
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
    const ctx = keyContext(isMac, cycle, layout);
    const onKeyDown = (e: KeyboardEvent) => handleGlobalKey(e, ctx);
    window.addEventListener('keydown', onKeyDown);
    add(() => window.removeEventListener('keydown', onKeyDown));
    add(bindCycleCommit(window, () => cycle.commit()));
  },
});
