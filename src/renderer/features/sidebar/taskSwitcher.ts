import { create } from 'zustand';
import { cycleStep, MOTION_MS } from '@renderer/lib';
import { clock, onSelect, type StoreModule, type Teardown } from '@renderer/platform';
import { rotationTasksOf, useProjects } from '@renderer/state/projects';
import { liveSessionIds, useRuntime } from '@renderer/state/runtime';
import { useSettings } from '@renderer/state/settings';

interface TaskSwitcherState {
  /** Ctrl is held with a walk under way. */
  walking: boolean;
  /** The overlay shows: the walk has been held past a tap. */
  open: boolean;
  /** The walk's tasks, most recent first, frozen as it began; kept as it
   *  ends, so the overlay still has its rows while it fades. */
  ids: readonly string[];
  /** The landing task's place in `ids`. */
  index: number;
  /** Every task viewed, most recent first. */
  recent: readonly string[];
}

const IDLE: TaskSwitcherState = { walking: false, open: false, ids: [], index: -1, recent: [] };

/** Ctrl+Tab's walk over the most recent tasks, and whether its overlay shows. */
export const useTaskSwitcher = create<TaskSwitcherState>(() => IDLE);

let reveal: Teardown | null = null;

/** The tasks a walk may land on (a live session, not left out of the
 *  rotation), most recent first; the never viewed after, in rotation order. */
function walkOrder(recent: readonly string[]): string[] {
  const settings = useSettings.getState();
  const rotation = rotationTasksOf(
    useProjects.getState().tasksByProject,
    liveSessionIds(useRuntime.getState().taskActivity),
    settings.rotationExclusions,
    settings.rotationOrder,
  );
  const at = new Map(recent.map((id, i) => [id, i]));
  return rotation
    .map((t) => t.id)
    .sort((a, b) => (at.get(a) ?? Infinity) - (at.get(b) ?? Infinity));
}

function end(): void {
  reveal?.();
  reveal = null;
  useTaskSwitcher.setState({ walking: false, open: false });
}

/**
 * A step moves the highlight only; the task switches as Ctrl is released, so
 * a walk past several tasks never mounts each on the way. A tap (released
 * before the overlay shows) toggles the two most recent.
 */
export const taskSwitcher = {
  /** One Tab: begins a walk at the active task, or steps it, wrapping. */
  step(direction: 1 | -1): void {
    const s = useTaskSwitcher.getState();
    let { ids, index } = s;
    if (!s.walking) {
      ids = walkOrder(s.recent);
      if (ids.length < 2) return;
      index = ids.indexOf(useProjects.getState().activeTaskId ?? '');
      // Held past a tap: a quick Ctrl+Tab never flashes the overlay.
      reveal = clock.after(MOTION_MS.quick, () => useTaskSwitcher.setState({ open: true }));
    }
    const landing = cycleStep(ids, ids[index] ?? null, direction)!;
    useTaskSwitcher.setState({ walking: true, ids, index: ids.indexOf(landing) });
  },
  /** Ctrl released: switch to the highlighted task, whose last pane then takes focus. */
  commit(): void {
    const { walking, ids, index } = useTaskSwitcher.getState();
    if (!walking) return;
    end();
    const { tasksByProject, setActiveProject, setActiveTask } = useProjects.getState();
    const task = Object.values(tasksByProject)
      .flat()
      .find((t) => t.id === ids[index]);
    if (!task) return;
    setActiveProject(task.projectId);
    setActiveTask(task.id);
  },
  /** The walk ends where it began: nothing switches. */
  cancel(): void {
    if (useTaskSwitcher.getState().walking) end();
  },
};

/** Keeps the most recent tasks from every switch, and ends a walk as Ctrl is
 *  released; a window that loses focus cancels it, so no task switches
 *  behind a window the person just left. */
export const taskSwitcherModule: StoreModule = {
  name: 'taskSwitcher',
  after: ['settings', 'projects', 'runtime'],
  init({ add }) {
    useTaskSwitcher.setState(IDLE);
    add(
      onSelect(
        useProjects,
        (s) => s.activeTaskId,
        (id) => {
          if (id)
            useTaskSwitcher.setState((s) => ({
              recent: [id, ...s.recent.filter((r) => r !== id)],
            }));
        },
        { immediate: true },
      ),
    );
    // Capture: a widget that stops a key's propagation never hides Ctrl's release.
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Control') taskSwitcher.commit();
    };
    window.addEventListener('keyup', onKeyUp, true);
    add(() => window.removeEventListener('keyup', onKeyUp, true));
    window.addEventListener('blur', taskSwitcher.cancel);
    add(() => window.removeEventListener('blur', taskSwitcher.cancel));
    add(end);
  },
};
