import type { Command } from '@renderer/state/keyboard';
import {
  cycledTaskId,
  selectActiveProjectTasks,
  selectLiveTasks,
  useProjects,
} from '@renderer/state/projects';
import { useSettings } from '@renderer/state/settings';
import { openNewTask } from '@renderer/features/tasks';
import { newTaskProjectId } from './taskStates';
import { taskSwitcher } from './taskSwitcher';

const projects = () => useProjects.getState();
const activeTasks = () => selectActiveProjectTasks(projects());

function newTask(): void {
  const { activeProjectId, projects: list, tasksByProject } = projects();
  const projectId = newTaskProjectId(activeProjectId, list, Object.values(tasksByProject).flat());
  if (projectId) void openNewTask(projectId);
}

function cycleTask(direction: 1 | -1): void {
  const next = cycledTaskId(activeTasks(), projects().activeTaskId, direction);
  if (next) projects().setActiveTask(next);
}

/** Dash's orchestrator, selected as any task is. */
function openOrchestrator(): void {
  const { orchestrator, selectTask } = projects();
  if (orchestrator) selectTask(orchestrator.project.id, orchestrator.task.id);
}

/** Project `index` (0-based) and its first live task. */
function jumpToProject(index: number): void {
  const { projects: list, tasksByProject, setActiveProject, setActiveTask } = projects();
  const projectId = list[index]!.id;
  setActiveProject(projectId);
  const tasks = selectLiveTasks({ tasksByProject }, projectId);
  if (tasks.length > 0) setActiveTask(tasks[0]!.id);
}

const DIGITS = [1, 2, 3, 4, 5, 6, 7, 8, 9];

export const sidebarCommands: readonly Command[] = [
  {
    id: 'task.new',
    label: 'New task',
    category: 'Tasks',
    keys: { darwin: ['Meta+n'], other: ['Ctrl+Shift+n', 'Ctrl+n'] },
    run: newTask,
  },
  {
    id: 'task.next',
    label: 'Next task',
    category: 'Tasks',
    keys: { darwin: ['Meta+Shift+k'], other: ['Ctrl+Shift+k'] },
    run: () => cycleTask(1),
  },
  {
    id: 'task.prev',
    label: 'Previous task',
    category: 'Tasks',
    keys: { darwin: ['Meta+Shift+j'], other: ['Ctrl+Shift+j'] },
    run: () => cycleTask(-1),
  },
  {
    id: 'orchestrator.open',
    label: 'Open orchestrator',
    category: 'Tasks',
    keys: { darwin: ['Meta+Shift+o'], other: ['Ctrl+Alt+o'] },
    enabled: () => !!projects().orchestrator,
    run: openOrchestrator,
  },
  {
    id: 'sidebar.showProjects',
    label: 'Show projects in the sidebar',
    category: 'Navigation',
    enabled: () => useSettings.getState().sidebarView !== 'projects',
    run: () => useSettings.getState().setSidebarView('projects'),
  },
  {
    id: 'sidebar.showTasks',
    label: 'Show live tasks in the sidebar',
    category: 'Navigation',
    enabled: () => useSettings.getState().sidebarView !== 'tasks',
    run: () => useSettings.getState().setSidebarView('tasks'),
  },
  // Taken on auto-repeat too, and run once: one step per physical press,
  // like the OS's own app switcher.
  {
    id: 'task.switchNext',
    label: 'Next active task',
    category: 'Tasks',
    keys: { darwin: ['Ctrl+Tab'], other: ['Ctrl+Tab'] },
    rebindable: false,
    run: () => taskSwitcher.step(1),
  },
  {
    id: 'task.switchPrev',
    label: 'Previous active task',
    category: 'Tasks',
    keys: { darwin: ['Ctrl+Shift+Tab'], other: ['Ctrl+Shift+Tab'] },
    rebindable: false,
    run: () => taskSwitcher.step(-1),
  },
  // Ctrl+Alt off macOS: Alt+digit is the shell's digit argument. By key, not
  // by code: AltGr reports Ctrl+Alt, and the character it types is no digit.
  ...DIGITS.map(
    (n): Command => ({
      id: `task.jump.${n}`,
      label: `Jump to task ${n}`,
      category: 'Tasks',
      keys: { darwin: [`Meta+${n}`], other: [`Ctrl+Alt+${n}`] },
      listed: false,
      enabled: () => n <= activeTasks().length,
      run: () => projects().setActiveTask(activeTasks()[n - 1]!.id),
    }),
  ),
  // By code: Shift turns the digit into its symbol, which differs by layout.
  ...DIGITS.map(
    (n): Command => ({
      id: `project.jump.${n}`,
      label: `Jump to project ${n}`,
      category: 'Tasks',
      keys: { darwin: [`Meta+Shift+code:Digit${n}`], other: [`Ctrl+Alt+Shift+code:Digit${n}`] },
      listed: false,
      enabled: () => n <= projects().projects.length,
      run: () => jumpToProject(n - 1),
    }),
  ),
];
